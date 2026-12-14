const crypto = require('node:crypto');
const { calculate } = require('../tools/calculator');
const { runTool, TOOL_REGISTRY } = require('../tools/tool-registry');

const EXPERIMENT_TYPES = [
  'arithmetic',
  'statistical',
  'code-execution',
  'simulation',
  'cross-source-verification',
  'edge-case-testing'
];

function generateExperimentPrompt(blueprint, candidates, evaluation, challenge, research, factCheck, existingExperiments = []) {
  const existingSummary = existingExperiments.length
    ? `EXISTING EXPERIMENTS:\n${existingExperiments.map((exp, i) =>
        `${i + 1}. ${exp.hypothesis}: ${exp.method} → ${exp.status} (expected: ${exp.expected_result}, actual: ${exp.actual_result})`
      ).join('\n')}`
    : 'No prior experiments.';

  return `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates.map(c => ({
  id: c.id, title: c.title, approach: c.approach, method: c.method,
  principle: c.principle, difference_from_known_approaches: c.difference_from_known_approaches,
  feasibility: c.feasibility, assumptions: c.assumptions, advantages: c.advantages,
  weaknesses: c.weaknesses, risks: c.risks, tests_needed: c.tests_needed,
  evidence: c.evidence, novelty_status: c.novelty_status
})))}
EVALUATION:\n${JSON.stringify(evaluation)}
CHALLENGE:\n${JSON.stringify(challenge)}
RESEARCH:\n${JSON.stringify(research)}
FACT_CHECK:\n${JSON.stringify(factCheck)}
${existingSummary}

Return ONE JSON object only:
{"experiments":[{"type":"arithmetic|statistical|code-execution|simulation|cross-source-verification|edge-case-testing","candidate_id":"","hypothesis":"","method":"","inputs":{},"expected_result":"","pass_criteria":"","tool":"calculator|sandboxed-node","priority":1}],"rationale":""}
Propose up to 3 experiments that test critical claims. Focus on testable, falsifiable hypotheses.
Use "arithmetic" for numeric calculations, "code-execution" for sandboxed code, "cross-source-verification" for independent source checks.
Set priority 1-3 (1=highest). Only propose experiments that can run with available tools.
Do not propose experiments requiring unavailable tools or external access.`;
}

function parseExperimentResponse(text) {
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

async function runExperiment({ db, jobId, stageId, experiment, callProvider, providerManager, providerId, ensureActive }) {
  const experimentId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const { type, candidate_id, hypothesis, method, inputs, expected_result, pass_criteria, tool, priority } = experiment;

  db.prepare(`
    INSERT INTO experiments(id, job_id, candidate_id, hypothesis, method, inputs_json, expected_result, actual_result, status, logs_ref, created_at, finished_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'running', NULL, ?, NULL)
  `).run(experimentId, jobId, candidate_id || null, hypothesis, method, JSON.stringify(inputs || {}), expected_result || '', startedAt);

  let result;
  try {
    await ensureActive();

    if (tool === 'calculator' && type === 'arithmetic') {
      const expr = inputs.expression || inputs.expr || '';
      if (!expr) throw new Error('No expression provided for arithmetic experiment.');
      const actual = calculate(expr);
      const passed = checkPassCriteria(actual, expected_result, pass_criteria);
      result = {
        hypothesis,
        method,
        inputs: { expression: expr },
        expected_result,
        actual_result: String(actual),
        status: passed ? 'passed' : 'failed',
        pass_criteria,
        priority
      };
    } else if (tool === 'sandboxed-node' && type === 'code-execution') {
      const code = inputs.code || '';
      if (!code) throw new Error('No code provided for sandboxed execution.');
      const toolResult = await runTool('sandboxed-node', { code, timeoutMs: inputs.timeoutMs || 5000 });
      const passed = checkPassCriteria(toolResult.stdout, expected_result, pass_criteria);
      result = {
        hypothesis,
        method,
        inputs: { code },
        expected_result,
        actual_result: toolResult.stdout || toolResult.stderr || 'No output',
        status: passed ? 'passed' : 'failed',
        pass_criteria,
        priority,
        logs: { stdout: toolResult.stdout, stderr: toolResult.stderr, exitCode: toolResult.exitCode }
      };
    } else if (type === 'cross-source-verification') {
      const claim = inputs.claim || '';
      const sources = inputs.sources || [];
      if (!claim) throw new Error('No claim provided for cross-source verification.');
      // This would require additional research - mark as planned
      result = {
        hypothesis,
        method,
        inputs: { claim, sourceCount: sources.length },
        expected_result,
        actual_result: 'Requires additional research step',
        status: 'planned',
        pass_criteria,
        priority
      };
    } else if (type === 'statistical') {
      const data = inputs.data || [];
      const test = inputs.test || 'mean';
      if (!data.length) throw new Error('No data provided for statistical test.');
      let actual;
      if (test === 'mean') actual = data.reduce((a, b) => a + b, 0) / data.length;
      else if (test === 'sum') actual = data.reduce((a, b) => a + b, 0);
      else if (test === 'min') actual = Math.min(...data);
      else if (test === 'max') actual = Math.max(...data);
      else throw new Error(`Unknown statistical test: ${test}`);
      const passed = checkPassCriteria(actual, expected_result, pass_criteria);
      result = {
        hypothesis,
        method,
        inputs: { data, test },
        expected_result,
        actual_result: String(actual),
        status: passed ? 'passed' : 'failed',
        pass_criteria,
        priority
      };
    } else if (type === 'edge-case-testing') {
      const cases = inputs.test_cases || [];
      if (!cases.length) throw new Error('No test cases provided for edge-case testing.');
      const results = [];
      for (const testCase of cases) {
        try {
          if (testCase.expression) {
            const actual = calculate(testCase.expression);
            results.push({ input: testCase.expression, expected: testCase.expected, actual: String(actual), passed: checkPassCriteria(actual, testCase.expected, testCase.pass_criteria) });
          }
        } catch (e) {
          results.push({ input: testCase.expression, error: e.message, passed: false });
        }
      }
      const allPassed = results.every(r => r.passed);
      result = {
        hypothesis,
        method,
        inputs: { test_cases: cases },
        expected_result: 'All cases pass',
        actual_result: JSON.stringify(results),
        status: allPassed ? 'passed' : 'failed',
        pass_criteria: 'All test cases must pass',
        priority
      };
    } else {
      throw new Error(`Unknown experiment type: ${type}`);
    }

    const finishedAt = new Date().toISOString();
    db.prepare(`
      UPDATE experiments SET actual_result=?, status=?, finished_at=?, logs_ref=? WHERE id=? AND job_id=?
    `).run(
      result.actual_result, result.status, finishedAt,
      result.logs ? JSON.stringify(result.logs) : null,
      experimentId, jobId
    );

    return { experimentId, ...result };

  } catch (error) {
    const finishedAt = new Date().toISOString();
    db.prepare(`
      UPDATE experiments SET actual_result=?, status=?, finished_at=? WHERE id=? AND job_id=?
    `).run(error.message.slice(0, 500), 'error', finishedAt, experimentId, jobId);
    return { experimentId, hypothesis, method, status: 'error', error: error.message, priority };
  }
}

function checkPassCriteria(actual, expected, criteria) {
  if (!criteria) {
    if (typeof expected === 'number' && typeof actual === 'number') {
      return Math.abs(actual - expected) < 0.001;
    }
    return String(actual).trim() === String(expected).trim();
  }
  if (criteria === 'equal') return String(actual).trim() === String(expected).trim();
  if (criteria === 'numeric-equal') return Math.abs(Number(actual) - Number(expected)) < 0.001;
  if (criteria === 'contains') return String(actual).includes(String(expected));
  if (criteria.startsWith('>')) return Number(actual) > Number(criteria.slice(1));
  if (criteria.startsWith('<')) return Number(actual) < Number(criteria.slice(1));
  if (criteria.startsWith('>=')) return Number(actual) >= Number(criteria.slice(2));
  if (criteria.startsWith('<=')) return Number(actual) <= Number(criteria.slice(2));
  return String(actual).trim() === String(expected).trim();
}

async function runExperimentLoop({
  db,
  providerManager,
  jobId,
  providers,
  blueprint,
  candidates,
  evaluation,
  challenge,
  research,
  factCheck,
  callProvider,
  createStage,
  finishStage,
  parseJson,
  ensureActive,
  maxExperiments = 5
}) {
  const allExperiments = [];
  const experimentProvider = providers[0];

  for (let round = 1; round <= 2; round += 1) {
    await ensureActive();

    const existingSummary = allExperiments.map(exp => ({
      hypothesis: exp.hypothesis,
      method: exp.method,
      status: exp.status,
      expected_result: exp.expected_result,
      actual_result: exp.actual_result
    }));

    const stageId = createStage(db, jobId, 'experiment-plan', 'experimenter', experimentProvider);

    try {
      const response = await callProvider(providerManager, experimentProvider, {
        system: 'You are an experiment planner. Propose testable experiments. Return one JSON object only.',
        user: generateExperimentPrompt(blueprint, candidates, evaluation, challenge, research, factCheck, existingSummary),
        temperature: 0.2,
        timeoutMs: 45000
      }, db, jobId, stageId);

      const parsed = parseExperimentResponse(response.text);
      if (!parsed?.experiments?.length) {
        finishStage(db, stageId, 'skipped', { reason: 'No experiments proposed.' });
        break;
      }

      const proposedExperiments = parsed.experiments
        .filter(exp => EXPERIMENT_TYPES.includes(exp.type))
        .slice(0, maxExperiments - allExperiments.length);

      if (!proposedExperiments.length) {
        finishStage(db, stageId, 'skipped', { reason: 'No valid experiment types proposed.' });
        break;
      }

      finishStage(db, stageId, 'succeeded', { proposed: proposedExperiments.length });

      for (const exp of proposedExperiments) {
        await ensureActive();
        const execStage = createStage(db, jobId, 'experiment', 'experimenter', experimentProvider);
        const result = await runExperiment({
          db, jobId, stageId: execStage, experiment: exp,
          callProvider, providerManager, providerId: experimentProvider, ensureActive
        });
        allExperiments.push(result);
      }

    } catch (error) {
      finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      break;
    }

    if (allExperiments.length >= maxExperiments) break;
  }

  return allExperiments;
}

module.exports = {
  generateExperimentPrompt,
  parseExperimentResponse,
  runExperiment,
  runExperimentLoop,
  checkPassCriteria,
  EXPERIMENT_TYPES
};