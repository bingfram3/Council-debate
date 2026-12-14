const crypto = require('node:crypto');
const { saveCheckpointAsync, getLatestCheckpointAsync, getAllCheckpointsAsync } = require('./checkpoint');

const CHECKPOINT_TYPES = {
  STAGE_COMPLETED: 'stage_completed',
  STAGE_STARTED: 'stage_started',
  RESEARCH_COMPLETED: 'research_completed',
  FACT_CHECK_COMPLETED: 'fact_check_completed',
  DEBATE_ROUND_COMPLETED: 'debate_round_completed',
  EVALUATION_COMPLETED: 'evaluation_completed',
  IMPROVEMENT_COMPLETED: 'improvement_completed',
  EXPERIMENT_COMPLETED: 'experiment_completed',
  SYNTHESIS_COMPLETED: 'synthesis_completed',
  JOB_RESUMED: 'job_resumed',
  JOB_PAUSED: 'job_paused',
  JOB_CANCELLED: 'job_cancelled'
};

async function saveStageCheckpoint(db, jobId, stageType, stageData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.STAGE_COMPLETED, {
    stageType,
    stageData,
    timestamp: new Date().toISOString()
  });
}

async function saveResearchCheckpoint(db, jobId, researchData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.RESEARCH_COMPLETED, {
    researchData,
    timestamp: new Date().toISOString()
  });
}

async function saveFactCheckCheckpoint(db, jobId, factCheckData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.FACT_CHECK_COMPLETED, {
    factCheckData,
    timestamp: new Date().toISOString()
  });
}

async function saveDebateCheckpoint(db, jobId, debateData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.DEBATE_ROUND_COMPLETED, {
    debateData,
    timestamp: new Date().toISOString()
  });
}

async function saveEvaluationCheckpoint(db, jobId, evaluationData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.EVALUATION_COMPLETED, {
    evaluationData,
    timestamp: new Date().toISOString()
  });
}

async function saveImprovementCheckpoint(db, jobId, improvementData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.IMPROVEMENT_COMPLETED, {
    improvementData,
    timestamp: new Date().toISOString()
  });
}

async function saveExperimentCheckpoint(db, jobId, experimentData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.EXPERIMENT_COMPLETED, {
    experimentData,
    timestamp: new Date().toISOString()
  });
}

async function saveSynthesisCheckpoint(db, jobId, synthesisData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.SYNTHESIS_COMPLETED, {
    synthesisData,
    timestamp: new Date().toISOString()
  });
}

async function saveJobResumedCheckpoint(db, jobId, resumeData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.JOB_RESUMED, {
    resumeData,
    timestamp: new Date().toISOString()
  });
}

async function saveJobPausedCheckpoint(db, jobId, pauseData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.JOB_PAUSED, {
    pauseData,
    timestamp: new Date().toISOString()
  });
}

async function saveJobCancelledCheckpoint(db, jobId, cancelData) {
  return await saveCheckpointAsync(db, jobId, CHECKPOINT_TYPES.JOB_CANCELLED, {
    cancelData,
    timestamp: new Date().toISOString()
  });
}

async function getLatestCheckpoint(db, jobId, checkpointType) {
  const { getLatestCheckpointAsync } = require('./checkpoint');
  return await getLatestCheckpointAsync(db, jobId, checkpointType);
}

async function getAllCheckpoints(db, jobId) {
  const { getAllCheckpointsAsync } = require('./checkpoint');
  return await getAllCheckpointsAsync(db, jobId);
}

async function getLastCompletedStage(db, jobId) {
  const checkpoint = await getLatestCheckpoint(db, jobId, CHECKPOINT_TYPES.STAGE_COMPLETED);
  if (checkpoint) {
    return checkpoint.stageType;
  }
  return null;
}

async function getResumeData(db, jobId) {
  const checkpoints = await getAllCheckpointsAsync(db, jobId);
  return checkpoints;
}

module.exports = {
  CHECKPOINT_TYPES,
  saveStageCheckpoint,
  saveResearchCheckpoint,
  saveFactCheckCheckpoint,
  saveDebateCheckpoint,
  saveEvaluationCheckpoint,
  saveImprovementCheckpoint,
  saveExperimentCheckpoint,
  saveSynthesisCheckpoint,
  saveJobResumedCheckpoint,
  saveJobPausedCheckpoint,
  saveJobCancelledCheckpoint,
  getLatestCheckpoint,
  getAllCheckpoints,
  getLastCompletedStage,
  getResumeData
};