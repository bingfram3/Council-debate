const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations-postgres');

let pool = null;

async function openDatabase(connectionString) {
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
    prepare: (sql) => createStatement(sql),
    exec: (sql) => run(sql),
    transaction: (callback) => runTransaction(callback),
    close: () => pool.end(),
    get: (sql, ...params) => run(sql, params).then(rows => rows[0] || null),
    all: (sql, ...params) => run(sql, params),
    run: (sql, ...params) => run(sql, params)
  };

  await runMigrations(db);
  return db;
}

function convertPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => {
    index += 1;
    return `$${index}`;
  });
}

async function run(sql, params = []) {
  const pgSql = convertPlaceholders(sql);
  const client = await pool.connect();
  try {
    const result = await client.query(pgSql, params);
    
    const isSelect = sql.trim().toUpperCase().startsWith('SELECT') ||
                     sql.trim().toUpperCase().startsWith('WITH');
    
    if (isSelect) {
      return result.rows;
    } else {
      return { 
        changes: result.rowCount, 
        lastInsertRowid: result.rows[0]?.id 
      };
    }
  } finally {
    client.release();
  }
}

function createStatement(sql) {
  return {
    run: (...params) => run(sql, params),
    get: (...params) => run(sql, params).then(rows => rows[0] || null),
    all: (...params) => run(sql, params)
  };
}

async function runTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    
    const tx = {
      prepare: (sql) => createTxStatement(client, sql),
      exec: (sql) => runTxQuery(client, sql),
      get: (sql, ...params) => runTxQuery(client, sql, params).then(rows => rows[0] || null),
      all: (sql, ...params) => runTxQuery(client, sql, params),
      run: (sql, ...params) => runTxQuery(client, sql, params)
    };
    
    try {
      const result = await callback(tx);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    client.release();
  }
}

function createTxStatement(client, sql) {
  const pgSql = convertPlaceholders(sql);
  return {
    run: (...params) => runTxQuery(client, pgSql, params),
    get: (...params) => runTxQuery(client, pgSql, params).then(rows => rows[0] || null),
    all: (...params) => runTxQuery(client, pgSql, params)
  };
}

async function runTxQuery(client, sql, params = []) {
  const result = await client.query(sql, params);
  
  const isSelect = sql.trim().toUpperCase().startsWith('SELECT') ||
                   sql.trim().toUpperCase().startsWith('WITH');
  
  if (isSelect) {
    return result.rows;
  } else {
    return { 
      changes: result.rowCount, 
      lastInsertRowid: result.rows[0]?.id 
    };
  }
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
    try {
      await db.transaction(async (tx) => {
        await tx.exec(sql);
        await tx.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(migration.version);
      });
    } catch (error) {
      console.error('Migration error:', error);
      throw error;
    }
  }
}

module.exports = { openDatabase };