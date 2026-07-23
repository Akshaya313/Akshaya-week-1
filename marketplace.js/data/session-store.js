const session = require('express-session');
const db = require('./db');

class CustomDatabaseStore extends session.Store {
  constructor() {
    super();
  }

  async get(sid, callback) {
    try {
      const row = await db.get('SELECT sess FROM sessions WHERE sid = ? AND expire > ?', [sid, new Date().toISOString()]);
      if (!row) {
        return callback(null, null);
      }
      const data = JSON.parse(row.sess);
      return callback(null, data);
    } catch (err) {
      return callback(err);
    }
  }

  async set(sid, sessionData, callback) {
    try {
      const expire = (sessionData.cookie && sessionData.cookie.expires)
        ? new Date(sessionData.cookie.expires).toISOString()
        : new Date(Date.now() + 86400000).toISOString(); // 1 day default

      const sessStr = JSON.stringify(sessionData);

      const exists = await db.get('SELECT sid FROM sessions WHERE sid = ?', [sid]);
      if (exists) {
        await db.run('UPDATE sessions SET sess = ?, expire = ? WHERE sid = ?', [sessStr, expire, sid]);
      } else {
        await db.run('INSERT INTO sessions (sid, sess, expire) VALUES (?, ?, ?)', [sid, sessStr, expire]);
      }
      if (callback) callback(null);
    } catch (err) {
      if (callback) callback(err);
    }
  }

  async destroy(sid, callback) {
    try {
      await db.run('DELETE FROM sessions WHERE sid = ?', [sid]);
      if (callback) callback(null);
    } catch (err) {
      if (callback) callback(err);
    }
  }

  async touch(sid, sessionData, callback) {
    try {
      const expire = (sessionData.cookie && sessionData.cookie.expires)
        ? new Date(sessionData.cookie.expires).toISOString()
        : new Date(Date.now() + 86400000).toISOString();
      await db.run('UPDATE sessions SET expire = ? WHERE sid = ?', [expire, sid]);
      if (callback) callback(null);
    } catch (err) {
      if (callback) callback(err);
    }
  }
}

module.exports = CustomDatabaseStore;
