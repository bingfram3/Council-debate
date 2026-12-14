const crypto = require('node:crypto');

function normalizeStatus(status) {
  const allowed = new Set(['supported', 'contradicted', 'partially_supported', 'unverified']);
  return allowed.has(status) ? status : 'unverified';
}

function saveFactCheck(db, jobId, factCheck, sourceRows) {
  const sourceIds = new Map(sourceRows.map(row => [row.url, row.id]));
  const claims = Array.isArray(factCheck?.claims) ? factCheck.claims : [];
  for (const claim of claims) {
    const text = typeof claim?.claim === 'string' ? claim.claim.trim() : '';
    if (!text) continue;
    const evidenceRefs = (claim.source_urls || [])
      .map(url => sourceIds.get(url))
      .filter(Boolean);
    db.prepare(`
      INSERT INTO claims(
        id, job_id, candidate_id, claim_text, verification_status,
        confidence_rationale, evidence_refs_json
      ) VALUES (?, ?, NULL, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(), jobId, text,
      normalizeStatus(claim.status),
      claim.rationale || 'No independent verification rationale was provided.',
      JSON.stringify(evidenceRefs)
    );
  }
  return claims.length;
}

module.exports = { saveFactCheck, normalizeStatus };
