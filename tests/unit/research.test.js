const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../../backend/storage/database');
const {
  normalizeResearchPlan,
  searchProviders,
  buildQueryAssignments
} = require('../../backend/research/research-planner');
const {
  normalizeSearchResponse,
  analyzeSourceEvidence
} = require('../../backend/research/search-adapters');
const { saveResearch } = require('../../backend/research/source-manager');

test('research plan generates independent query assignments', () => {
  const plan = normalizeResearchPlan({
    questions: [{ id: 'Q1', question: 'Which API is current?', importance: 'high', required: true }],
    queries: [
      { id: 'RQ1', question_id: 'Q1', query: 'current API docs', expected_source_type: 'primary', independent: true },
      { id: 'RQ2', question_id: 'Q1', query: 'API release notes', expected_source_type: 'primary', independent: true }
    ],
    gaps: []
  });
  const profiles = [
    { id: 'p1', capabilities: { search: true } },
    { id: 'p2', capabilities: { search: true } },
    { id: 'p3', capabilities: { search: false } }
  ];
  assert.equal(searchProviders(profiles).length, 2);
  const assignments = buildQueryAssignments(plan, profiles);
  assert.equal(assignments.length, 2);
  assert.deepEqual(assignments[0].providerIds, ['p1', 'p2']);
});

test('provider-memory responses are distinguished from retrieved sources', () => {
  const memory = normalizeSearchResponse({
    text: 'This is provider memory, not a retrieved source.',
    raw: {}
  });
  assert.equal(memory.providerMemoryOnly, true);
  assert.equal(memory.sources.length, 0);

  const retrieved = normalizeSearchResponse({
    text: JSON.stringify({
      sources: [{
        url: 'https://example.com/source',
        title: 'Current source',
        excerpt: 'A bounded workflow is suitable.'
      }]
    }),
    raw: {}
  });
  assert.equal(retrieved.providerMemoryOnly, false);
  assert.equal(retrieved.sources.length, 1);
});

test('source relevance and independence analysis are explicit', () => {
  const analysis = analyzeSourceEvidence([
    {
      url: 'https://example.com/a',
      title: 'API documentation',
      excerpt: 'Current API behavior',
      publisher: 'Example'
    },
    {
      url: 'https://mirror.example.net/b',
      title: 'API documentation mirror',
      excerpt: 'Current API behavior',
      publisher: 'Mirror'
    }
  ], 'current API behavior');
  assert.equal(analysis.sources.length, 2);
  assert.ok(analysis.sources[0].relevance_score > 0);
  assert.equal(analysis.independentSourceCount, 2);
  assert.match(analysis.limitation, /publisher\/domain/i);
});

test('research source persistence deduplicates and maps claims', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-research-'));
  const db = openDatabase(dir);
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sessions(id, title, created_at, updated_at, status, settings_json)
      VALUES (?, ?, ?, ?, 'queued', '{}')
    `).run('session-1', 'Research test', now, now);
    db.prepare(`
      INSERT INTO jobs(id, session_id, status, created_at, budget_limit, usage_summary_json)
      VALUES (?, ?, 'queued', ?, '{}', '{}')
    `).run('job-1', 'session-1', now);
    const research = {
      sources: [{
        url: 'https://example.com/source',
        title: 'Source',
        excerpt: 'Evidence',
        relevance_score: 0.8
      }],
      claims: [{
        claim: 'Evidence supports the claim.',
        status: 'supported',
        rationale: 'The source excerpt supports it.'
      }]
    };
    const first = saveResearch(db, 'job-1', research, {
      providerId: 'p1',
      queryId: 'Q1',
      retrievedVia: 'provider-native-search'
    });
    const second = saveResearch(db, 'job-1', research, {
      providerId: 'p2',
      queryId: 'Q2',
      retrievedVia: 'provider-native-search'
    });
    assert.equal(first.sourceCount, 1);
    assert.equal(second.sourceCount, 1);
    assert.equal(db.prepare('SELECT count(*) AS count FROM sources WHERE job_id=?').get('job-1').count, 1);
    assert.equal(db.prepare('SELECT count(*) AS count FROM claims WHERE job_id=?').get('job-1').count, 2);
    const claim = db.prepare('SELECT evidence_refs_json FROM claims WHERE job_id=? LIMIT 1').get('job-1');
    assert.equal(JSON.parse(claim.evidence_refs_json).length, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
