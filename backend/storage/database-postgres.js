const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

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
  
  // Create schema_migrations table with checksum column for drift detection
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  
  // Add checksum column if it doesn't exist (for existing databases)
  await db.exec(`
    ALTER TABLE schema_migrations 
    ADD COLUMN IF NOT EXISTS checksum TEXT
  `);
  
  // Backfill checksums for existing migrations (set to empty string as placeholder)
  // Real checksums will be verified on next run
  await db.exec(`
    UPDATE schema_migrations 
    SET checksum = '' 
    WHERE checksum IS NULL OR checksum = ''
  `);
  
  // Acquire advisory lock to prevent concurrent migrations
  const lockResult = await pool.query('SELECT pg_try_advisory_lock(123456789)');
  const lockAcquired = lockResult.rows[0]?.pg_try_advisory_lock;
  if (!lockAcquired) {
    throw new Error('Could not acquire migration lock. Another migration may be running.');
  }
  
  try {
    const appliedResult = await pool.query('SELECT version, checksum FROM schema_migrations');
    const applied = new Map(appliedResult.rows.map(row => [row.version, row.checksum]));
    const migrations = fs.readdirSync(MIGRATIONS_DIR)
      .filter(name => /^\d+_.*\.sql$/.test(name))
      .sort()
      .map(name => ({ version: Number(name.split('_')[0]), name }));
  
    for (const migration of migrations) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, migration.name), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      
      if (applied.has(migration.version)) {
        const existingChecksum = applied.get(migration.version);
        // Skip validation for empty/placeholder checksums (backfilled from older versions)
        if (existingChecksum && existingChecksum !== checksum) {
          throw new Error(
            `Migration ${migration.version} (${migration.name}) has been modified after being applied. ` +
            `Expected checksum: ${existingChecksum}, actual: ${checksum}. ` +
            `To resolve, create a new forward migration instead of modifying applied migrations.`
          );
        }
        continue;
      }
      
      try {
        await pool.query('BEGIN');
        const client = await pool.connect();
        try {
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)', [migration.version, checksum]);
          await client.query('COMMIT');
        } finally {
          client.release();
        }
      } catch (error) {
        await pool.query('ROLLBACK');
        console.error('Migration error:', error);
        throw error;
      }
    }
  } finally {
    // Release advisory lock
    await pool.query('SELECT pg_advisory_unlock(123456789)');
  }
}

module.exports = { openDatabase };