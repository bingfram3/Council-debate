const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations-postgres');

let pool = null;

function openDatabase(connectionString) {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required for PostgreSQL connection');
  }

  pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
  });

  pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err);
  });

  const db = {
    prepare: (sql) => {
      return {
        run: async (...params) => {
          const client = await pool.connect();
          try {
            const result = await client.query(sql, params);
            return { changes: result.rowCount, lastInsertRowid: result.rows[0]?.id };
          } finally {
            client.release();
          }
        },
        get: async (...params) => {
          const client = await pool.connect();
          try {
            const result = await client.query(sql, params);
            return result.rows[0] || null;
          } finally {
            client.release();
          }
        },
        all: async (...params) => {
          const client = await pool.connect();
          try {
            const result = await client.query(sql, params);
            return result.rows;
          } finally {
            client.release();
          }
        },
        exec: async (sql) => {
          const client = await pool.connect();
          try {
            await client.query(sql);
          } finally {
            client.release();
          }
        },
        close: async () => {
          await pool.end();
        }
      };
    },
    exec: async (sql) => {
      const client = await pool.connect();
      try {
        await client.query(sql);
      } finally {
        client.release();
      }
    },
    close: async () => {
      await pool.end();
    }
  };

  runMigrations(db);
  return db;
}

async function runMigrations(db) {
  fs.mkdirSync(MIGRATIONS_DIR, { recursive: true });
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const appliedResult = await db.all('SELECT version FROM schema_migrations');
  const applied = new Set(appliedResult.map(row => row.version));
  const migrations = fs.readdirSync(MIGRATIONS_DIR)
    .filter(name => /^\d+_.*\.sql$/.test(name))
    .sort()
    .map(name => ({ version: Number(name.split('_')[0]), name }));

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, migration.name), 'utf8');
    await db.exec('BEGIN');
    try {
      await db.exec(sql);
      await db.prepare('INSERT INTO schema_migrations(version) VALUES ($1)').run(migration.version);
      await db.exec('COMMIT');
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  }
  return db;
}

module.exports = { openDatabase };