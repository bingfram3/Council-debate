const crypto = require('node:crypto');

async function buildSpecWorkflow({
  db,
  providerManager,
  jobId,
  providers,
  task,
  blueprint,
  candidates,
  research,
  experiment,
  challenge,
  evaluation,
  improvement,
  language,
  ensureActive,
  callProvider,
  createStage,
  finishStage,
  parseJson
}) {
  const providerId = providers[0];
  const outlineStage = createStage(db, jobId, 'spec-outline', 'spec-architect', providerId);
  await ensureActive();
  const outlineResponse = await callProvider(providerManager, providerId, {
    system: 'You are an agent build-spec architect. Return one JSON object only.',
    user: `TASK:\n${task}
BLUEPRINT:\n${JSON.stringify(blueprint)}
Return {"title":"","sections":[{"title":"","must":[]}]}
Plan 8-16 build-order sections. Include scope, decisions, exact stack, architecture, every file, interfaces, data, UI states, errors, security, tests, build order, run/deploy, acceptance.`,
    temperature: 0.2,
    timeoutMs: 45000
  }, db, jobId, outlineStage);
  const outline = parseJson(outlineResponse.text) || {
    title: 'Agent build specification',
    sections: [
      { title: 'Scope and done criteria', must: ['All constraints and acceptance criteria'] },
      { title: 'Architecture and exact stack', must: ['Exact versions, paths, and interfaces'] },
      { title: 'Implementation', must: ['Every file in full'] },
      { title: 'Tests and acceptance', must: ['Concrete cases and commands'] }
    ]
  };
  finishStage(db, outlineStage, 'succeeded', outline);

  const contractStage = createStage(db, jobId, 'spec-contract', 'spec-architect', providerId);
  await ensureActive();
  const contractResponse = await callProvider(providerManager, providerId, {
    system: 'You are the specification contract writer. Decide every technical detail. Return plain Markdown.',
    user: `TASK:\n${task}
OUTLINE:\n${JSON.stringify(outline)}
BLUEPRINT:\n${JSON.stringify(blueprint)}
Write a single source-of-truth contract with exact stack versions, every file path, names, schemas, decisions, environment variables, commands, and expected outputs. No optional choices.`,
    temperature: 0.1,
    timeoutMs: 60000
  }, db, jobId, contractStage);
  const contract = contractResponse.text.trim();
  finishStage(db, contractStage, 'succeeded', { contract });

  const sections = (outline.sections || []).slice(0, 16);
  const sectionOutputs = await Promise.all(sections.map(async (section, index) => {
    await ensureActive();
    const stageId = createStage(db, jobId, 'spec-section', `spec-section-${index + 1}`, providerId);
    try {
      const response = await callProvider(providerManager, providerId, {
        system: 'You are an agent build-spec section writer. Write complete executable instructions. Return Markdown only.',
        user: `TASK:\n${task}
CONTRACT:\n${contract}
SECTION ${index + 1}: ${section.title}
MUST CONTAIN:\n${JSON.stringify(section.must)}
Start with "## ${index + 1}. ${section.title}".
Show complete file contents, exact commands, every error case, and acceptance checks. Do not use TODO, TBD, etc., or placeholders.`,
        temperature: 0.2,
        timeoutMs: 60000
      }, db, jobId, stageId);
      finishStage(db, stageId, 'succeeded', { output: response.text.trim() });
      return response.text.trim();
    } catch (error) {
      finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      return `## ${index + 1}. ${section.title}\nGeneration failed: ${error.message}`;
    }
  }));

  const traceStage = createStage(db, jobId, 'spec-traceability', 'spec-auditor', providerId);
  await ensureActive();
  const traceResponse = await callProvider(providerManager, providerId, {
    system: 'You are a specification traceability auditor. Return one JSON object only.',
    user: `CONTRACT:\n${contract}
SECTIONS:\n${JSON.stringify(sectionOutputs)}
CONSTRAINTS:\n${JSON.stringify(blueprint.constraints)}
SUCCESS CRITERIA:\n${JSON.stringify(blueprint.success_criteria)}
Return {"matrix":[{"requirement":"","section":"","status":"covered|partial|missing","evidence":""}],"missing":[],"contradictions":[]}`,
    temperature: 0,
    timeoutMs: 45000
  }, db, jobId, traceStage);
  const trace = parseJson(traceResponse.text) || { matrix: [], missing: ['Traceability output was malformed.'], contradictions: [] };
  finishStage(db, traceStage, 'succeeded', trace);

  const consistencyStage = createStage(db, jobId, 'spec-consistency', 'spec-auditor', providerId);
  await ensureActive();
  const consistencyResponse = await callProvider(providerManager, providerId, {
    system: 'You are a cross-section consistency auditor. Return plain Markdown.',
    user: `CONTRACT:\n${contract}
SECTIONS:\n${JSON.stringify(sectionOutputs)}
TRACEABILITY:\n${JSON.stringify(trace)}
Check exact names, paths, schemas, statuses, routes, dependencies, and commands. List fixes and then provide a final consistency note.`,
    temperature: 0,
    timeoutMs: 45000
  }, db, jobId, consistencyStage);
  const consistency = consistencyResponse.text.trim();
  finishStage(db, consistencyStage, 'succeeded', { consistency });

  return `# ${outline.title || 'Agent build specification'}

## 0. Instructions to the coding agent
- Execute this document literally and in order.
- Do not ask questions: every decision is already made.
- Run every stated check before continuing.

## Contract
${contract}

${sectionOutputs.join('\n\n')}

## Traceability matrix
${trace.matrix.map(item => `- ${item.requirement}: ${item.status} (${item.section}) — ${item.evidence}`).join('\n')}

## Consistency audit
${consistency}

## Research and verification status
- Sources: ${research.sources?.length || 0}
- Experiments: ${experiment?.status || 'not performed'}
- Candidate count: ${candidates.length}
- Evaluation: ${JSON.stringify(evaluation)}
- Improvement: ${JSON.stringify(improvement)}
- Output language: ${language || 'task language'}
`;
}

module.exports = { buildSpecWorkflow };
