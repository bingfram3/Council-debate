const { createJobQueueProcessor } = require('../engine/job-queue-processor');

let processor = null;
let db = null;
let providerManager = null;

function getProcessor(dbInstance, providerManagerInstance) {
  if (!processor) {
    processor = createJobQueueProcessor({ db: dbInstance, providerManager: providerManagerInstance });
  }
  return processor;
}

async function initializeConnections() {
  if (db && providerManager) {
    return { db, providerManager };
  }

  const { openDatabase } = require('../storage/database-postgres');
  const { ProviderManager } = require('../providers/provider-manager');
  const path = require('node:path');
  
  const ROOT = path.resolve(__dirname, '..');
  const DATA_DIR = path.resolve(ROOT, process.env.COUNCIL_DATA_DIR || 'data');
  const SECRET_FILE = path.join(DATA_DIR, 'providers.local.json');
  
  db = await openDatabase(process.env.DATABASE_URL);
  providerManager = new ProviderManager({ db, secretFile: SECRET_FILE });
  
  // Warm up connections
  await db.get('SELECT 1 as ok');
  
  return { db, providerManager };
}

async function cleanupConnections() {
  if (db) {
    try {
      await db.close();
    } catch (error) {
      console.error('Error closing database connection:', error);
    }
    db = null;
    providerManager = null;
    processor = null;
  }
}

module.exports = async function handler(request, response) {
  const startTime = Date.now();
  const requestId = `cron_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  
  // Set timeout for the entire cron job (Vercel max is 60s, leave buffer)
  const timeoutMs = 55000;
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('Cron job timeout')), timeoutMs);
  });

  const authHeader = request.headers.authorization;
  const cronSecret = process.env.CRON_SECRET;
  
  if (!cronSecret) {
    console.error(`[${requestId}] CRON_SECRET not configured`);
    return response.status(500).json({ error: 'CRON_SECRET not configured', requestId });
  }
  
  if (authHeader !== `Bearer ${cronSecret}`) {
    console.warn(`[${requestId}] Invalid cron authorization`);
    return response.status(401).json({ error: 'Unauthorized', requestId });
  }

  try {
    await initializeConnections();
    
    const processor = getProcessor(db, providerManager);
    
    // Race between job processing and timeout
    const result = await Promise.race([
      processor.processJobQueue(),
      timeoutPromise
    ]);
    
    const durationMs = Date.now() - startTime;
    console.log(`[${requestId}] Cron completed in ${durationMs}ms, processed: ${JSON.stringify(result)}`);
    
    return response.status(200).json({ 
      success: true, 
      processed: result,
      durationMs,
      requestId
    });
  } catch (error) {
    const durationMs = Date.now() - startTime;
    console.error(`[${requestId}] Cron job error after ${durationMs}ms:`, error);
    
    // Don't expose internal error details in production
    const isTimeout = error.message === 'Cron job timeout';
    return response.status(500).json({ 
      error: isTimeout ? 'Job processing timeout' : 'Internal server error',
      requestId,
      durationMs
    });
  } finally {
    // Note: We keep connections alive for reuse in subsequent cron runs
    // They will be cleaned up on process exit
  }
};

// Cleanup on process exit
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, cleaning up connections...');
  await cleanupConnections();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, cleaning up connections...');
  await cleanupConnections();
  process.exit(0);
});