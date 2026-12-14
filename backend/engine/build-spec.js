const crypto = require('node:crypto');
const { validate } = require('../security/validation');

function extractFilesFromContent(content) {
  const files = [];
  const patterns = [
    /(?:^|\n)\s*(?:create|write|file)\s+[`"']([^`"']+\.[a-zA-Z0-9]+)[`"']/gi,
    /(?:^|\n)\s*[-*]\s+[`"']?([a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+)[`"']?/gi,
    /(?:^|\n)\s*[`"']([a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+)[`"']/gi,
    /(?:^|\n)(?:\.\/|\/)?([a-zA-Z0-9_\-]+(?:\/[a-zA-Z0-9_\-]+)*\.[a-zA-Z0-9]+)/gi
  ];
  
  for (const pattern of patterns) {
    const matches = content.matchAll(pattern);
    for (const match of matches) {
      const file = match[1].trim();
      if (file && file.length > 2 && file.length < 200 && !files.includes(file)) {
        files.push(file);
      }
    }
  }
  return files;
}

function extractApisFromContent(content) {
  const apis = [];
  const patterns = [
    /(?:GET|POST|PUT|DELETE|PATCH)\s+\/api\/[\w\/\-\{\}]+/gi,
    /(?:^|\n)\s*(?:route|endpoint|api)\s*[:=]\s*[`"']?(\/api\/[\w\/\-\{\}]+)[`"']?/gi,
    /(?:^|\n)\s*app\.(?:get|post|put|delete|patch)\s*\(\s*[`"'](\/api\/[\w\/\-\{\}]+)[`"']/gi
  ];
  
  for (const pattern of patterns) {
    const matches = content.matchAll(pattern);
    for (const match of matches) {
      const api = match[1] || match[0];
      if (api && api.length > 3 && api.length < 200 && !apis.includes(api)) {
        apis.push(api.trim());
      }
    }
  }
  return apis;
}

function extractDatabaseEntitiesFromContent(content) {
  const entities = [];
  const patterns = [
    /(?:CREATE TABLE|INSERT INTO|UPDATE|DELETE FROM)\s+(\w+)/gi,
    /(?:table|entity|model)\s*[:=]\s*[`"']?(\w+)[`"']?/gi,
    /(?:^|\n)\s*[-*]\s*(?:table|entity|model)\s*[`"']?(\w+)[`"']?/gi
  ];
  
  for (const pattern of patterns) {
    const matches = content.matchAll(pattern);
    for (const match of matches) {
      const entity = match[1].trim();
      if (entity && entity.length > 1 && entity.length < 100 && !entities.includes(entity)) {
        entities.push(entity);
      }
    }
  }
  return entities;
}

function parseSectionOutput(content, sectionNumber, sectionTitle) {
  const files = extractFilesFromContent(content);
  const apis = extractApisFromContent(content);
  const databaseEntities = extractDatabaseEntitiesFromContent(content);
  
  return {
    number: sectionNumber,
    title: sectionTitle,
    content: content,
    files,
    apis,
    database_entities: databaseEntities
  };
}

function buildTraceabilityMatrix(contract, sections, constraints, successCriteria) {
  const allRequirements = [
    ...(constraints || []).map((c, i) => ({ id: `C${i + 1}`, text: c, type: 'constraint' })),
    ...(successCriteria || []).map((c, i) => ({ id: `S${i + 1}`, text: c, type: 'success_criteria' }))
  ];
  
  const matrix = [];
  const missing = [];
  const contradictions = [];
  
  for (const req of allRequirements) {
    let bestMatch = { status: 'missing', section: '', evidence: '', mapped_files: [], mapped_apis: [], mapped_database: [] };
    
    for (const section of sections) {
      const sectionText = section.content.toLowerCase();
      const reqWords = req.text.toLowerCase().split(/\s+/).filter(w => w.length > 3);
      const matches = reqWords.filter(word => sectionText.includes(word)).length;
      const relevance = reqWords.length > 0 ? matches / reqWords.length : 0;
      
      if (relevance > 0.3) {
        if (relevance > 0.7) {
          bestMatch = { status: 'covered', section: section.title, evidence: `High relevance (${(relevance * 100).toFixed(0)}%)`, mapped_files: section.files, mapped_apis: section.apis, mapped_database: section.database_entities };
        } else if (bestMatch.status === 'missing' || bestMatch.status === 'partial') {
          bestMatch = { status: 'partial', section: section.title, evidence: `Partial relevance (${(relevance * 100).toFixed(0)}%)`, mapped_files: section.files, mapped_apis: section.apis, mapped_database: section.database_entities };
        }
      }
    }
    
    matrix.push({
      requirement: `${req.id}: ${req.text}`,
      section: bestMatch.section,
      status: bestMatch.status,
      evidence: bestMatch.evidence,
      mapped_files: bestMatch.mapped_files,
      mapped_apis: bestMatch.mapped_apis,
      mapped_database: bestMatch.mapped_database
    });
    
    if (bestMatch.status === 'missing') {
      missing.push(`${req.id}: ${req.text}`);
    }
  }
  
  return { matrix, missing, contradictions };
}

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
      const content = response.text.trim();
      const parsedSection = parseSectionOutput(content, index + 1, section.title);
      finishStage(db, stageId, 'succeeded', { output: content, parsed: parsedSection });
      return parsedSection;
    } catch (error) {
      const errorContent = `## ${index + 1}. ${section.title}\nGeneration failed: ${error.message}`;
      finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      return parseSectionOutput(errorContent, index + 1, section.title);
    }
  }));

  const traceStage = createStage(db, jobId, 'spec-traceability', 'spec-auditor', providerId);
  await ensureActive();
  const traceResponse = await callProvider(providerManager, providerId, {
    system: 'You are a specification traceability auditor. Return one JSON object only.',
    user: `CONTRACT:\n${contract}
SECTIONS:\n${JSON.stringify(sectionOutputs.map(s => ({ title: s.title, files: s.files, apis: s.apis, database: s.database_entities })))}
CONSTRAINTS:\n${JSON.stringify(blueprint.constraints)}
SUCCESS CRITERIA:\n${JSON.stringify(blueprint.success_criteria)}
Return {"matrix":[{"requirement":"","section":"","status":"covered|partial|missing","evidence":"","mapped_files":[],"mapped_apis":[],"mapped_database":[]}],"missing":[],"contradictions":[]}`,
    temperature: 0,
    timeoutMs: 45000
  }, db, jobId, traceStage);
  const trace = parseJson(traceResponse.text) || buildTraceabilityMatrix(contract, sectionOutputs, blueprint.constraints, blueprint.success_criteria);
  finishStage(db, traceStage, 'succeeded', trace);

  const consistencyStage = createStage(db, jobId, 'spec-consistency', 'spec-auditor', providerId);
  await ensureActive();
  const consistencyResponse = await callProvider(providerManager, providerId, {
    system: 'You are a cross-section consistency auditor. Return plain Markdown.',
    user: `CONTRACT:\n${contract}
SECTIONS:\n${JSON.stringify(sectionOutputs.map(s => ({ title: s.title, content: s.content })))}
TRACEABILITY:\n${JSON.stringify(trace)}
Check exact names, paths, schemas, statuses, routes, dependencies, and commands. List fixes and then provide a final consistency note.`,
    temperature: 0,
    timeoutMs: 45000
  }, db, jobId, consistencyStage);
  const consistency = consistencyResponse.text.trim();
  finishStage(db, consistencyStage, 'succeeded', { consistency });

  const finalSpec = {
    title: outline.title || 'Agent build specification',
    sections: sectionOutputs,
    contract,
    traceability: trace,
    consistency,
    verification_status: {
      sources_count: research.sources?.length || 0,
      experiments_count: experiment?.experiments?.length || 0,
      candidates_count: candidates.length,
      evaluation,
      improvement,
      output_language: language || 'task language'
    }
  };

  const validation = validate('buildSpec', finalSpec);
  if (!validation.valid) {
    console.warn('Build spec validation warnings:', validation.errors);
  }

  return `# ${finalSpec.title}

## 0. Instructions to the coding agent
- Execute this document literally and in order.
- Do not ask questions: every decision is already made.
- Run every stated check before continuing.

## Contract
${contract}

${sectionOutputs.map(s => s.content).join('\n\n')}

## Traceability matrix
${trace.matrix.map(item => `- ${item.requirement}: ${item.status} (${item.section}) — ${item.evidence}`).join('\n')}

## Consistency audit
${consistency}

## Research and verification status
- Sources: ${research.sources?.length || 0}
- Experiments: ${experiment?.experiments?.length || 0}
- Candidate count: ${candidates.length}
- Evaluation: ${JSON.stringify(evaluation)}
- Improvement: ${JSON.stringify(improvement)}
- Output language: ${language || 'task language'}
`;
}

module.exports = { buildSpecWorkflow };