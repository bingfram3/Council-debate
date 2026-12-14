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

  const syncDb = {
    prepare: (sql) => createSyncStatement(sql),
    exec: (sql) => runSync(sql),
    transaction: (callback) => runTransaction(callback),
    close: () => pool.end(),
    get: (sql, ...params) => runSync(sql, params).then(rows => rows[0] || null),
    all: (sql, ...params) => runSync(sql, params),
    run: (sql, ...params) => runSync(sql, params)
  };

  runMigrations(syncDb);
  return syncDb;
}

function convertPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => {
    index += 1;
    return `$${index}`;
  });
}

function runSync(sql, params = []) {
  return new Promise((resolve, reject) => {
    pool.connect((err, client, done) => {
      if (err) return reject(err);
      
      const pgSql = convertPlaceholders(sql);
      
      client.query(pgSql, params, (err, result) => {
        done();
        if (err) return reject(err);
        
        const isSelect = sql.trim().toUpperCase().startsWith('SELECT') ||
                         sql.trim().toUpperCase().startsWith('WITH');
        
        if (isSelect) {
          resolve(result.rows);
        } else {
          resolve({ 
            changes: result.rowCount, 
            lastInsertRowid: result.rows[0]?.id 
          });
        }
      });
    });
  });
}

function createSyncStatement(sql) {
  return {
    run: (...params) => runSync(sql, params),
    get: (...params) => runSync(sql, params).then(rows => rows[0] || null),
    all: (...params) => runSync(sql, params)
  };
}

function runTransaction(callback) {
  return new Promise((resolve, reject) => {
    pool.connect((err, client, done) => {
      if (err) return reject(err);
      
      client.query('BEGIN', (err) => {
        if (err) {
          done();
          return reject(err);
        }
        
        const tx = {
          prepare: (sql) => createTxStatement(client, sql),
          exec: (sql) => runTxQuery(client, sql),
          get: (sql, ...params) => runTxQuery(client, sql, params).then(rows => rows[0] || null),
          all: (sql, ...params) => runTxQuery(client, sql, params),
          run: (sql, ...params) => runTxQuery(client, sql, params)
        };
        
        Promise.resolve(callback(tx))
          .then(result => {
            client.query('COMMIT', (err) => {
              done();
              if (err) return reject(err);
              resolve(result);
            });
          })
          .catch(error => {
            client.query('ROLLBACK', (err) => {
              done();
              if (err) console.error('Rollback error:', err);
              reject(error);
            });
          });
      });
    });
  });
}

function createTxStatement(client, sql) {
  const pgSql = convertPlaceholders(sql);
  return {
    run: (...params) => runTxQuery(client, pgSql, params),
    get: (...params) => runTxQuery(client, pgSql, params).then(rows => rows[0] || null),
    all: (...params) => runTxQuery(client, pgSql, params)
  };
}

function runTxQuery(client, sql, params = []) {
  return new Promise((resolve, reject) => {
    client.query(sql, params, (err, result) => {
      if (err) return reject(err);
      
      const isSelect = sql.trim().toUpperCase().startsWith('SELECT') ||
                       sql.trim().toUpperCase().startsWith('WITH');
      
      if (isSelect) {
        resolve(result.rows);
      } else {
        resolve({ 
          changes: result.rowCount, 
          lastInsertRowid: result.rows[0]?.id 
        });
      }
    });
  });
}

function runMigrations(db) {
  fs.mkdirSync(MIGRATIONS_DIR, { recursive: true });
  
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `).then(() => {
    db.all('SELECT version FROM schema_migrations').then(appliedResult => {
      const applied = new Set(appliedResult.map(row => row.version));
      const migrations = fs.readdirSync(MIGRATIONS_DIR)
        .filter(name => /^\d+_.*\.sql$/.test(name))
        .sort()
        .map(name => ({ version: Number(name.split('_')[0]), name }));

      const runMigration = async (index) => {
        if (index >= migrations.length) return;
        const migration = migrations[index];
        if (applied.has(migration.version)) return runMigration(index + 1);
        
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
        return runMigration(index + 1);
      };
      
      runMigration(0).catch(err => console.error('Migration error:', err));
    });
  });
}

module.exports = { openDatabase };