const http = require('node:http');

function startMockProvider() {
  let delayMs = 0;
  const server = http.createServer((request, response) => {
    if (request.url === '/control') {
      const url = new URL(request.url, 'http://127.0.0.1');
      delayMs = Number(url.searchParams.get('delay') || 0);
      response.writeHead(204);
      response.end();
      return;
    }

    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      setTimeout(() => {
        let payload;
        try {
          payload = JSON.parse(body);
        } catch {
          payload = {};
        }
        const isGemini = Boolean(payload.systemInstruction);
        const user = isGemini
          ? payload.contents?.[0]?.parts?.[0]?.text || ''
          : payload.messages?.[1]?.content || '';
        const system = isGemini
          ? payload.systemInstruction?.parts?.[0]?.text || ''
          : payload.messages?.[0]?.content || '';
        let content;
        if (system.includes('task analyzer')) {
          content = JSON.stringify({
            objective: 'Create a reliable local planner',
            task_type: 'software',
            constraints: ['Use local-first architecture'],
            success_criteria: ['A test passes'],
            assumptions: [],
            unknowns: [],
            required_capabilities: ['planning'],
            required_evidence: ['current API behavior'],
            required_tools: ['calculator'],
            clarifying_questions: [],
            difficulty: 'medium',
            risk_level: 'medium',
            output_format: 'answer',
            language: 'English',
            subtasks: [{
              description: 'Define the local planner contract.',
              dependencies: [],
              assigned_roles: ['strategist'],
              acceptance_criteria: ['Contract is explicit']
            }]
          });
        } else if (system.includes('solution explorer')) {
          content = JSON.stringify({
            title: `Candidate ${user.includes('Practical') ? 'A' : 'B'}`,
            approach: 'Use a bounded, evidence-aware workflow.',
            method: 'Frame the task, explore alternatives, challenge, evaluate, and synthesize.',
            principle: 'Bounded evidence-aware decision making',
            difference_from_known_approaches: 'Combines independent candidate generation with explicit evidence status.',
            feasibility: 'Feasible with configured providers and local persistence.',
            evidence: ['Mock evidence: bounded workflows are traceable.'],
            novelty_status: 'hypothesis',
            assumptions: ['The task is well-defined'],
            advantages: ['Traceable'],
            weaknesses: ['Requires provider access'],
            risks: ['External service outage'],
            tests_needed: ['Run a smoke test'],
            novelty: 'Not independently researched.'
          });
        } else if (system.includes('research planner')) {
          content = JSON.stringify({
            questions: [{
              id: 'Q1',
              question: 'What evidence supports a bounded local-first workflow?',
              importance: 'high',
              required: true
            }],
            queries: [{
              id: 'RQ1',
              question_id: 'Q1',
              query: 'bounded local-first workflow evidence',
              expected_source_type: 'primary-or-authoritative',
              independent: true
            }],
            gaps: []
          });
        } else if (system.includes('provider-native search researcher')) {
          content = JSON.stringify({
            sources: [{
              url: 'https://example.com/research',
              title: 'Mock research source',
              publisher: 'Mock',
              published_at: '2026-01-01',
              excerpt: 'A bounded workflow is suitable.',
              source_type: 'retrieved',
              quality_notes: 'Mock source for verification.',
              relevance_score: 0.9,
              independence_group: 'example.com'
            }],
            summary: 'A bounded workflow is supported by the mock source.',
            gaps: []
          });
        } else if (system.includes('rigorous fact-checker')) {
          content = JSON.stringify({
            claims: [{
              claim: 'A bounded workflow can be verified.',
              status: 'supported',
              source_urls: ['https://example.com/research'],
              rationale: 'The retrieved source excerpt supports the claim.'
            }],
            contradictions: [],
            unresolved: []
          });
        } else if (system.includes('research analyst')) {
          content = JSON.stringify({
            sources: [{
              url: 'https://example.com/research',
              title: 'Mock research source',
              publisher: 'Mock',
              published_at: '2026-01-01',
              excerpt: 'A bounded workflow is suitable.',
              source_type: 'retrieved',
              quality_notes: 'Mock source for verification.'
            }],
            claims: [{
              claim: 'A bounded workflow can be verified.',
              status: 'supported',
              rationale: 'Mock source supports this claim.'
            }],
            gaps: []
          });
        } else if (system.includes('bounded experiment planner')) {
          content = JSON.stringify({
            hypothesis: 'Two plus two equals four.',
            expression: '2+2',
            expected_result: '4'
          });
        } else if (system.includes('skeptical challenger')) {
          content = JSON.stringify({
            flaws: [],
            contradictions: [],
            missing_evidence: [],
            minority_report: []
          });
        } else if (system.includes('independent evaluator')) {
          content = JSON.stringify({
            scores: [],
            winner_id: null,
            minority_notes: []
          });
        } else if (system.includes('targeted improvement agent')) {
          content = JSON.stringify({
            changes: [{
              candidate_id: '',
              change: 'Make verification evidence explicit.',
              criterion_improved: 'traceability',
              before: 'implicit',
              after: 'explicit'
            }],
            regression_risk: []
          });
        } else if (system.includes('final quality gate')) {
          content = JSON.stringify({
            status: 'passed',
            constraints_checked: ['Use local-first architecture'],
            success_criteria_checked: ['A test passes'],
            missing: [],
            uncertainty: []
          });
        } else if (system.includes('agent build-spec architect')) {
          content = JSON.stringify({
            title: 'Spécification de construction',
            sections: [
              { title: 'Portée', must: ['All constraints'] },
              { title: 'Architecture', must: ['Exact stack'] },
              { title: 'Implémentation', must: ['Every file'] },
              { title: 'Tests', must: ['Concrete cases'] }
            ]
          });
        } else if (system.includes('specification contract writer')) {
          content = '## Contract\n- Stack: Node.js 24\n- File: backend/server.js';
        } else if (system.includes('build-spec section writer')) {
          content = '## Section\nComplete section output.';
        } else if (system.includes('specification traceability auditor')) {
          content = JSON.stringify({
            matrix: [{ requirement: 'Use local-first architecture', section: 'Architecture', status: 'covered', evidence: 'Contract' }],
            missing: [],
            contradictions: []
          });
        } else if (system.includes('cross-section consistency auditor')) {
          content = 'No cross-section contradictions found.';
        } else if (system.includes('agent build specification')) {
          content = user.includes('Output language: French')
            ? '# Spécification de construction\n\n## Portée\nUne application locale fiable.'
            : '# Agent Build Specification\n\n## Scope\nA reliable local application.';
        } else if (system.includes('Council synthesizer')) {
          content = '## Verdict\nA bounded local-first workflow is the strongest supported path.\n\n## Do this\n1. Configure providers.\n2. Run the Council.\n\n## Verification status\nThis response was produced by a mock provider.';
        } else {
          content = 'OK';
        }

        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(isGemini ? {
          candidates: [{
            content: { parts: [{ text: content }] },
            finishReason: 'STOP'
          }],
          usageMetadata: {
            promptTokenCount: 20,
            candidatesTokenCount: 10
          }
        } : {
          choices: [{
            message: { content },
            finish_reason: 'stop'
          }],
          usage: {
            prompt_tokens: 20,
            completion_tokens: 10
          }
        }));
      }, delayMs);
    });
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
        controlUrl: `http://127.0.0.1:${server.address().port}/control`,
        setDelay: ms => { delayMs = ms; }
      });
    });
  });
}

module.exports = { startMockProvider };
