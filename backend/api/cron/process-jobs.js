const { createJobQueueProcessor } = require('../engine/job-queue-processor');

let processor = null;

function getProcessor(db, providerManager) {
  if (!processor) {
    processor = createJobQueueProcessor({ db, providerManager });
  }
  return processor;
}

module.exports = async function handler(request, response) {
  const authHeader = request.headers.authorization;
  const cronSecret = process.env.CRON_SECRET;
  
  if (!cronSecret) {
    return response.status(500).json({ error: 'CRON_SECRET not configured' });
  }
  
  if (authHeader !== `Bearer ${cronSecret}`) {
    return response.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const { openDatabase } = require('../storage/database-postgres');
    const { ProviderManager } = require('../providers/provider-manager');
    const path = require('node:path');
    
    const ROOT = path.resolve(__dirname, '..');
    const DATA_DIR = path.resolve(ROOT, process.env.COUNCIL_DATA_DIR || 'data');
    const SECRET_FILE = path.join(DATA_DIR, 'providers.local.json');
    
    const db = openDatabase(process.env.DATABASE_URL);
    const providerManager = new ProviderManager({ db, secretFile: SECRET_FILE });
    
    const processor = getProcessor(db, providerManager);
    const result = await processor.processJobQueue();
    
    return response.status(200).json({ success: true, processed: result });
  } catch (error) {
    console.error('Cron job error:', error);
    return response.status(500).json({ error: error.message });
  }
};