const fs = require('fs');
const path = require('path');
require('dotenv').config();

let dbType = 'sqlite';
let sqliteDb = null;
let pgPool = null;

if (process.env.NODE_ENV === 'test') {
  dbType = 'sqlite';
  const Database = require('better-sqlite3');
  sqliteDb = new Database(':memory:');
} else if (process.env.DATABASE_URL || process.env.DB_TYPE === 'postgres') {
  dbType = 'postgres';
  const { Pool } = require('pg');
  pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('localhost')
      ? { rejectUnauthorized: false }
      : false
  });
} else {
  dbType = 'sqlite';
  const Database = require('better-sqlite3');
  const dbDir = path.join(__dirname);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
  sqliteDb = new Database(path.join(dbDir, 'db.sqlite'));
}

// Convert SQLite '?' placeholders to PostgreSQL '$1', '$2', ...
function convertSql(sql) {
  if (dbType !== 'postgres') return sql;
  let index = 1;
  return sql.replace(/\?/g, () => `$${index++}`);
}

async function query(sql, params = []) {
  const convertedSql = convertSql(sql);
  if (dbType === 'postgres') {
    const res = await pgPool.query(convertedSql, params);
    return res.rows;
  } else {
    const stmt = sqliteDb.prepare(convertedSql);
    return stmt.all(params);
  }
}

async function get(sql, params = []) {
  const convertedSql = convertSql(sql);
  if (dbType === 'postgres') {
    const res = await pgPool.query(convertedSql, params);
    return res.rows[0] || null;
  } else {
    const stmt = sqliteDb.prepare(convertedSql);
    return stmt.get(params) || null;
  }
}

async function run(sql, params = []) {
  const convertedSql = convertSql(sql);
  if (dbType === 'postgres') {
    const res = await pgPool.query(convertedSql, params);
    return {
      changes: res.rowCount,
      lastInsertRowid: null // Postgres uses serial or returning, handled in queries if needed
    };
  } else {
    const stmt = sqliteDb.prepare(convertedSql);
    const res = stmt.run(params);
    return {
      changes: res.changes,
      lastInsertRowid: res.lastInsertRowid
    };
  }
}

async function initializeSchema() {
  const usersTable = `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL,
      category TEXT,
      description TEXT,
      availability TEXT,
      suspended INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    )
  `;

  const servicesTable = `
    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL,
      title TEXT NOT NULL,
      price REAL NOT NULL,
      duration TEXT,
      description TEXT,
      created_at TEXT NOT NULL
    )
  `;

  const ordersTable = `
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      service_title TEXT NOT NULL,
      price REAL NOT NULL,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      payment_status TEXT NOT NULL DEFAULT 'pending',
      payment_id TEXT,
      notes TEXT,
      dispute_reason TEXT,
      dispute_status TEXT NOT NULL DEFAULT 'none',
      created_at TEXT NOT NULL
    )
  `;

  const reviewsTable = `
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      rating INTEGER NOT NULL,
      comment TEXT,
      created_at TEXT NOT NULL
    )
  `;

  const sessionsTable = `
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expire TEXT NOT NULL
    )
  `;

  await run(usersTable);
  await run(servicesTable);
  await run(ordersTable);
  await run(reviewsTable);
  await run(sessionsTable);

  // Insert seed admin if not exists
  const adminExists = await get('SELECT id FROM users WHERE role = ?', ['admin']);
  if (!adminExists) {
    const bcrypt = require('bcrypt');
    const adminPassword = await bcrypt.hash('admin123', 10);
    await run(
      'INSERT INTO users (id, name, email, password, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['user-admin', 'System Admin', 'admin@marketplace.com', adminPassword, 'admin', new Date().toISOString()]
    );
  }
}

async function close() {
  if (sqliteDb) {
    sqliteDb.close();
  }
  if (pgPool) {
    await pgPool.end();
  }
}

module.exports = {
  dbType,
  query,
  get,
  run,
  initializeSchema,
  close
};
