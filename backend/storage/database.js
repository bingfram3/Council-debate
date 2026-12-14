const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { Database, PreparedStatement } = require('./database-interface');

class SQLitePreparedStatement extends PreparedStatement {
  constructor(db, sql) {
    super(db, sql);
    this.stmt = db.db.prepare(sql);
  }

  run(...params) {
    const result = this.stmt.run(...params);
    return { changes: result.changes, lastInsertRowid: result.lastInsertRowid };
  }

  get(...params) {
    return this.stmt.get(...params) ?? null;
  }

  all(...params) {
    return this.stmt.all(...params);
  }
}

class SQLiteDatabase extends Database {
  constructor(dataDir) {
    super();
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const dbPath = path.join(dataDir, 'council.sqlite');
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA busy_timeout = 5000');
  }

  prepare(sql) {
    return new SQLitePreparedStatement(this, sql);
  }

  exec(sql) {
    this.db.exec(sql);
  }

  transaction(callback) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback(this);
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  close() {
    this.db.close();
  }

  healthCheck() {
    const result = this.get('SELECT 1 as ok');
    return result?.ok === 1;
  }

  get(sql, ...params) {
    const stmt = this.prepare(sql);
    return stmt.get(...params);
  }

  all(sql, ...params) {
    const stmt = this.prepare(sql);
    return stmt.all(...params);
  }

  run(sql, ...params) {
    const stmt = this.prepare(sql);
    return stmt.run(...params);
  }
}

function openDatabase(dataDir) {
  const db = new SQLiteDatabase(dataDir);
  runMigrations(db);
  return db;
}

async function openDatabaseAsync(dataDir) {
  const db = new SQLiteDatabase(dataDir);
  await runMigrations(db);
  return db;
}

function runMigrations(db) {
  const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
  fs.mkdirSync(MIGRATIONS_DIR, { recursive: true });

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const applied = new Set(appliedRows.map(row => row.version));
  const migrations = fs.readdirSync(MIGRATIONS_DIR)
    .filter(name => /^\d+_.*\.sql$/.test(name))
    .sort()
    .map(name => ({ version: Number(name.split('_')[0]), name }));

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, migration.name), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(migration.version);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return db;
}

module.exports = { openDatabase, SQLiteDatabase, SQLitePreparedStatement };