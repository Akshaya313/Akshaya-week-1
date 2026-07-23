const express = require('express');
const path = require('path');
const bcrypt = require('bcrypt');
const session = require('express-session');
const bodyParser = require('body-parser');
const crypto = require('crypto');
require('dotenv').config();

const db = require('./data/db');
const CustomDatabaseStore = require('./data/session-store');
const emailService = require('./services/email');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder');

const app = express();
const PORT = process.env.PORT || 3000;

// Body Parsers
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Express Session using custom Database Session Store
app.use(
  session({
    store: new CustomDatabaseStore(),
    secret: process.env.SESSION_SECRET || 'marketplace-session-secret-key-1234',
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 1000 * 60 * 60 * 24 * 7,
      httpOnly: true,
      secure: false
    }
  })
);

// Serve static assets from public directory
app.use(express.static(path.join(__dirname, 'public')));

// CSRF check middleware
function csrfCheck(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (
    req.originalUrl === '/api/webhooks/stripe' ||
    req.originalUrl === '/api/auth/login' ||
    req.originalUrl === '/api/auth/register'
  ) return next();

  const headerToken = req.headers['x-csrf-token'];
  const sessionToken = req.session.csrfToken;
  if (!sessionToken || headerToken !== sessionToken) {
    return res.status(403).json({ error: 'CSRF token validation failed.' });
  }
  next();
}
app.use(csrfCheck);

// Suspension check middleware
async function checkAuthAndSuspension(req, res, next) {
  if (req.session.user) {
    try {
      const user = await db.get('SELECT suspended FROM users WHERE id = ?', [req.session.user.id]);
      if (!user) { req.session.destroy(); return res.status(401).json({ error: 'Session invalid.' }); }
      if (user.suspended) { req.session.destroy(); return res.status(403).json({ error: 'Your account has been suspended by the administrator.' }); }
    } catch (err) {
      return res.status(500).json({ error: 'Internal server error.' });
    }
  }
  next();
}
app.use(checkAuthAndSuspension);

function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.session.user) return res.status(401).json({ error: 'Authentication required.' });
    if (req.session.user.role !== role) return res.status(403).json({ error: `Forbidden: ${role} role required.` });
    next();
  };
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// --- AUTH ---
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, role, category, description, availability } = req.body;
    if (!name || !email || !password || !role) return res.status(400).json({ error: 'Missing required fields.' });
    if (role !== 'customer' && role !== 'merchant') return res.status(400).json({ error: 'Invalid role.' });
    if (!validateEmail(email)) return res.status(400).json({ error: 'Invalid email.' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });

    const existing = await db.get('SELECT id FROM users WHERE email = ?', [email.toLowerCase().trim()]);
    if (existing) return res.status(400).json({ error: 'Email already registered.' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const userId = `user-${crypto.randomUUID()}`;

    await db.run(
      'INSERT INTO users (id, name, email, password, role, category, description, availability, suspended, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [userId, name.trim(), email.toLowerCase().trim(), hashedPassword, role,
       role === 'merchant' ? (category || 'General') : null,
       role === 'merchant' ? (description || '') : null,
       role === 'merchant' ? (availability || 'Flexible') : null,
       0, new Date().toISOString()]
    );

    req.session.user = { id: userId, name: name.trim(), email: email.toLowerCase().trim(), role };
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    res.json({ success: true, user: req.session.user, csrfToken: req.session.csrfToken });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Could not create account.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required.' });

    const user = await db.get('SELECT * FROM users WHERE email = ?', [email.toLowerCase().trim()]);
    if (!user) return res.status(401).json({ error: 'Invalid email or password.' });
    if (user.suspended) return res.status(403).json({ error: 'Your account has been suspended by the administrator.' });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ error: 'Invalid email or password.' });

    req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role };
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    res.json({ success: true, user: req.session.user, csrfToken: req.session.csrfToken });
  } catch (err) {
    res.status(500).json({ error: 'Could not log in.' });
  }
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  req.session.destroy((err) => {
    if (err) return res.status(500).json({ error: 'Could not log out.' });
    res.json({ success: true });
  });
});

app.get('/api/auth/me', async (req, res) => {
  if (!req.session.user) return res.json({ user: null });
  try {
    const user = await db.get('SELECT id, name, email, role, category, description, availability FROM users WHERE id = ?', [req.session.user.id]);
    res.json({ user, csrfToken: req.session.csrfToken });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
});

// --- MERCHANTS ---
app.get('/api/merchants', async (req, res) => {
  try {
    const queryTerm = req.query.q || '';
    const category = req.query.category || '';
    const page = parseInt(req.query.page || '1', 10);
    const limit = parseInt(req.query.limit || '6', 10);
    const offset = (page - 1) * limit;

    let baseSql = 'FROM users WHERE role = ? AND suspended = 0';
    let params = ['merchant'];

    if (category) { baseSql += ' AND category = ?'; params.push(category); }
    if (queryTerm) {
      const lower = `%${queryTerm.toLowerCase()}%`;
      baseSql += ' AND (LOWER(name) LIKE ? OR LOWER(category) LIKE ? OR LOWER(description) LIKE ?)';
      params.push(lower, lower, lower);
    }

    const countRow = await db.get(`SELECT COUNT(*) as count ${baseSql}`, params);
    const totalCount = countRow ? countRow.count : 0;
    const merchants = await db.query(`SELECT id, name, email, category, description, availability, created_at ${baseSql} ORDER BY name ASC LIMIT ? OFFSET ?`, [...params, limit, offset]);
    const categoriesRow = await db.query("SELECT DISTINCT category FROM users WHERE role = 'merchant' AND suspended = 0 AND category IS NOT NULL AND category != ''");

    res.json({ merchants, categories: categoriesRow.map(r => r.category), page, totalPages: Math.ceil(totalCount / limit), totalCount });
  } catch (err) {
    res.status(500).json({ error: 'Could not search merchants.' });
  }
});

app.get('/api/merchants/:id', async (req, res) => {
  try {
    const merchant = await db.get('SELECT id, name, email, category, description, availability FROM users WHERE id = ? AND role = ? AND suspended = 0', [req.params.id, 'merchant']);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const services = await db.query('SELECT * FROM services WHERE merchant_id = ? ORDER BY created_at DESC', [merchant.id]);
    const reviews = await db.query('SELECT * FROM reviews WHERE merchant_id = ? ORDER BY created_at DESC', [merchant.id]);
    const ordersCount = await db.get('SELECT COUNT(*) as count FROM orders WHERE merchant_id = ?', [merchant.id]);
    const completedCount = await db.get("SELECT COUNT(*) as count FROM orders WHERE merchant_id = ? AND status = 'completed'", [merchant.id]);
    const ratingRow = await db.get('SELECT AVG(rating) as avgRating FROM reviews WHERE merchant_id = ?', [merchant.id]);

    res.json({
      merchant, services, reviews,
      stats: {
        totalOrders: ordersCount ? ordersCount.count : 0,
        completedOrders: completedCount ? completedCount.count : 0,
        averageRating: ratingRow && ratingRow.avgRating ? parseFloat(Number(ratingRow.avgRating).toFixed(1)) : 0.0,
        reviewCount: reviews.length
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
});

app.put('/api/merchants/profile', requireRole('merchant'), async (req, res) => {
  try {
    const { category, description, availability } = req.body;
    await db.run('UPDATE users SET category = ?, description = ?, availability = ? WHERE id = ?',
      [category || 'General', description || '', availability || 'Flexible', req.session.user.id]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Could not update profile.' }); }
});

app.post('/api/merchants/services', requireRole('merchant'), async (req, res) => {
  try {
    const { title, price, duration, description } = req.body;
    if (!title || !price) return res.status(400).json({ error: 'Title and price required.' });
    const servicePrice = parseFloat(price);
    if (isNaN(servicePrice) || servicePrice <= 0) return res.status(400).json({ error: 'Invalid price.' });

    const serviceId = `service-${crypto.randomUUID()}`;
    await db.run('INSERT INTO services (id, merchant_id, title, price, duration, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [serviceId, req.session.user.id, title.trim(), servicePrice, duration || 'Flexible', description || '', new Date().toISOString()]);
    res.json({ success: true, serviceId });
  } catch (err) { res.status(500).json({ error: 'Could not add service.' }); }
});

app.delete('/api/merchants/services/:id', requireRole('merchant'), async (req, res) => {
  try {
    const service = await db.get('SELECT id FROM services WHERE id = ? AND merchant_id = ?', [req.params.id, req.session.user.id]);
    if (!service) return res.status(404).json({ error: 'Service not found.' });
    await db.run('DELETE FROM services WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Could not delete service.' }); }
});

// --- ORDERS ---
app.post('/api/orders', requireRole('customer'), async (req, res) => {
  try {
    const { merchantId, serviceId, customerName, customerEmail, paymentMethodId } = req.body;
    if (!merchantId || !serviceId || !customerName || !customerEmail) return res.status(400).json({ error: 'Missing booking details.' });

    const merchant = await db.get('SELECT id, name, email, suspended FROM users WHERE id = ? AND role = ?', [merchantId, 'merchant']);
    if (!merchant || merchant.suspended) return res.status(400).json({ error: 'Merchant unavailable.' });

    const service = await db.get('SELECT * FROM services WHERE id = ? AND merchant_id = ?', [serviceId, merchantId]);
    if (!service) return res.status(400).json({ error: 'Service unavailable.' });

    const customer = await db.get('SELECT id, name, email FROM users WHERE id = ?', [req.session.user.id]);

    let paymentStatus = 'paid';
    let paymentId = `mock-pay-${crypto.randomUUID()}`;

    if (process.env.STRIPE_SECRET_KEY && process.env.STRIPE_SECRET_KEY !== 'sk_test_placeholder' && paymentMethodId) {
      try {
        const pi = await stripe.paymentIntents.create({
          amount: Math.round(service.price * 100), currency: 'usd',
          payment_method: paymentMethodId, confirm: true,
          receipt_email: customerEmail,
          automatic_payment_methods: { enabled: true, allow_redirects: 'never' }
        });
        paymentStatus = pi.status === 'succeeded' ? 'paid' : pi.status;
        paymentId = pi.id;
      } catch (stripeErr) {
        return res.status(400).json({ error: `Payment failed: ${stripeErr.message}` });
      }
    }

    const orderId = `order-${crypto.randomUUID()}`;
    const order = {
      id: orderId, merchant_id: merchantId, service_id: serviceId,
      service_title: service.title, price: service.price,
      customer_id: customer.id, customer_name: customerName.trim(),
      customer_email: customerEmail.trim(), status: 'pending',
      payment_status: paymentStatus, payment_id: paymentId,
      notes: '', dispute_reason: '', dispute_status: 'none',
      created_at: new Date().toISOString()
    };

    await db.run(
      'INSERT INTO orders (id, merchant_id, service_id, service_title, price, customer_id, customer_name, customer_email, status, payment_status, payment_id, notes, dispute_reason, dispute_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [order.id, order.merchant_id, order.service_id, order.service_title, order.price,
       order.customer_id, order.customer_name, order.customer_email, order.status,
       order.payment_status, order.payment_id, order.notes, order.dispute_reason,
       order.dispute_status, order.created_at]
    );

    await emailService.sendBookingConfirmation(order, customer, merchant);
    res.json({ success: true, orderId });
  } catch (err) {
    console.error('Checkout error:', err);
    res.status(500).json({ error: 'Could not complete checkout.' });
  }
});

app.get('/api/orders', requireAuth, async (req, res) => {
  try {
    const role = req.session.user.role;
    let orders = [];
    if (role === 'merchant') orders = await db.query('SELECT * FROM orders WHERE merchant_id = ? ORDER BY created_at DESC', [req.session.user.id]);
    else if (role === 'customer') orders = await db.query('SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC', [req.session.user.id]);
    else if (role === 'admin') orders = await db.query('SELECT * FROM orders ORDER BY created_at DESC');
    res.json({ orders });
  } catch (err) { res.status(500).json({ error: 'Could not load orders.' }); }
});

app.get('/api/orders/:id', requireAuth, async (req, res) => {
  try {
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (order.customer_id !== req.session.user.id && order.merchant_id !== req.session.user.id && req.session.user.role !== 'admin')
      return res.status(403).json({ error: 'Unauthorized.' });
    const merchant = await db.get('SELECT id, name, email, category FROM users WHERE id = ?', [order.merchant_id]);
    res.json({ order, merchant });
  } catch (err) { res.status(500).json({ error: 'Server error.' }); }
});

app.put('/api/orders/:id/status', requireRole('merchant'), async (req, res) => {
  try {
    const { status, notes } = req.body;
    const allowed = ['pending', 'confirmed', 'in-progress', 'completed', 'cancelled'];
    if (!status || !allowed.includes(status)) return res.status(400).json({ error: 'Invalid status.' });

    const order = await db.get('SELECT * FROM orders WHERE id = ? AND merchant_id = ?', [req.params.id, req.session.user.id]);
    if (!order) return res.status(404).json({ error: 'Order not found.' });

    await db.run('UPDATE orders SET status = ?, notes = ? WHERE id = ?', [status, notes || '', req.params.id]);
    const updated = await db.get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    const customer = await db.get('SELECT id, name, email FROM users WHERE id = ?', [order.customer_id]);
    const merchant = await db.get('SELECT id, name, email FROM users WHERE id = ?', [order.merchant_id]);
    await emailService.sendBookingStatusUpdate(updated, customer, merchant);
    res.json({ success: true, order: updated });
  } catch (err) { res.status(500).json({ error: 'Could not update status.' }); }
});

// --- DISPUTES ---
app.post('/api/orders/:id/dispute', requireRole('customer'), async (req, res) => {
  try {
    const { reason } = req.body;
    if (!reason || !reason.trim()) return res.status(400).json({ error: 'Dispute reason required.' });
    const order = await db.get('SELECT * FROM orders WHERE id = ? AND customer_id = ?', [req.params.id, req.session.user.id]);
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (order.dispute_status !== 'none') return res.status(400).json({ error: 'Dispute already active.' });

    await db.run("UPDATE orders SET status = 'disputed', dispute_status = 'open', dispute_reason = ? WHERE id = ?", [reason.trim(), req.params.id]);
    const updated = await db.get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    const customer = await db.get('SELECT id, name, email FROM users WHERE id = ?', [order.customer_id]);
    const merchant = await db.get('SELECT id, name, email FROM users WHERE id = ?', [order.merchant_id]);
    await emailService.sendDisputeNotification(updated, customer, merchant, reason.trim());
    res.json({ success: true, order: updated });
  } catch (err) { res.status(500).json({ error: 'Failed to open dispute.' }); }
});

app.post('/api/admin/orders/:id/resolve-dispute', requireRole('admin'), async (req, res) => {
  try {
    const { resolution } = req.body;
    if (!resolution || (resolution !== 'refund' && resolution !== 'complete')) return res.status(400).json({ error: 'Resolution must be refund or complete.' });
    const order = await db.get("SELECT * FROM orders WHERE id = ? AND dispute_status = 'open'", [req.params.id]);
    if (!order) return res.status(404).json({ error: 'Open dispute not found.' });

    if (resolution === 'refund') {
      await db.run("UPDATE orders SET status = 'cancelled', payment_status = 'refunded', dispute_status = 'resolved_refunded' WHERE id = ?", [req.params.id]);
    } else {
      await db.run("UPDATE orders SET status = 'completed', dispute_status = 'resolved_completed' WHERE id = ?", [req.params.id]);
    }
    const updated = await db.get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
    res.json({ success: true, order: updated });
  } catch (err) { res.status(500).json({ error: 'Could not resolve dispute.' }); }
});

// --- ADMIN ---
app.get('/api/admin/stats', requireRole('admin'), async (req, res) => {
  try {
    const merchantsRow = await db.get("SELECT COUNT(*) as count FROM users WHERE role = 'merchant'");
    const customersRow = await db.get("SELECT COUNT(*) as count FROM users WHERE role = 'customer'");
    const ordersRow = await db.get('SELECT COUNT(*) as count, SUM(price) as totalRevenue FROM orders');
    const disputedRow = await db.get("SELECT COUNT(*) as count FROM orders WHERE dispute_status = 'open'");
    res.json({
      totalMerchants: merchantsRow ? merchantsRow.count : 0,
      totalCustomers: customersRow ? customersRow.count : 0,
      totalOrders: ordersRow ? ordersRow.count : 0,
      totalRevenue: ordersRow && ordersRow.totalRevenue ? parseFloat(ordersRow.totalRevenue) : 0.0,
      openDisputes: disputedRow ? disputedRow.count : 0
    });
  } catch (err) { res.status(500).json({ error: 'Could not load stats.' }); }
});

app.get('/api/admin/users', requireRole('admin'), async (req, res) => {
  try {
    const users = await db.query("SELECT id, name, email, role, category, suspended, created_at FROM users WHERE role != 'admin' ORDER BY role ASC, name ASC");
    res.json({ users });
  } catch (err) { res.status(500).json({ error: 'Could not load users.' }); }
});

app.post('/api/admin/suspend/:userId', requireRole('admin'), async (req, res) => {
  try {
    const targetUser = await db.get('SELECT id, name, email, role, suspended FROM users WHERE id = ?', [req.params.userId]);
    if (!targetUser) return res.status(404).json({ error: 'User not found.' });
    if (targetUser.role === 'admin') return res.status(400).json({ error: 'Cannot suspend admin.' });
    const newStatus = targetUser.suspended ? 0 : 1;
    await db.run('UPDATE users SET suspended = ? WHERE id = ?', [newStatus, targetUser.id]);
    const updated = await db.get('SELECT id, name, email, suspended FROM users WHERE id = ?', [targetUser.id]);
    await emailService.sendSuspensionNotification(updated);
    res.json({ success: true, user: updated });
  } catch (err) { res.status(500).json({ error: 'Could not update suspension.' }); }
});

// --- REVIEWS ---
app.post('/api/reviews', requireRole('customer'), async (req, res) => {
  try {
    const { merchantId, rating, comment } = req.body;
    if (!merchantId || !rating) return res.status(400).json({ error: 'Merchant ID and rating required.' });
    const ratingVal = parseInt(rating, 10);
    if (isNaN(ratingVal) || ratingVal < 1 || ratingVal > 5) return res.status(400).json({ error: 'Rating must be 1–5.' });
    const merchant = await db.get('SELECT id FROM users WHERE id = ? AND role = ?', [merchantId, 'merchant']);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    await db.run('INSERT INTO reviews (id, merchant_id, customer_id, customer_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [`review-${crypto.randomUUID()}`, merchantId, req.session.user.id, req.session.user.name, ratingVal, comment || '', new Date().toISOString()]);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Could not submit review.' }); }
});

// --- STRIPE WEBHOOK ---
app.post('/api/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  let event = req.body;
  if (process.env.STRIPE_WEBHOOK_SECRET) {
    try {
      event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
    } catch (err) {
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }
  }
  if (event.type === 'payment_intent.succeeded') {
    const pi = event.data.object;
    await db.run("UPDATE orders SET payment_status = 'paid' WHERE payment_id = ?", [pi.id]);
  }
  res.json({ received: true });
});

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
if (process.env.NODE_ENV !== 'test') {
  db.initializeSchema().then(() => {
    app.listen(PORT, () => {
      console.log(`Marketplace running at http://localhost:${PORT}`);
    });
  }).catch((err) => {
    console.error('DB init failed:', err);
    process.exit(1);
  });
}

module.exports = app;
