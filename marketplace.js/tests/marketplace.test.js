process.env.NODE_ENV = 'test';
const request = require('supertest');
const app = require('../marketplace');
const db = require('../data/db');

describe('Marketplace Integration Tests', () => {
  let customerAgent;
  let merchantAgent;
  let adminAgent;
  let anonymousAgent;

  let customerCsrf = '';
  let merchantCsrf = '';
  let adminCsrf = '';

  let merchantId = '';
  let serviceId = '';
  let orderId = '';

  beforeAll(async () => {
    // Ensure in-memory database schema is ready
    await db.initializeSchema();

    // Create session agents
    customerAgent = request.agent(app);
    merchantAgent = request.agent(app);
    adminAgent = request.agent(app);
    anonymousAgent = request.agent(app);
  });

  // 1. AUTHENTICATION & CSRF TESTS
  test('Should register a new customer and retrieve CSRF token', async () => {
    const res = await customerAgent
      .post('/api/auth/register')
      .send({
        name: 'Jane Customer',
        email: 'customer@test.com',
        password: 'password123',
        role: 'customer'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.user.email).toBe('customer@test.com');
    expect(res.body.csrfToken).toBeDefined();
    customerCsrf = res.body.csrfToken;
  });

  test('Should register a new merchant and retrieve CSRF token', async () => {
    const res = await merchantAgent
      .post('/api/auth/register')
      .send({
        name: 'Bob Merchant',
        email: 'merchant@test.com',
        password: 'password123',
        role: 'merchant',
        category: 'Wellness',
        description: 'Yoga and personal training expert.',
        availability: 'Mon-Fri 8AM-4PM'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.user.role).toBe('merchant');
    
    merchantId = res.body.user.id;
    merchantCsrf = res.body.csrfToken;
  });

  test('Should log in seeded admin account', async () => {
    const res = await adminAgent
      .post('/api/auth/login')
      .send({
        email: 'admin@marketplace.com',
        password: 'admin123'
      });

    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('admin');
    adminCsrf = res.body.csrfToken;
  });

  test('Should reject POST requests with missing/invalid CSRF token', async () => {
    const res = await merchantAgent
      .post('/api/merchants/services')
      .send({
        title: 'Unauthorized Yoga Class',
        price: '30.00'
      }); // No CSRF header

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('CSRF token validation failed.');
  });

  // 2. MERCHANT SERVICE CATALOG TESTS
  test('Should allow authenticated merchant with CSRF to create service', async () => {
    const res = await merchantAgent
      .post('/api/merchants/services')
      .set('x-csrf-token', merchantCsrf)
      .send({
        title: '1-on-1 Yoga Session',
        price: '75.00',
        duration: '1 Hour',
        description: 'Vinyasa yoga flow for relaxation.'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.serviceId).toBeDefined();
    serviceId = res.body.serviceId;
  });

  test('Should allow anonymous users to list merchants and search', async () => {
    const res = await anonymousAgent.get('/api/merchants?category=Wellness');
    expect(res.status).toBe(200);
    expect(res.body.merchants.length).toBeGreaterThan(0);
    expect(res.body.merchants[0].name).toBe('Bob Merchant');
  });

  test('Should retrieve merchant profile details, services and stats', async () => {
    const res = await anonymousAgent.get(`/api/merchants/${merchantId}`);
    expect(res.status).toBe(200);
    expect(res.body.merchant.name).toBe('Bob Merchant');
    expect(res.body.services.length).toBe(1);
    expect(res.body.services[0].title).toBe('1-on-1 Yoga Session');
    expect(res.body.stats.averageRating).toBe(0);
  });

  // 3. BOOKING / CHECKOUT FLOW TESTS
  test('Should allow customer to check out and book service', async () => {
    const res = await customerAgent
      .post('/api/orders')
      .set('x-csrf-token', customerCsrf)
      .send({
        merchantId: merchantId,
        serviceId: serviceId,
        customerName: 'Jane Customer',
        customerEmail: 'customer@test.com'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.orderId).toBeDefined();
    orderId = res.body.orderId;
  });

  test('Should allow merchant to update appointment status & notes', async () => {
    const res = await merchantAgent
      .put(`/api/orders/${orderId}/status`)
      .set('x-csrf-token', merchantCsrf)
      .send({
        status: 'confirmed',
        notes: 'Session scheduled for Friday at 9 AM.'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.order.status).toBe('confirmed');
    expect(res.body.order.notes).toBe('Session scheduled for Friday at 9 AM.');
  });

  // 4. RATINGS & REVIEWS
  test('Should allow customer to write a merchant review', async () => {
    const res = await customerAgent
      .post('/api/reviews')
      .set('x-csrf-token', customerCsrf)
      .send({
        merchantId: merchantId,
        rating: 5,
        comment: 'Amazing private yoga lesson!'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Verify rating updates on profile
    const profileRes = await anonymousAgent.get(`/api/merchants/${merchantId}`);
    expect(profileRes.body.stats.averageRating).toBe(5);
    expect(profileRes.body.stats.reviewCount).toBe(1);
  });

  // 5. DISPUTE MANAGEMENT TESTS
  test('Should allow customer to open a dispute on their booking', async () => {
    const res = await customerAgent
      .post(`/api/orders/${orderId}/dispute`)
      .set('x-csrf-token', customerCsrf)
      .send({
        reason: 'Merchant cancelled last minute.'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.order.status).toBe('disputed');
    expect(res.body.order.dispute_status).toBe('open');
  });

  test('Should allow admin to resolve dispute with refund', async () => {
    const res = await adminAgent
      .post(`/api/admin/orders/${orderId}/resolve-dispute`)
      .set('x-csrf-token', adminCsrf)
      .send({
        resolution: 'refund'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.order.status).toBe('cancelled');
    expect(res.body.order.payment_status).toBe('refunded');
    expect(res.body.order.dispute_status).toBe('resolved_refunded');
  });

  // 6. ADMIN USERS ACCESS CONTROLS (SUSPENSION)
  test('Should allow admin to suspend merchant account', async () => {
    const suspendRes = await adminAgent
      .post(`/api/admin/suspend/${merchantId}`)
      .set('x-csrf-token', adminCsrf);

    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.user.suspended).toBe(1);

    // Verify merchant dashboard access is now blocked (immediate logout)
    const dashboardRes = await merchantAgent.get('/api/orders');
    expect(dashboardRes.status).toBe(403);
    expect(dashboardRes.body.error).toBe('Your account has been suspended by the administrator.');

    // Verify merchant login is blocked
    const loginRes = await anonymousAgent
      .post('/api/auth/login')
      .send({
        email: 'merchant@test.com',
        password: 'password123'
      });

    expect(loginRes.status).toBe(403);
    expect(loginRes.body.error).toBe('Your account has been suspended by the administrator.');
  });

  test('Should allow admin to reinstate suspended merchant', async () => {
    const reinstateRes = await adminAgent
      .post(`/api/admin/suspend/${merchantId}`)
      .set('x-csrf-token', adminCsrf);

    expect(reinstateRes.status).toBe(200);
    expect(reinstateRes.body.user.suspended).toBe(0);

    // Verify merchant login succeeds now
    const loginRes = await anonymousAgent
      .post('/api/auth/login')
      .send({
        email: 'merchant@test.com',
        password: 'password123'
      });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.success).toBe(true);
  });

  afterAll(async () => {
    await db.close();
  });
});
