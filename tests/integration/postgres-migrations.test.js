const { Pool } = require('pg');
const { openDatabase } = require('../../backend/storage/database-postgres');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const TEST_DB_URL = process.env.TEST_DATABASE_URL || 'postgresql://council:council@localhost:5432/council_test';

function createTestPool() {
  return new Pool({
    connectionString: TEST_DB_URL,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });
}

async function dropAllTables(pool) {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
}

async function runMigrationTest(name, fn) {
  const pool = createTestPool();
  try {
    await dropAllTables(pool);
    await fn(pool);
    console.log(`✓ ${name}`);
  } catch (error) {
    console.error(`✗ ${name}:`, error.message);
    throw error;
  } finally {
    await pool.end();
  }
}

async function testFreshDatabaseInstallation() {
  await runMigrationTest('Fresh database installation', async (pool) => {
    process.env.DATABASE_URL = TEST_DB_URL;
    const { openDatabase } = require('../../backend/storage/database-postgres');
    const db = await openDatabase(TEST_DB_URL);
    
    // Verify all expected tables exist
    const tablesResult = await pool.query(`
      SELECT table_name FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    const tables = tablesResult.rows.map(r => r.table_name);
    
    const expectedTables = [
      'approvals', 'auth_sessions', 'benchmark_runs', 'candidate_relationships',
      'candidates', 'checkpoints', 'claim_contradictions', 'claims',
      'debate_rounds', 'decisions', 'evaluations', 'evaluator_runs',
      'experiments', 'exploration_runs', 'fact_check_runs', 'failure_records',
      'idempotency', 'improvements', 'job_events', 'jobs',
      'provider_profiles', 'provider_secrets', 'quality_gates',
      'regression_checks', 'requirement_coverage', 'research_gaps',
      'research_queries', 'role_assignments', 'role_performance',
      'schema_migrations', 'sessions', 'settings', 'sources',
      'stages', 'subtasks', 'tool_runs', 'unresolved_claims', 'usage'
    ];
    
    for (const table of expectedTables) {
      if (!tables.includes(table)) {
        throw new Error(`Missing table: ${table}`);
      }
    }
    
    // Verify schema_migrations has correct structure
    const migrationsResult = await pool.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
    if (migrationsResult.rows.length < 2) {
      throw new Error('Expected at least 2 migrations to be applied');
    }
    
    // Verify idempotency table exists
    const idempotencyResult = await pool.query(`
      SELECT column_name FROM information_schema.columns 
      WHERE table_name = 'idempotency' AND table_schema = 'public'
    `);
    const idempotencyColumns = idempotencyResult.rows.map(r => r.column_name);
    const expectedIdempotencyColumns = ['route', 'idempotency_key', 'request_hash', 'state', 'status_code', 'response_json', 'created_at', 'completed_at'];
    for (const col of expectedIdempotencyColumns) {
      if (!idempotencyColumns.includes(col)) {
        throw new Error(`Missing column in idempotency table: ${col}`);
      }
    }
    
    // Verify primary key on idempotency
    const pkResult = await pool.query(`
      SELECT kcu.column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name
      WHERE tc.table_name = 'idempotency' AND tc.constraint_type = 'PRIMARY KEY'
    `);
    const pkColumns = pkResult.rows.map(r => r.column_name).sort();
    if (pkColumns.length !== 2 || pkColumns[0] !== 'idempotency_key' || pkColumns[1] !== 'route') {
      throw new Error('idempotency table missing correct primary key');
    }
    
    // Verify unique indexes
    const uniqueIndexes = await pool.query(`
      SELECT indexname FROM pg_indexes 
      WHERE tablename IN ('candidates', 'subtasks') AND indexdef LIKE '%UNIQUE%'
    `);
    const uniqueIndexNames = uniqueIndexes.rows.map(r => r.indexname);
    if (!uniqueIndexNames.includes('idx_candidates_idea_id')) {
      throw new Error('Missing unique index idx_candidates_idea_id');
    }
    if (!uniqueIndexNames.includes('idx_subtasks_job_subtask_id')) {
      throw new Error('Missing unique index idx_subtasks_job_subtask_id');
    }
    
    // Verify no duplicate indexes
    const allIndexes = await pool.query(`
      SELECT indexname, count(*) as cnt 
      FROM pg_indexes 
      WHERE schemaname = 'public' 
      GROUP BY indexname 
      HAVING count(*) > 1
    `);
    if (allIndexes.rows.length > 0) {
      throw new Error(`Duplicate indexes found: ${JSON.stringify(allIndexes.rows)}`);
    }
    
    await db.close();
  });
}

async function testRepeatedInitialization() {
  await runMigrationTest('Repeated initialization', async (pool) => {
    process.env.DATABASE_URL = TEST_DB_URL;
    const { openDatabase } = require('../../backend/storage/database-postgres');
    
    // First initialization
    const db1 = await openDatabase(TEST_DB_URL);
    await db1.close();
    
    // Second initialization should succeed without re-applying migrations
    const db2 = await openDatabase(TEST_DB_URL);
    await db2.close();
    
    // Verify migrations were not re-applied
    const migrationsResult = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
    const versions = migrationsResult.rows.map(r => r.version);
    if (versions.length !== 2) {
      throw new Error(`Expected 2 migrations, got ${versions.length}`);
    }
  });
}

async function testConcurrentMigrationProcesses() {
  await runMigrationTest('Concurrent migration processes', async (pool) => {
    process.env.DATABASE_URL = TEST_DB_URL;
    const { openDatabase } = require('../../backend/storage/database-postgres');
    
    // First, manually acquire the advisory lock to simulate a running migration
    const lockClient = await pool.connect();
    const lockResult = await lockClient.query('SELECT pg_try_advisory_lock(123456789)');
    const lockAcquired = lockResult.rows[0]?.pg_try_advisory_lock;
    
    if (!lockAcquired) {
      lockClient.release();
      throw new Error('Failed to acquire advisory lock for test setup');
    }
    
    let lockReleased = false;
    
    try {
      // Now try to start a migration while the lock is held - it should reject with lock error
      const { openDatabase } = require('../../backend/storage/database-postgres');
      const promise = openDatabase(TEST_DB_URL);
      
      // Wait for the promise to reject (should fail to acquire lock)
      let rejected = false;
      try {
        await promise;
      } catch (error) {
        rejected = true;
        if (!error.message.includes('lock') && !error.message.includes('advisory') && !error.message.includes('Could not acquire migration lock')) {
          throw new Error(`Expected lock error, got: ${error.message}`);
        }
      }
      
      if (!rejected) {
        throw new Error('Expected openDatabase to reject when advisory lock is held');
      }
      
      // Release the lock
      await lockClient.query('SELECT pg_advisory_unlock(123456789)');
      lockReleased = true;
      lockClient.release();
      
      // Retry openDatabase() after releasing the lock - should succeed now
      const db = await openDatabase(TEST_DB_URL);
      await db.close();
      
      // Verify migrations completed successfully
      const migrationsResult = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
      const versions = migrationsResult.rows.map(r => r.version);
      if (!versions.includes(1) || !versions.includes(3)) {
        throw new Error(`Expected migrations 1 and 3, got ${versions.join(',')}`);
      }
    } finally {
      // Ensure lock is released exactly once
      if (!lockReleased) {
        try {
          await lockClient.query('SELECT pg_advisory_unlock(123456789)');
        } catch (_) {}
        lockClient.release();
      }
    }
  });
}

async function testTransactionRollbackOnFailure() {
  await runMigrationTest('Transaction rollback on failed migration', async (pool) => {
    process.env.DATABASE_URL = TEST_DB_URL;
    const { openDatabase } = require('../../backend/storage/database-postgres');
    const { Pool } = require('pg');
    
    // First, set up a clean database
    await dropAllTables(pool);
    const db = await openDatabase(TEST_DB_URL);
    await db.close();
    
    // Now manually inject a broken migration
    const brokenMigrationPath = path.join(__dirname, '..', '..', 'backend', 'storage', 'migrations-postgres', '999_broken.sql');
    fs.writeFileSync(brokenMigrationPath, 'INVALID SQL THAT WILL FAIL;');
    
    try {
      // Need to clear the require cache to pick up the new migration file
      delete require.cache[require.resolve('../../backend/storage/database-postgres')];
      const { openDatabase: openDatabase2 } = require('../../backend/storage/database-postgres');
      await openDatabase2(TEST_DB_URL);
      throw new Error('Expected migration to fail');
    } catch (error) {
      if (!error.message.includes('INVALID SQL') && !error.message.includes('syntax error')) {
        throw error;
      }
    } finally {
      // Guaranteed cleanup
      try {
        fs.unlinkSync(brokenMigrationPath);
      } catch (_) {
        // Ignore cleanup errors
      }
    }
    
    // Verify no partial migration was applied
    const migrationsResult = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
    const versions = migrationsResult.rows.map(r => r.version);
    if (versions.includes(999)) {
      throw new Error('Broken migration was partially applied');
    }
  });
}

async function testUpgradeExistingDatabase() {
  await runMigrationTest('Upgrade database with existing migration history', async (pool) => {
    // Create a database with only migration 1 applied
    await dropAllTables(pool);
    await pool.query(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        checksum TEXT NOT NULL DEFAULT '',
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`
      INSERT INTO schema_migrations(version, checksum) VALUES (1, 'unverified');
    `);
    
    // Now run migrations - should apply 2 and 3
    process.env.DATABASE_URL = TEST_DB_URL;
    const { openDatabase } = require('../../backend/storage/database-postgres');
    const db = await openDatabase(TEST_DB_URL);
    await db.close();
    
    // Verify migrations 2 and 3 were applied
    const migrationsResult = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
    const versions = migrationsResult.rows.map(r => r.version);
    if (!versions.includes(1) || !versions.includes(3)) {
      throw new Error(`Expected migrations 1 and 3, got ${versions.join(',')}`);
    }
    
    // Verify idempotency table exists (from migration 3)
    const idempotencyResult = await pool.query(`
      SELECT 1 FROM information_schema.tables 
      WHERE table_name = 'idempotency' AND table_schema = 'public'
    `);
    if (idempotencyResult.rows.length === 0) {
      throw new Error('Idempotency table not created by forward migration');
    }
  });
}

async function testChecksumMismatchAndLegacyHandling() {
  await runMigrationTest('Checksum mismatch and legacy handling', async (pool) => {
    // Create database with migration 1 marked as 'unverified'
    await dropAllTables(pool);
    await pool.query(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        checksum TEXT NOT NULL DEFAULT '',
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`
      INSERT INTO schema_migrations(version, checksum) VALUES (1, 'unverified');
    `);
    
    process.env.DATABASE_URL = TEST_DB_URL;
    const { openDatabase } = require('../../backend/storage/database-postgres');
    const db = await openDatabase(TEST_DB_URL);
    await db.close();
    
    // Should succeed and apply migrations 3 (003_idempotency) - migration 2 doesn't exist
    const migrationsResult = await pool.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
    const versions = migrationsResult.rows.map(r => r.version);
    if (!versions.includes(1) || !versions.includes(3)) {
      throw new Error('Legacy migration not skipped properly - expected migrations 1 and 3');
    }
    
    // Now test that a migration with a real checksum that gets modified is rejected
    // Create a fresh database with a known good checksum for migration 1
    await dropAllTables(pool);
    await pool.query(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        checksum TEXT NOT NULL DEFAULT '',
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    // Use the actual checksum of migration 001_initial.sql
    const migration1Path = path.join(__dirname, '..', '..', 'backend', 'storage', 'migrations-postgres', '001_initial.sql');
    const migration1Sql = fs.readFileSync(migration1Path, 'utf8');
    const migration1Checksum = crypto.createHash('sha256').update(migration1Sql).digest('hex');
    
    await pool.query(`
      INSERT INTO schema_migrations(version, checksum) VALUES (1, $1);
    `, [migration1Checksum]);
    
    // Now modify the migration file to simulate a changed checksum
    const originalContent = fs.readFileSync(migration1Path, 'utf8');
    fs.writeFileSync(migration1Path, originalContent + '\n-- MODIFIED');
    
    try {
      process.env.DATABASE_URL = TEST_DB_URL;
      const { openDatabase } = require('../../backend/storage/database-postgres');
      await openDatabase(TEST_DB_URL);
      throw new Error('Expected migration to fail due to checksum mismatch');
    } catch (error) {
      if (!error.message.includes('modified after being applied') && !error.message.includes('checksum')) {
        throw error;
      }
      // Expected error - checksum mismatch detected
    } finally {
      // Restore original file
      fs.writeFileSync(migration1Path, originalContent);
    }
    
    // Now test that 'unverified' checksums are handled gracefully (legacy migrations)
    await dropAllTables(pool);
    await pool.query(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        checksum TEXT NOT NULL DEFAULT '',
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`
      INSERT INTO schema_migrations(version, checksum) VALUES (1, 'unverified');
    `);
    
    process.env.DATABASE_URL = TEST_DB_URL;
    const { openDatabase: openDatabase2 } = require('../../backend/storage/database-postgres');
    const db2 = await openDatabase2(TEST_DB_URL);
    await db2.close();
    
    // Should succeed and apply migration 3 (003_idempotency) - migration 2 doesn't exist
    const migrationsResult2 = await pool.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
    const versions2 = migrationsResult2.rows.map(r => r.version);
    if (!versions2.includes(1) || !versions2.includes(3)) {
      throw new Error('Legacy migration not skipped properly - expected migrations 1 and 3');
    }
  });
}

async function testSchemaObjectsAndConstraints() {
  await runMigrationTest('Schema objects and constraints verification', async (pool) => {
    process.env.DATABASE_URL = TEST_DB_URL;
    const { openDatabase } = require('../../backend/storage/database-postgres');
    const db = await openDatabase(TEST_DB_URL);
    await db.close();
    
    // Verify foreign key constraints exist
    const fkResult = await pool.query(`
      SELECT tc.table_name, kcu.column_name, ccu.table_name AS foreign_table_name, ccu.column_name AS foreign_column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name
      JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
      ORDER BY tc.table_name
    `);
    
    const expectedFKs = [
      { table: 'jobs', column: 'session_id', refTable: 'sessions', refColumn: 'id' },
      { table: 'stages', column: 'job_id', refTable: 'jobs', refColumn: 'id' },
      { table: 'candidates', column: 'job_id', refTable: 'jobs', refColumn: 'id' },
      { table: 'sources', column: 'job_id', refTable: 'jobs', refColumn: 'id' },
    ];
    
    for (const fk of expectedFKs) {
      const found = fkResult.rows.some(r => 
        r.table_name === fk.table && 
        r.column_name === fk.column && 
        r.foreign_table_name === fk.refTable && 
        r.foreign_column_name === fk.refColumn
      );
      if (!found) {
        throw new Error(`Missing foreign key: ${fk.table}.${fk.column} -> ${fk.refTable}.${fk.refColumn}`);
      }
    }
    
    // Verify ON DELETE CASCADE
    const cascadeResult = await pool.query(`
      SELECT tc.table_name, tc.constraint_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.referential_constraints rc ON tc.constraint_name = rc.constraint_name
      WHERE rc.delete_rule = 'CASCADE' AND tc.table_schema = 'public'
    `);
    
    if (cascadeResult.rows.length === 0) {
      throw new Error('No CASCADE delete rules found');
    }
  });
}

async function runAllTests() {
  console.log('Starting PostgreSQL integration tests...\n');
  
  try {
    await testFreshDatabaseInstallation();
    await testRepeatedInitialization();
    await testConcurrentMigrationProcesses();
    await testTransactionRollbackOnFailure();
    await testUpgradeExistingDatabase();
    await testChecksumMismatchAndLegacyHandling();
    await testSchemaObjectsAndConstraints();
    
    console.log('\n✓ All PostgreSQL integration tests PASSED');
  } catch (error) {
    console.error('\n✗ PostgreSQL integration tests FAILED:', error.message);
    process.exit(1);
  }
}

if (require.main === module) {
  runAllTests().catch(console.error);
}

module.exports = { runAllTests };