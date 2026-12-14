const crypto = require('node:crypto');

const VERCEL_MAX_DURATION_MS = 55000;

function createJobQueueProcessor({ db, providerManager }) {
  async function processJobQueue() {
    const now = new Date().toISOString();
    const interruptedJobs = db.prepare(`
      SELECT id, session_id FROM jobs
      WHERE status IN ('planning', 'running', 'cancelling', 'paused')
      AND (finished_at IS NULL OR cancelled_at IS NULL)
    `).all();

    for (const job of interruptedJobs) {
      await resumeJob(job.id);
    }
  }

  async function resumeJob(jobId) {
    const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
    if (!job) return { error: 'Job not found' };
    if (!['planning', 'running', 'cancelling', 'paused', 'interrupted'].includes(job.status)) {
      return { status: job.status, message: 'Job not in resumable state' };
    }

    const session = db.prepare('SELECT settings_json FROM sessions WHERE id=?').get(job.session_id);
    if (!session) return { error: 'Session not found' };

    const settings = JSON.parse(session.settings_json || '{}');
    const { runIntelligenceLoop } = require('../engine/intelligence-loop');

    const controller = new AbortController();
    const pauseState = { requested: false, resolve: null, wait: null };

    db.prepare("UPDATE jobs SET status='running', finished_at=NULL, error_summary=NULL WHERE id=?").run(jobId);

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
        resume: true
      });
      return { success: true };
    } catch (error) {
      if (error.code === 'TIME_LIMIT') {
        db.prepare("UPDATE jobs SET status='running', error_summary=? WHERE id=?").run('Time limit reached, will resume on next trigger', jobId);
        return { resumed: true, reason: 'time_limit' };
      }
      if (error.code === 'CANCELLED') {
        return { cancelled: true };
      }
      throw error;
    }
  }

  async function processNextStage(jobId) {
    const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
    if (!job) return { error: 'Job not found' };

    const lastCompletedStage = db.prepare(`
      SELECT stage_type FROM stages WHERE job_id=? AND status='succeeded' ORDER BY finished_at DESC LIMIT 1
    `).get(jobId);

    return { lastStage: lastCompletedStage?.stage_type };
  }

  return { processJobQueue, resumeJob, processNextStage };
}

module.exports = { createJobQueueProcessor, VERCEL_MAX_DURATION_MS };