const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations-postgres');

let pool = null;
let poolPromise = null;
let configuredConnectionString = null;

function getPool(connectionString) {
  // If pool is already initialized, allow internal calls without connection string
  if (poolPromise && !connectionString) {
    return poolPromise;
  }
  
  if (!poolPromise) {
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required for PostgreSQL connection');
    }
    
    poolPromise = (async () => {
      if (!connectionString) {
        throw new Error('DATABASE_URL environment variable is required for PostgreSQL connection');
      }
      
      const newPool = new Pool({
        connectionString,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
        ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
      });
  
      newPool.on('error', (err) => {
        console.error('Unexpected PostgreSQL pool error:', err);
      });
      
      return newPool;
    })();
    configuredConnectionString = connectionString;
  }
  
  // Enforce single-database invariant: prevent silent cross-database reuse
  if (configuredConnectionString !== connectionString) {
    throw new Error(
      'Cross-database reuse detected: openDatabase() called with different connection string. ' +
      'This application enforces a single-database invariant per process.'
    );
  }
  return poolPromise;
}

async function openDatabase(connectionString) {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required for PostgreSQL connection');
  }

  pool = await getPool(connectionString);

  pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err);
  });

  const db = {
    prepare: (sql) => createStatement(sql),
    exec: (sql) => run(sql),
    transaction: (callback) => runTransaction(callback),
    close: () => {
      // Note: We don't close the pool here as it's shared
      // The pool will be closed when the process exits
    },
    get: (sql, ...params) => run(sql, params).then(rows => rows[0] || null),
    all: (sql, ...params) => run(sql, params),
    run: (sql, ...params) => run(sql, params)
  };

  await runMigrations();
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
  const pool = await getPool();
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
  const pool = await getPool();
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

async function runMigrations() {
  fs.mkdirSync(MIGRATIONS_DIR, { recursive: true });
  
  // Acquire advisory lock FIRST to protect all migration setup and execution
  const pool = await getPool();
  const lockClient = await pool.connect();
  try {
    const lockResult = await lockClient.query('SELECT pg_try_advisory_lock(123456789)');
    const lockAcquired = lockResult.rows[0]?.pg_try_advisory_lock;
    if (!lockAcquired) {
      throw new Error('Could not acquire migration lock. Another migration may be running.');
    }
    
    try {
      // Use the LOCK-CLIENT for all initialization and migration operations
      await initializeSchemaMigrationsTable(lockClient);
      await ensureChecksumColumn(lockClient);
      await backfillChecksums(lockClient);
      await runMigrationFiles(lockClient);
    } finally {
      // Release advisory lock on the same client
      await lockClient.query('SELECT pg_advisory_unlock(123456789)');
    }
  } finally {
    lockClient.release();
  }
}

async function initializeSchemaMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      checksum TEXT NOT NULL DEFAULT '',
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function ensureChecksumColumn(client) {
  // Check if checksum column exists, add if missing
  const result = await client.query(`
    SELECT column_name FROM information_schema.columns 
    WHERE table_name = 'schema_migrations' AND column_name = 'checksum'
  `);
  
  if (result.rows.length === 0) {
    await client.query(`
      ALTER TABLE schema_migrations 
      ADD COLUMN checksum TEXT NOT NULL DEFAULT ''
    `);
  }
}

async function backfillChecksums(client) {
  // For existing migrations without checksums, we cannot compute historical checksums.
  // Mark them as 'unverified' so they can be tracked.
  // We don't compute a fake checksum - we leave them as 'unverified' marker.
  await client.query(`
    UPDATE schema_migrations 
    SET checksum = 'unverified' 
    WHERE checksum IS NULL OR checksum = ''
  `);
}

async function runMigrationFiles(lockClient) {
  const appliedResult = await lockClient.query('SELECT version, checksum FROM schema_migrations');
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
      // 'unverified' means we cannot verify this migration's original content
      if (existingChecksum && existingChecksum !== 'unverified' && existingChecksum !== checksum) {
        throw new Error(
          `Migration ${migration.version} (${migration.name}) has been modified after being applied. ` +
          `Expected checksum: ${existingChecksum}, actual: ${checksum}. ` +
          `To resolve, create a new forward migration instead of modifying applied migrations.`
        );
      }
      continue;
    }
    
    // Execute migration in a single transaction on the lock client
    await lockClient.query('BEGIN');
    try {
      await lockClient.query(sql);
      await lockClient.query(
        'INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)', 
        [migration.version, checksum]
      );
      await lockClient.query('COMMIT');
    } catch (error) {
      await lockClient.query('ROLLBACK');
      console.error('Migration error:', error);
      throw error;
    }
  }
}

module.exports = { openDatabase };