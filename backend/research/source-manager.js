const crypto = require('node:crypto');

function extractUrls(text) {
  const matches = String(text || '').match(/https?:\/\/[^\s"'<>()[\]{}]+/gi) || [];
  return [...new Set(matches.map(url => url.replace(/[.,;:]$/, '')))];
}

function saveResearch(db, jobId, research) {
  const sources = Array.isArray(research?.sources) ? research.sources : [];
  const claims = Array.isArray(research?.claims) ? research.claims : [];
  const sourceIds = [];

  for (const source of sources) {
    const url = typeof source?.url === 'string' ? source.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) continue;
    const id = crypto.randomUUID();
    sourceIds.push(id);
    db.prepare(`
      INSERT INTO sources(id, job_id, url, title, publisher, published_at, retrieved_at, excerpt, source_type, quality_notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, jobId, url, source.title || null, source.publisher || null,
      source.published_at || null, new Date().toISOString(), source.excerpt || null,
      source.source_type || 'retrieved', source.quality_notes || 'Provider search result; verify independently.'
    );
  }

  for (const claim of claims) {
    const text = typeof claim?.claim === 'string' ? claim.claim.trim() : '';
    if (!text) continue;
    db.prepare(`
      INSERT INTO claims(id, job_id, candidate_id, claim_text, verification_status, confidence_rationale, evidence_refs_json)
      VALUES (?, ?, NULL, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(), jobId, text,
      claim.status === 'supported' ? 'supported' : 'unverified',
      claim.rationale || 'Evidence status requires independent verification.',
      JSON.stringify(sourceIds)
    );
  }

  return { sourceCount: sourceIds.length, claimCount: claims.length };
}

module.exports = { extractUrls, saveResearch };
