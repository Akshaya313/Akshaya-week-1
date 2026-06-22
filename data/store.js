const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'db.json');
let db = loadDatabase();

function loadDatabase() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = {
      lastId: {
        user: 1,
        service: 1,
        order: 1,
        review: 1
      },
      categories: ['Home', 'Beauty', 'Pet', 'Wellness', 'Tutoring', 'Fitness'],
      users: [
        {
          id: 'user-1',
          name: 'Platform Admin',
          email: 'admin@example.com',
          password: '',
          role: 'admin',
          createdAt: new Date().toISOString()
        }
      ],
      orders: [],
      reviews: [],
      transactions: []
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function saveDatabase() {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function getCategories() {
  return db.categories;
}

function findUserByEmail(email) {
  return db.users.find((user) => user.email.toLowerCase() === email.toLowerCase());
}

function getUserById(id) {
  return db.users.find((user) => user.id === id);
}

function getAllCustomers() {
  return db.users.filter((user) => user.role === 'customer');
}

function saveUser(user) {
  const index = db.users.findIndex((item) => item.id === user.id);
  if (index >= 0) {
    db.users[index] = user;
  } else {
    db.users.push(user);
  }
  saveDatabase();
  return user;
}

function getMerchantById(id) {
  return db.users.find((user) => user.id === id && user.role === 'merchant');
}

function listMerchants() {
  return db.users.filter((user) => user.role === 'merchant');
}

function getServiceById(merchantId, serviceId) {
  const merchant = getMerchantById(merchantId);
  if (!merchant) return null;
  return merchant.services.find((s) => s.id === serviceId);
}

function getAllServices() {
  const services = [];
  listMerchants().forEach((merchant) => {
    merchant.services.forEach((service) => {
      services.push({ ...service, merchantId: merchant.id, merchantName: merchant.name });
    });
  });
  return services;
}

function nextId(kind) {
  db.lastId[kind] = (db.lastId[kind] || 0) + 1;
  saveDatabase();
  return `${kind}-${db.lastId[kind]}`;
}

function addOrder(order) {
  db.orders.push(order);
  saveDatabase();
  return order;
}

function updateOrder(orderId, updates) {
  const index = db.orders.findIndex((order) => order.id === orderId);
  if (index >= 0) {
    db.orders[index] = { ...db.orders[index], ...updates };
    saveDatabase();
    return db.orders[index];
  }
  return null;
}

function getOrderById(id) {
  return db.orders.find((order) => order.id === id);
}

function getOrdersForMerchant(merchantId) {
  return db.orders.filter((order) => order.merchantId === merchantId).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function getOrdersForCustomer(customerId) {
  return db.orders.filter((order) => order.customerId === customerId).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function getAllOrders() {
  return db.orders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function getOrdersByStatus(status) {
  return db.orders.filter((order) => order.status === status);
}

function searchMerchants(query, category) {
  let merchants = listMerchants();
  if (category) {
    merchants = merchants.filter((m) => m.category === category);
  }
  if (query) {
    const lower = query.toLowerCase();
    merchants = merchants.filter(
      (m) =>
        m.name.toLowerCase().includes(lower) ||
        m.category.toLowerCase().includes(lower) ||
        (m.description || '').toLowerCase().includes(lower)
    );
  }
  return merchants;
}

function addReview(review) {
  db.reviews.push(review);
  saveDatabase();
  return review;
}

function getReviewsForMerchant(merchantId) {
  const merchant = getMerchantById(merchantId);
  if (!merchant) return [];
  return merchant.reviews || [];
}

function getMerchantStats(merchantId) {
  const orders = getOrdersForMerchant(merchantId);
  const reviews = getReviewsForMerchant(merchantId);
  const totalRevenue = orders.reduce((sum, o) => sum + (o.price || 0), 0);
  const avgRating = reviews.length > 0 ? (reviews.reduce((sum, r) => sum + (r.rating || 0), 0) / reviews.length) : 0;
  return {
    totalOrders: orders.length,
    completedOrders: orders.filter((o) => o.status === 'completed').length,
    totalRevenue,
    averageRating: avgRating.toFixed(1),
    reviewCount: reviews.length
  };
}

function addTransaction(transaction) {
  db.transactions.push(transaction);
  saveDatabase();
  return transaction;
}

function getTransactionsForMerchant(merchantId) {
  return db.transactions.filter((t) => t.merchantId === merchantId);
}

module.exports = {
  getCategories,
  findUserByEmail,
  getUserById,
  getAllCustomers,
  saveUser,
  getMerchantById,
  listMerchants,
  getServiceById,
  getAllServices,
  nextId,
  addOrder,
  updateOrder,
  getOrderById,
  getOrdersForMerchant,
  getOrdersForCustomer,
  getAllOrders,
  getOrdersByStatus,
  searchMerchants,
  addReview,
  getReviewsForMerchant,
  getMerchantStats,
  addTransaction,
  getTransactionsForMerchant
};
