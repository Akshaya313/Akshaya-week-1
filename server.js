const express = require('express');
const path = require('path');
const bcrypt = require('bcrypt');
const session = require('express-session');
const bodyParser = require('body-parser');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY || 'sk_test_placeholder');
const store = require('./data/store');

const app = express();
const PORT = process.env.PORT || 3000;

// ========== CONFIGURATION ==========
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

// ========== SESSION MIDDLEWARE ==========
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'marketplace-session-secret',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 24 * 7 } // 7 days
  })
);

// ========== GLOBAL MIDDLEWARE ==========
app.use((req, res, next) => {
  res.locals.user = req.session.user;
  res.locals.successMessage = req.session.successMessage;
  res.locals.errorMessage = req.session.errorMessage;
  delete req.session.successMessage;
  delete req.session.errorMessage;
  next();
});

// ========== VALIDATION HELPERS ==========
function validateEmail(email) {
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(email);
}

function validatePassword(password) {
  return password && password.length >= 6;
}

// ========== AUTHENTICATION MIDDLEWARE ==========
function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/login');
  }
  next();
}

function requireMerchant(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'merchant') {
    req.session.errorMessage = 'Access denied. Merchant account required.';
    return res.redirect('/login');
  }
  next();
}

function requireCustomer(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'customer') {
    req.session.errorMessage = 'Access denied. Customer account required.';
    return res.redirect('/login');
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'admin') {
    req.session.errorMessage = 'Access denied. Admin account required.';
    return res.redirect('/login');
  }
  next();
}

// ========== PUBLIC ROUTES ==========

// Home page with browse functionality
app.get('/', (req, res) => {
  const categories = store.getCategories();
  const merchants = store.listMerchants();
  res.render('index', {
    title: 'Home',
    categories,
    merchants,
    query: '',
    category: '',
    successMessage: req.session.successMessage
  });
});

// Search merchants
app.get('/search', (req, res) => {
  const categories = store.getCategories();
  const query = req.query.q || '';
  const category = req.query.category || '';
  const merchants = store.searchMerchants(query, category);
  res.render('index', { title: 'Search Results', categories, merchants, query, category });
});

// ========== AUTHENTICATION ROUTES ==========

// Registration page
app.get('/register', (req, res) => {
  res.render('register', {
    title: 'Register',
    categories: store.getCategories(),
    error: null,
    formData: {}
  });
});

// Register new user
app.post('/register', async (req, res) => {
  try {
    const { name, email, password, confirmPassword, role, category, description, availability, avatar } = req.body;

    // Input validation
    if (!name || !email || !password || !confirmPassword || !role) {
      return res.render('register', {
        title: 'Register',
        categories: store.getCategories(),
        error: 'Please complete all required fields.',
        formData: req.body
      });
    }

    if (!validateEmail(email)) {
      return res.render('register', {
        title: 'Register',
        categories: store.getCategories(),
        error: 'Please provide a valid email address.',
        formData: req.body
      });
    }

    if (!validatePassword(password)) {
      return res.render('register', {
        title: 'Register',
        categories: store.getCategories(),
        error: 'Password must be at least 6 characters long.',
        formData: req.body
      });
    }

    if (password !== confirmPassword) {
      return res.render('register', {
        title: 'Register',
        categories: store.getCategories(),
        error: 'Passwords do not match.',
        formData: req.body
      });
    }

    if (store.findUserByEmail(email)) {
      return res.render('register', {
        title: 'Register',
        categories: store.getCategories(),
        error: 'This email is already registered.',
        formData: req.body
      });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    const userId = store.nextId('user');

    const user = {
      id: userId,
      name: name.trim(),
      email: email.toLowerCase().trim(),
      password: hashedPassword,
      role,
      createdAt: new Date().toISOString()
    };

    // Role-specific fields
    if (role === 'merchant') {
      user.category = category || 'Home';
      user.description = (description || '').trim();
      user.availability = (availability || '').trim() || 'Available';
      user.avatar = avatar || '/images/placeholder-merchant.png';
      user.services = [];
      user.reviews = [];
      user.account = { payouts: 0, verified: false };
    } else if (role === 'customer') {
      user.orders = [];
      user.account = { verified: false };
    }

    store.saveUser(user);
    req.session.user = { id: user.id, name: user.name, role: user.role, email: user.email };
    req.session.successMessage = `Welcome, ${user.name}! Your account has been created.`;

    if (role === 'merchant') {
      return res.redirect('/merchant/dashboard');
    }
    if (role === 'customer') {
      return res.redirect('/customer/dashboard');
    }
    res.redirect('/');
  } catch (error) {
    console.error('Registration error:', error);
    res.render('register', {
      title: 'Register',
      categories: store.getCategories(),
      error: 'An error occurred during registration. Please try again.',
      formData: req.body
    });
  }
});

// Login page
app.get('/login', (req, res) => {
  res.render('login', { title: 'Login', error: null });
});

// Login user
app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.render('login', { title: 'Login', error: 'Please provide email and password.' });
    }

    const user = store.findUserByEmail(email);
    if (!user || !user.password) {
      return res.render('login', { title: 'Login', error: 'Invalid email or password.' });
    }

    const passwordMatches = await bcrypt.compare(password, user.password);
    if (!passwordMatches) {
      return res.render('login', { title: 'Login', error: 'Invalid email or password.' });
    }

    req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role };
    req.session.successMessage = `Welcome back, ${user.name}!`;

    if (user.role === 'merchant') {
      return res.redirect('/merchant/dashboard');
    }
    if (user.role === 'customer') {
      return res.redirect('/customer/dashboard');
    }
    if (user.role === 'admin') {
      return res.redirect('/admin');
    }
    res.redirect('/');
  } catch (error) {
    console.error('Login error:', error);
    res.render('login', { title: 'Login', error: 'An error occurred. Please try again.' });
  }
});

// Logout
app.get('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      console.error('Logout error:', err);
    }
    res.redirect('/');
  });
});

// ========== MERCHANT ROUTES ==========

// Merchant dashboard with comprehensive view
app.get('/merchant/dashboard', requireMerchant, (req, res) => {
  const merchant = store.getMerchantById(req.session.user.id);
  if (!merchant) {
    return res.status(404).render('404', { title: 'Not Found' });
  }
  const orders = store.getOrdersForMerchant(merchant.id);
  const stats = store.getMerchantStats(merchant.id);
  res.render('merchant_dashboard', {
    title: 'Merchant Dashboard',
    merchant,
    orders,
    stats
  });
});

// Add new service
app.post('/merchant/service', requireMerchant, (req, res) => {
  try {
    const merchant = store.getMerchantById(req.session.user.id);
    const { title, price, duration, description } = req.body;

    // Validation
    if (!title || !title.trim()) {
      req.session.errorMessage = 'Service title is required.';
      return res.redirect('/merchant/dashboard');
    }

    if (!price || isNaN(parseFloat(price)) || parseFloat(price) <= 0) {
      req.session.errorMessage = 'Please provide a valid price.';
      return res.redirect('/merchant/dashboard');
    }

    const service = {
      id: store.nextId('service'),
      title: title.trim(),
      price: parseFloat(price),
      duration: (duration || 'Flexible').trim(),
      description: (description || '').trim(),
      createdAt: new Date().toISOString()
    };

    merchant.services.push(service);
    store.saveUser(merchant);
    req.session.successMessage = `Service "${service.title}" added successfully.`;
    res.redirect('/merchant/dashboard');
  } catch (error) {
    console.error('Service creation error:', error);
    req.session.errorMessage = 'An error occurred while adding the service.';
    res.redirect('/merchant/dashboard');
  }
});

// Delete service
app.post('/merchant/service/delete/:serviceId', requireMerchant, (req, res) => {
  try {
    const merchant = store.getMerchantById(req.session.user.id);
    const serviceIndex = merchant.services.findIndex((s) => s.id === req.params.serviceId);
    
    if (serviceIndex >= 0) {
      const serviceName = merchant.services[serviceIndex].title;
      merchant.services.splice(serviceIndex, 1);
      store.saveUser(merchant);
      req.session.successMessage = `Service "${serviceName}" deleted successfully.`;
    }
    res.redirect('/merchant/dashboard');
  } catch (error) {
    console.error('Service deletion error:', error);
    req.session.errorMessage = 'An error occurred while deleting the service.';
    res.redirect('/merchant/dashboard');
  }
});

// Update merchant profile
app.post('/merchant/update-profile', requireMerchant, (req, res) => {
  try {
    const merchant = store.getMerchantById(req.session.user.id);
    const { category, description, availability, avatar } = req.body;

    merchant.category = (category || merchant.category).trim();
    merchant.description = (description || merchant.description).trim();
    merchant.availability = (availability || merchant.availability).trim();
    merchant.avatar = avatar || merchant.avatar;

    store.saveUser(merchant);
    req.session.successMessage = 'Profile updated successfully.';
    res.redirect('/merchant/dashboard');
  } catch (error) {
    console.error('Profile update error:', error);
    req.session.errorMessage = 'An error occurred while updating your profile.';
    res.redirect('/merchant/dashboard');
  }
});

// View order details and update status
app.get('/merchant/order/:orderId', requireMerchant, (req, res) => {
  const merchant = store.getMerchantById(req.session.user.id);
  const order = store.getOrderById(req.params.orderId);

  if (!order || order.merchantId !== merchant.id) {
    return res.status(403).render('404', { title: 'Not Found' });
  }

  res.render('merchant_order_review', { title: 'Order Review', order, merchant });
});

// Update order status (for merchant)
app.post('/merchant/order/:orderId/status', requireMerchant, (req, res) => {
  try {
    const merchant = store.getMerchantById(req.session.user.id);
    const order = store.getOrderById(req.params.orderId);
    const { status, notes } = req.body;

    if (!order || order.merchantId !== merchant.id) {
      return res.status(403).json({ error: 'Unauthorized' });
    }

    const validStatuses = ['pending', 'confirmed', 'in-progress', 'completed', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    store.updateOrder(req.params.orderId, { status, notes: notes || '' });
    req.session.successMessage = `Order status updated to ${status}.`;
    res.redirect(`/merchant/order/${req.params.orderId}`);
  } catch (error) {
    console.error('Order status update error:', error);
    req.session.errorMessage = 'An error occurred while updating the order.';
    res.redirect(`/merchant/order/${req.params.orderId}`);
  }
});

// Merchant profile page (public view)
app.get('/merchant/:id', (req, res) => {
  const merchant = store.getMerchantById(req.params.id);
  if (!merchant) {
    return res.status(404).render('404', { title: 'Not Found' });
  }
  const stats = store.getMerchantStats(merchant.id);
  res.render('merchant_profile', { title: merchant.name, merchant, stats });
});

// ========== REVIEW ROUTES ==========

// Add review for merchant
app.post('/review', requireCustomer, (req, res) => {
  try {
    const { merchantId, rating, comment } = req.body;
    const merchant = store.getMerchantById(merchantId);

    if (!merchant) {
      return res.status(404).render('404', { title: 'Not Found' });
    }

    // Validation
    const numRating = parseInt(rating, 10);
    if (isNaN(numRating) || numRating < 1 || numRating > 5) {
      req.session.errorMessage = 'Please provide a rating between 1 and 5.';
      return res.redirect(`/merchant/${merchantId}`);
    }

    const review = {
      id: store.nextId('review'),
      customerId: req.session.user.id,
      customerName: req.session.user.name,
      rating: numRating,
      comment: (comment || '').trim().substring(0, 500),
      createdAt: new Date().toISOString()
    };

    merchant.reviews.push(review);
    store.saveUser(merchant);
    req.session.successMessage = 'Thank you for your review!';
    res.redirect(`/merchant/${merchantId}`);
  } catch (error) {
    console.error('Review creation error:', error);
    req.session.errorMessage = 'An error occurred while submitting your review.';
    res.redirect('/');
  }
});

// ========== CHECKOUT & ORDER ROUTES ==========

// Checkout page
app.get('/checkout/:merchantId/:serviceId', requireCustomer, (req, res) => {
  try {
    const merchant = store.getMerchantById(req.params.merchantId);
    if (!merchant) {
      return res.status(404).render('404', { title: 'Not Found' });
    }

    const service = merchant.services.find((item) => item.id === req.params.serviceId);
    if (!service) {
      return res.status(404).render('404', { title: 'Not Found' });
    }

    res.render('checkout', {
      title: 'Checkout',
      merchant,
      service,
      error: null,
      stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || 'pk_test_placeholder'
    });
  } catch (error) {
    console.error('Checkout page error:', error);
    res.status(500).render('404', { title: 'Error' });
  }
});

// Process checkout and create order
app.post('/checkout', requireCustomer, async (req, res) => {
  try {
    const { merchantId, serviceId, customerName, customerEmail, paymentMethodId } = req.body;
    const merchant = store.getMerchantById(merchantId);

    if (!merchant) {
      return res.status(404).render('404', { title: 'Not Found' });
    }

    const service = merchant.services.find((item) => item.id === serviceId);
    if (!service) {
      return res.status(404).render('404', { title: 'Not Found' });
    }

    // Input validation
    if (!customerName || !customerName.trim()) {
      return res.render('checkout', {
        title: 'Checkout',
        merchant,
        service,
        error: 'Please provide your name.',
        stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || 'pk_test_placeholder'
      });
    }

    if (!customerEmail || !validateEmail(customerEmail)) {
      return res.render('checkout', {
        title: 'Checkout',
        merchant,
        service,
        error: 'Please provide a valid email address.',
        stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || 'pk_test_placeholder'
      });
    }

    let paymentStatus = 'pending';
    let paymentId = `manual-${Date.now()}`;

    // Attempt Stripe payment if configured
    if (process.env.STRIPE_SECRET_KEY && paymentMethodId) {
      try {
        const paymentIntent = await stripe.paymentIntents.create({
          amount: Math.round(service.price * 100),
          currency: 'usd',
          payment_method: paymentMethodId,
          confirmation_method: 'automatic',
          confirm: true,
          receipt_email: customerEmail,
          metadata: {
            merchantId,
            serviceId,
            customerId: req.session.user.id
          }
        });
        paymentStatus = paymentIntent.status === 'succeeded' ? 'paid' : paymentIntent.status;
        paymentId = paymentIntent.id;
      } catch (stripeError) {
        console.error('Stripe error:', stripeError);
        return res.render('checkout', {
          title: 'Checkout',
          merchant,
          service,
          error: 'Payment processing failed. Please try again or contact support.',
          stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || 'pk_test_placeholder'
        });
      }
    }

    // Create order
    const order = {
      id: store.nextId('order'),
      merchantId,
      serviceId,
      serviceTitle: service.title,
      price: service.price,
      customerId: req.session.user.id,
      customerName: customerName.trim(),
      customerEmail: customerEmail.toLowerCase().trim(),
      status: 'pending',
      paymentStatus,
      paymentId,
      notes: '',
      createdAt: new Date().toISOString()
    };

    store.addOrder(order);

    // Update merchant payout
    merchant.account.payouts = (merchant.account.payouts || 0) + service.price * 0.9;
    store.saveUser(merchant);

    req.session.successMessage = 'Order created successfully!';
    res.redirect(`/order/${order.id}`);
  } catch (error) {
    console.error('Checkout error:', error);
    res.render('checkout', {
      title: 'Checkout',
      merchant: {},
      service: {},
      error: 'An error occurred during checkout. Please try again.',
      stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || 'pk_test_placeholder'
    });
  }
});

// View order receipt
app.get('/order/:id', requireAuth, (req, res) => {
  try {
    const order = store.getOrderById(req.params.id);
    if (!order) {
      return res.status(404).render('404', { title: 'Not Found' });
    }

    // Check access: customer who created order or merchant receiving order or admin
    if (
      order.customerId !== req.session.user.id &&
      order.merchantId !== req.session.user.id &&
      req.session.user.role !== 'admin'
    ) {
      return res.status(403).render('404', { title: 'Not Found' });
    }

    const merchant = store.getMerchantById(order.merchantId);
    res.render('order_receipt', { title: 'Order Receipt', order, merchant });
  } catch (error) {
    console.error('Order view error:', error);
    res.status(500).render('404', { title: 'Error' });
  }
});

// ========== CUSTOMER ROUTES ==========

// Customer dashboard with browsing and order history
app.get('/customer/dashboard', requireCustomer, (req, res) => {
  try {
    const orders = store.getOrdersForCustomer(req.session.user.id);
    const categories = store.getCategories();
    const merchants = store.listMerchants();

    res.render('customer_dashboard', {
      title: 'Customer Dashboard',
      orders,
      categories,
      merchants
    });
  } catch (error) {
    console.error('Customer dashboard error:', error);
    res.render('customer_dashboard', {
      title: 'Customer Dashboard',
      orders: [],
      categories: store.getCategories(),
      merchants: store.listMerchants(),
      error: 'An error occurred loading your dashboard.'
    });
  }
});

// ========== ADMIN ROUTES ==========

// Admin dashboard with comprehensive views
app.get('/admin', requireAdmin, (req, res) => {
  try {
    const merchants = store.listMerchants();
    const categories = store.getCategories();
    const orders = store.getAllOrders();
    const customers = store.getAllCustomers();
    const totalRevenue = orders.reduce((sum, o) => sum + (o.price || 0), 0);

    res.render('admin_dashboard', {
      title: 'Admin Dashboard',
      merchants,
      categories,
      orders,
      customers,
      stats: {
        totalMerchants: merchants.length,
        totalCustomers: customers.length,
        totalOrders: orders.length,
        totalRevenue,
        pendingOrders: orders.filter((o) => o.status === 'pending').length,
        completedOrders: orders.filter((o) => o.status === 'completed').length
      }
    });
  } catch (error) {
    console.error('Admin dashboard error:', error);
    res.render('admin_dashboard', {
      title: 'Admin Dashboard',
      merchants: [],
      categories: store.getCategories(),
      orders: [],
      customers: [],
      stats: {},
      error: 'An error occurred loading the admin dashboard.'
    });
  }
});

// ========== ERROR HANDLING ==========

// 404 error page
app.use((req, res) => {
  res.status(404).render('404', { title: 'Page Not Found' });
});

// ========== SERVER STARTUP ==========

app.listen(PORT, () => {
  console.log(`✓ Marketplace app running on http://localhost:${PORT}`);
  console.log(`✓ Session secret: ${process.env.SESSION_SECRET ? 'configured' : 'using default'}`);
  console.log(`✓ Stripe: ${process.env.STRIPE_SECRET_KEY ? 'configured' : 'test mode (placeholder)'}`);
});
