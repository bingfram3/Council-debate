const crypto = require('node:crypto');

function extractWeaknesses(evaluation, candidates) {
  const weaknesses = [];
  if (!evaluation?.scores?.length) return weaknesses;

  for (const score of evaluation.scores) {
    const candidate = candidates.find(c => c.id === score.candidate_id);
    if (!candidate) continue;

    for (const [criterion, value] of Object.entries(score.scores || {})) {
      if (Number.isFinite(value) && value < 7) {
        weaknesses.push({
          candidateId: candidate.id,
          candidateTitle: candidate.title,
          criterion,
          score: value,
          rationale: score.rationale || 'No rationale provided.',
          evidenceStatus: score.evidence_status || 'unverified'
        });
      }
    }
  }
  return weaknesses;
}

function prioritizeWeaknesses(weaknesses) {
  return [...weaknesses].sort((a, b) => a.score - b.score);
}

function createImprovementPrompt(blueprint, candidates, evaluation, weaknesses, priorImprovements = []) {
  const focusWeaknesses = weaknesses.slice(0, 5);
  const priorSummary = priorImprovements.length
    ? `PRIOR IMPROVEMENTS:\n${priorImprovements.map((imp, i) =>
        `${i + 1}. Candidate ${imp.candidateId}: ${imp.change} (improved ${imp.criterion} from ${imp.beforeScore} to ${imp.afterScore})`
      ).join('\n')}`
    : 'No prior improvements yet.';

  return `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates.map(c => ({
  id: c.id, title: c.title, approach: c.approach, method: c.method,
  principle: c.principle, difference_from_known_approaches: c.difference_from_known_approaches,
  feasibility: c.feasibility, assumptions: c.assumptions, advantages: c.advantages,
  weaknesses: c.weaknesses, risks: c.risks, tests_needed: c.tests_needed,
  evidence: c.evidence, novelty_status: c.novelty_status
})))}
EVALUATION:\n${JSON.stringify(evaluation)}
WEAKEST AREAS:\n${JSON.stringify(focusWeaknesses)}
${priorSummary}

Return ONE JSON object only:
{"improvements":[{"candidate_id":"","change":"","criterion_improved":"","before_score":0,"after_score":0,"regression_risk":[]}],"plateau_detected":false}
Select the single highest-impact improvement. Provide a concrete, testable change. Mark plateau_detected=true if no meaningful improvement is possible.
Do not propose changes that merely rephrase. Focus on mechanism, evidence, feasibility, or testability.`;
}

function parseImprovementResponse(text) {
  const cleaned = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  for (const candidate of [match[0], match[0].replace(/,\s*([}\]])/g, '$1')]) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function applyImprovement(candidate, improvement, candidates) {
  const updated = { ...candidate, id: crypto.randomUUID(), parent_candidate_id: candidate.id };
  const change = improvement.change || '';
  const criterion = improvement.criterion_improved || '';

  if (criterion === 'correctness' || criterion === 'completeness' || criterion === 'feasibility') {
    updated.approach = change ? `${candidate.approach}. Improvement: ${change}` : candidate.approach;
    updated.method = change ? `${candidate.method}. Refined: ${change}` : candidate.method;
  } else if (criterion === 'evidence') {
    updated.evidence = [...(candidate.evidence || []), change];
  } else if (criterion === 'novelty') {
    updated.difference_from_known_approaches = change;
    updated.novelty_status = 'qualified';
  } else {
    updated.weaknesses = [...(candidate.weaknesses || []), change];
  }

  updated.assumptions = [...(candidate.assumptions || [])].filter(a =>
    !a.toLowerCase().includes(criterion.toLowerCase())
  );

  return updated;
}

function detectPlateau(improvements, evaluation, threshold = 0.3) {
  if (!improvements.length) return false;
  const latest = improvements[improvements.length - 1];
  const maxGain = Math.max(...improvements.map(i => (i.after_score || 0) - (i.before_score || 0)));
  return maxGain < threshold && latest.plateau_detected === true;
}

function recordImprovement(db, jobId, improvement, beforeCandidate, afterCandidate, evaluation) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO improvements(
      id, job_id, parent_candidate_id, candidate_id, criterion, change,
      before_score, after_score, evaluation_summary_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, jobId, beforeCandidate.id, afterCandidate.id,
    improvement.criterion_improved, improvement.change,
    improvement.before_score, improvement.after_score,
    JSON.stringify({ rationale: improvement.rationale, regression_risk: improvement.regression_risk }),
    now
  );
  return id;
}

function saveImprovementStage(db, jobId, stageId, improvements, plateauDetected) {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE stages SET status='succeeded', output_json=?, finished_at=? WHERE id=?
  `).run(
    JSON.stringify({ improvements, plateau_detected: plateauDetected }),
    now, stageId
  );
}

async function runImprovementLoop({
  db,
  providerManager,
  jobId,
  providers,
  blueprint,
  candidates,
  evaluation,
  maxIterations = 3,
  callProvider,
  createStage,
  finishStage,
  parseJson,
  ensureActive
}) {
  const allImprovements = [];
  let currentCandidates = [...candidates];
  let currentEvaluation = evaluation;
  let plateauDetected = false;

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    await ensureActive();

    const weaknesses = extractWeaknesses(currentEvaluation, currentCandidates);
    if (!weaknesses.length) {
      plateauDetected = true;
      break;
    }

    const prioritized = prioritizeWeaknesses(weaknesses);
    const stageId = createStage(db, jobId, 'improve', 'improvement-agent', providers[0]);

    try {
      const response = await callProvider(providerManager, providers[0], {
        system: 'You are a targeted improvement agent. Return one JSON object only.',
        user: createImprovementPrompt(blueprint, currentCandidates, currentEvaluation, prioritized, allImprovements),
        temperature: 0.2,
        timeoutMs: 45000
      }, db, jobId, stageId);

      const parsed = parseImprovementResponse(response.text);
      if (!parsed?.improvements?.length) {
        finishStage(db, stageId, 'failed', null, { code: 'INVALID_RESPONSE', message: 'No valid improvement proposed.' });
        break;
      }

      const improvement = parsed.improvements[0];
      const beforeCandidate = currentCandidates.find(c => c.id === improvement.candidate_id);
      if (!beforeCandidate) {
        finishStage(db, stageId, 'failed', null, { code: 'INVALID_RESPONSE', message: 'Candidate not found.' });
        break;
      }

      const afterCandidate = applyImprovement(beforeCandidate, improvement, currentCandidates);
      afterCandidate.created_at = new Date().toISOString();

      db.prepare(`
        INSERT INTO candidates(
          id, job_id, approach_family_id, idea_id, principle, difference_from_known_approaches,
          feasibility, evidence_json, novelty_status, title, approach, method, exploration_lens,
          originating_role, assumptions_json, advantages_json, weaknesses_json,
          risks_json, evidence_refs_json, tests_needed_json, novelty_assessment_json,
          evaluation_summary_json, status, created_at, parent_candidate_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate', ?, ?)
      `).run(
        afterCandidate.id, jobId, afterCandidate.exploration_lens, afterCandidate.id,
        afterCandidate.principle, afterCandidate.difference_from_known_approaches,
        afterCandidate.feasibility, JSON.stringify(afterCandidate.evidence), afterCandidate.novelty_status,
        afterCandidate.title, afterCandidate.approach, afterCandidate.method,
        afterCandidate.exploration_lens, afterCandidate.originating_role,
        JSON.stringify(afterCandidate.assumptions), JSON.stringify(afterCandidate.advantages),
        JSON.stringify(afterCandidate.weaknesses), JSON.stringify(afterCandidate.risks),
        '[]', JSON.stringify(afterCandidate.tests_needed), JSON.stringify(afterCandidate.novelty_assessment),
        '{}', afterCandidate.created_at, beforeCandidate.id
      );

      allImprovements.push({
        ...improvement,
        beforeScore: improvement.before_score,
        afterScore: improvement.after_score,
        parentCandidateId: beforeCandidate.id,
        newCandidateId: afterCandidate.id
      });

      recordImprovement(db, jobId, improvement, beforeCandidate, afterCandidate, currentEvaluation);
      currentCandidates.push(afterCandidate);

      const reEvalStage = createStage(db, jobId, 're-evaluate', 'independent-evaluator', providers[providers.length - 1]);
      try {
        const reEvalProvider = providers[providers.length - 1];
        const reEvalResponse = await callProvider(providerManager, reEvalProvider, {
          system: 'You are an independent evaluator. Score only against the task blueprint. Return one JSON object only.',
          user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify([afterCandidate].map(c => ({
  id: c.id, title: c.title, approach: c.approach, method: c.method,
  principle: c.principle, difference_from_known_approaches: c.difference_from_known_approaches,
  feasibility: c.feasibility, evidence: c.evidence, assumptions: c.assumptions,
  advantages: c.advantages, weaknesses: c.weaknesses, risks: c.risks,
  tests_needed: c.tests_needed, novelty_status: c.novelty_status
})))}
EVALUATION:\n${JSON.stringify(currentEvaluation)}
Return {"rubric":${JSON.stringify(currentEvaluation.rubric)},"scores":[{"candidate_id":"${afterCandidate.id}","scores":{},"weighted_score":0,"rationale":"","uncertainty":"","evidence_status":"unverified"}],"acceptance_threshold":${currentEvaluation.acceptance_threshold}}`,
          temperature: 0,
          timeoutMs: 45000
        }, db, jobId, reEvalStage);

        const reEvalParsed = parseJson(reEvalResponse.text);
        if (reEvalParsed?.scores?.[0]) {
          const newScore = reEvalParsed.scores[0];
          const oldScore = currentEvaluation.scores.find(s => s.candidate_id === beforeCandidate.id);
          const beforeWeighted = oldScore?.weighted_score || 0;
          const afterWeighted = newScore.weighted_score || 0;

          if (afterWeighted > beforeWeighted + 0.1) {
            improvement.after_score = afterWeighted;
            improvement.before_score = beforeWeighted;
            currentEvaluation.scores = currentEvaluation.scores.map(s =>
              s.candidate_id === beforeCandidate.id ? { ...newScore, candidate_id: afterCandidate.id } : s
            );
            db.prepare('UPDATE candidates SET evaluation_summary_json=? WHERE id=? AND job_id=?')
              .run(JSON.stringify(newScore), afterCandidate.id, jobId);
          } else {
            const regressionStage = createStage(db, jobId, 'regression-check', 'improvement-agent', providers[0]);
            db.prepare(`
              UPDATE stages SET status='skipped', output_json=?, finished_at=? WHERE id=?
            `).run(JSON.stringify({ reason: 'No measurable gain, regression risk', before: beforeWeighted, after: afterWeighted }), now, regressionStage);
          }
        }
        finishStage(db, reEvalStage, 'succeeded', { candidateId: afterCandidate.id });
      } catch (error) {
        finishStage(db, reEvalStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      }

      plateauDetected = detectPlateau(allImprovements, currentEvaluation) || parsed.plateau_detected === true;
      finishStage(db, stageId, 'succeeded', { improvement, plateauDetected });

      if (plateauDetected) break;

    } catch (error) {
      finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      break;
    }
  }

  return { improvements: allImprovements, plateauDetected, finalCandidates: currentCandidates };
}

module.exports = {
  extractWeaknesses,
  prioritizeWeaknesses,
  createImprovementPrompt,
  parseImprovementResponse,
  applyImprovement,
  detectPlateau,
  recordImprovement,
  runImprovementLoop
};