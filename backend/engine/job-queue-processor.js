const crypto = require('node:crypto');
const { getResumeData, saveJobResumedCheckpoint, saveJobCancelledCheckpoint } = require('./checkpoint-integration');

const VERCEL_MAX_DURATION_MS = 55000;

function createJobQueueProcessor({ db, providerManager }) {
  async function processJobQueue() {
    const now = new Date().toISOString();
    
    // Atomically claim up to 5 queued jobs
    const claimedJobs = await claimJobs(db, 5);
    
    for (const job of claimedJobs) {
      await processJob(job.id);
    }
  }

  async function claimJobs(db, limit = 5) {
    const now = new Date().toISOString();
    
    // Use transaction to atomically claim jobs
    return await db.transaction(async (tx) => {
      // Get queued jobs that haven't been claimed
      const queuedJobs = await tx.all(`
        SELECT id, session_id FROM jobs
        WHERE status = 'queued'
        ORDER BY created_at ASC
        LIMIT ?
      `, limit);
      
      if (queuedJobs.length === 0) return [];
      
      // Atomically update status to 'claimed' for these jobs
      const jobIds = queuedJobs.map(j => j.id);
      const placeholders = jobIds.map(() => '?').join(',');
      
      await tx.run(`
        UPDATE jobs 
        SET status = 'claimed', claimed_at = ?, worker_id = ?
        WHERE id IN (${placeholders}) AND status = 'queued'
      `, now, crypto.randomUUID().slice(0, 8), ...jobIds);
      
      // Verify which jobs were actually claimed
      const claimed = await tx.all(`
        SELECT id, session_id FROM jobs
        WHERE id IN (${placeholders}) AND status = 'claimed'
      `, ...jobIds);
      
      return claimed;
    });
  }

  async function processJob(jobId) {
    const now = new Date().toISOString();
    
    try {
      const job = await db.get('SELECT * FROM jobs WHERE id=?', jobId);
      if (!job) return { error: 'Job not found' };
      if (job.status !== 'claimed') {
        return { status: job.status, message: 'Job not in claimed state' };
      }

      const session = await db.get('SELECT settings_json FROM sessions WHERE id=?', job.session_id);
      if (!session) return { error: 'Session not found' };

      const settings = JSON.parse(session.settings_json || '{}');
      const { runIntelligenceLoop } = require('../engine/intelligence-loop');

      const controller = new AbortController();
      const pauseState = { requested: false, resolve: null, wait: null };

      // Update to 'running' with worker info
      await db.run("UPDATE jobs SET status='running', finished_at=NULL, error_summary=NULL, worker_id=? WHERE id=?", crypto.randomUUID().slice(0, 8), jobId);

      // Save resume checkpoint
      await saveJobResumedCheckpoint(db, jobId, { 
        resumedAt: now,
        workerId: crypto.randomUUID().slice(0, 8)
      });

      // Get resume data for intelligence loop
      const resumeData = await require('./checkpoint-integration').getResumeData(db, jobId);

      try {
        await runIntelligenceLoop({
          db,
          providerManager,
          jobId,
          task: settings.task,
          providerIds: settings.providerIds,
          depth: settings.depth || 2,
          maxIterations: settings.maxIterations || 3,
          mode: settings.mode || 'answer',
          language: settings.language || '',
          maxRuntimeMs: settings.maxRuntimeMs || 180000,
          roleConfig: settings.roleConfig || {},
          abortSignal: controller.signal,
          pauseState,
          resume: true,
          resumeData
        });
        return { success: true };
      } catch (error) {
        if (error.code === 'TIME_LIMIT') {
          // Release claim so cron can pick it up again
          await db.run("UPDATE jobs SET status='queued', error_summary=?, worker_id=NULL WHERE id=?", 'Time limit reached, will resume on next trigger', jobId);
          return { resumed: true, reason: 'time_limit' };
        }
        if (error.code === 'CANCELLED') {
          await db.run("UPDATE jobs SET status='cancelled', finished_at=?, worker_id=NULL WHERE id=?", now, jobId);
          await saveJobCancelledCheckpoint(db, jobId, { cancelledAt: now, reason: error.message });
          return { cancelled: true };
        }
        throw error;
      }
    } catch (error) {
      // On any error, release the claim
      await db.run("UPDATE jobs SET status='queued', error_summary=?, worker_id=NULL WHERE id=?", error.message, jobId);
      throw error;
    }
  }

  async function processNextStage(jobId) {
    const job = await db.get('SELECT * FROM jobs WHERE id=?', jobId);
    if (!job) return { error: 'Job not found' };

    const lastCompletedStage = await db.get(`
      SELECT stage_type FROM stages WHERE job_id=? AND status='succeeded' ORDER BY finished_at DESC LIMIT 1
    `, jobId);

    return { lastStage: lastCompletedStage?.stage_type };
  }

  return { processJobQueue, processJob, processNextStage };
}

module.exports = { createJobQueueProcessor, VERCEL_MAX_DURATION_MS };