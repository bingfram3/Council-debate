class Database {
  constructor() {
    if (this.constructor === Database) {
      throw new Error('Database is an abstract class. Use SQLiteDatabase or PostgresDatabase.');
    }
  }

  async prepare(sql) {
    throw new Error('prepare() must be implemented by subclass');
  }

  async exec(sql) {
    throw new Error('exec() must be implemented by subclass');
  }

  async transaction(callback) {
    throw new Error('transaction() must be implemented by subclass');
  }

  async close() {
    throw new Error('close() must be implemented by subclass');
  }

  async healthCheck() {
    throw new Error('healthCheck() must be implemented by subclass');
  }
}

class PreparedStatement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
  }

  async run(...params) {
    throw new Error('run() must be implemented by subclass');
  }

  async get(...params) {
    throw new Error('get() must be implemented by subclass');
  }

  async all(...params) {
    throw new Error('all() must be implemented by subclass');
  }
}

module.exports = { Database, PreparedStatement };