const crypto = require('node:crypto');

function normalizeDebate(value) {
  if (!value || typeof value !== 'object') return null;
  const challenge = Array.isArray(value.challenge) ? value.challenge : [];
  const defense = Array.isArray(value.defense) ? value.defense : [];
  const rebuttal = Array.isArray(value.rebuttal) ? value.rebuttal : [];
  const minority = Array.isArray(value.minority_report) ? value.minority_report : [];
  const unresolved = Array.isArray(value.unresolved) ? value.unresolved : [];
  const resolved = Array.isArray(value.resolved) ? value.resolved : [];
  if (!challenge.length && !defense.length && !rebuttal.length) return null;
  const normalized = {
    challenge: challenge.map(item => ({
      candidate_id: String(item.candidate_id || ''),
      objection: String(item.objection || '').trim(),
      severity: ['low', 'medium', 'high', 'critical'].includes(item.severity)
        ? item.severity
        : 'medium',
      evidence: String(item.evidence || '').trim()
    })).filter(item => item.candidate_id && item.objection),
    defense: defense.map(item => ({
      candidate_id: String(item.candidate_id || ''),
      response: String(item.response || '').trim(),
      evidence: String(item.evidence || '').trim()
    })).filter(item => item.candidate_id && item.response),
    rebuttal: rebuttal.map(item => ({
      candidate_id: String(item.candidate_id || ''),
      response: String(item.response || '').trim(),
      evidence: String(item.evidence || '').trim()
    })).filter(item => item.candidate_id && item.response),
    minority_report: minority.map(item => ({
      candidate_id: String(item.candidate_id || ''),
      reason: String(item.reason || '').trim(),
      evidence: String(item.evidence || '').trim()
    })).filter(item => item.candidate_id && item.reason),
    unresolved: unresolved.map(item => ({
      candidate_id: String(item.candidate_id || ''),
      objection: String(item.objection || '').trim(),
      reason: String(item.reason || '').trim()
    })).filter(item => item.candidate_id && item.objection),
    resolved: resolved.map(item => ({
      candidate_id: String(item.candidate_id || ''),
      objection: String(item.objection || '').trim(),
      resolution: String(item.resolution || '').trim(),
      evidence: String(item.evidence || '').trim()
    })).filter(item => item.candidate_id && item.objection && item.resolution),
    meaningful_objections: Number.isInteger(value.meaningful_objections)
      ? value.meaningful_objections
      : challenge.length
  };
  return normalized;
}

function saveDebateRound(db, jobId, roundNumber, data) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO debate_rounds(
      id, job_id, round_number, challenger_provider_id, defender_provider_id,
      challenge_json, defense_json, rebuttal_json, minority_report_json,
      unresolved_json, meaningful_objection_count,       resolved_json, stopping_reason,
      status, created_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, jobId, roundNumber,
    data.challengerProviderId || null,
    data.defenderProviderId || null,
    JSON.stringify(data.debate.challenge || []),
    JSON.stringify(data.debate.defense || []),
    JSON.stringify(data.debate.rebuttal || []),
    JSON.stringify(data.debate.minority_report || []),
    JSON.stringify(data.debate.unresolved || []),
    JSON.stringify(data.debate.resolved || []),
    data.debate.meaningful_objections || 0,
    data.stoppingReason || null,
    data.status || 'succeeded',
    new Date().toISOString(),
    new Date().toISOString()
  );
  return id;
}

function debateStoppingReason(rounds, maxRounds) {
  const latest = rounds[rounds.length - 1];
  if (!latest) return 'No debate round was produced.';
  if (latest.meaningful_objections === 0) {
    return 'No meaningful new objection appeared.';
  }
  if (rounds.length >= maxRounds) {
    return 'Maximum debate rounds reached.';
  }
  return null;
}

module.exports = { normalizeDebate, saveDebateRound, debateStoppingReason };
