const crypto = require('node:crypto');

function normalizeStatus(status) {
  const allowed = new Set(['supported', 'contradicted', 'partially_supported', 'unverified']);
  return allowed.has(status) ? status : 'unverified';
}

function normalizeFactCheck(value) {
  if (!value || typeof value !== 'object') return null;
  const claims = Array.isArray(value.claims) ? value.claims : [];
  const contradictions = Array.isArray(value.contradictions) ? value.contradictions : [];
  const unresolved = Array.isArray(value.unresolved) ? value.unresolved : [];
  if (!claims.length && !contradictions.length && !unresolved.length) return null;
  return {
    claims: claims.map(claim => ({
      claim: String(claim.claim || '').trim(),
      status: normalizeStatus(claim.status),
      source_urls: Array.isArray(claim.source_urls) ? claim.source_urls.map(String) : [],
      rationale: String(claim.rationale || '').trim(),
      date_context: String(claim.date_context || '').trim(),
      version_context: String(claim.version_context || '').trim(),
      source_independence:
        ['independent', 'correlated', 'unknown'].includes(claim.source_independence)
          ? claim.source_independence
          : 'unknown',
      confidence_score:
        Number.isFinite(Number(claim.confidence_score))
          ? Math.max(0, Math.min(1, Number(claim.confidence_score)))
          : 0.5
    })).filter(claim => claim.claim),
    contradictions: contradictions.map(contradiction => ({
      claim: String(contradiction.claim || '').trim(),
      conflicting_claim: String(contradiction.conflicting_claim || '').trim(),
      source_urls: Array.isArray(contradiction.source_urls)
        ? contradiction.source_urls.map(String)
        : [],
      explanation: String(contradiction.explanation || '').trim(),
      status: ['open', 'investigating', 'resolved'].includes(contradiction.status)
        ? contradiction.status
        : 'open'
    })).filter(contradiction =>
      contradiction.claim &&
      contradiction.conflicting_claim &&
      contradiction.explanation
    ),
    unresolved: unresolved.map(item => ({
      claim: String(item.claim || '').trim(),
      question: String(item.question || '').trim(),
      reason: String(item.reason || '').trim(),
      additional_query: String(item.additional_query || '').trim()
    })).filter(item =>
      item.claim &&
      item.question &&
      item.reason &&
      item.additional_query
    )
  };
}

function sourceIndependence(sourceRows, sourceUrls) {
  const sourceIds = new Set(sourceUrls);
  const groups = new Set(
    sourceRows
      .filter(row => sourceIds.has(row.url))
      .map(row => row.independence_group)
      .filter(Boolean)
  );
  if (!groups.size) return 'unknown';
  if (groups.size > 1) return 'independent';
  return 'correlated';
}

function insertClaim(db, jobId, text, status, rationale, evidenceRefs, metadata = {}) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO claims(
      id, job_id, candidate_id, claim_text, verification_status,
      confidence_rationale, evidence_refs_json, date_context, version_context,
      source_independence, confidence_score
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, jobId, text, normalizeStatus(status),
    rationale || 'No independent verification rationale was provided.',
    JSON.stringify(evidenceRefs || []),
    metadata.date_context || null,
    metadata.version_context || null,
    metadata.source_independence || 'unknown',
    metadata.confidence_score ?? 0.5
  );
  return id;
}

function saveFactCheck(db, jobId, factCheck, sourceRows, stageId) {
  const sourceIds = new Map(sourceRows.map(row => [row.url, row.id]));
  const claimIds = new Map();
  const claims = Array.isArray(factCheck?.claims) ? factCheck.claims : [];
  for (const claim of claims) {
    const text = typeof claim?.claim === 'string' ? claim.claim.trim() : '';
    if (!text) continue;
    const evidenceRefs = (claim.source_urls || [])
      .map(url => sourceIds.get(url))
      .filter(Boolean);
    const independence = sourceIndependence(sourceRows, claim.source_urls || []);
    const claimId = insertClaim(
      db,
      jobId,
      text,
      claim.status,
      claim.rationale,
      evidenceRefs,
      {
        date_context: claim.date_context,
        version_context: claim.version_context,
        source_independence:
          claim.source_independence === 'unknown'
            ? independence
            : claim.source_independence,
        confidence_score: claim.confidence_score
      }
    );
    claimIds.set(text, claimId);
  }

  const contradictionRows = Array.isArray(factCheck?.contradictions)
    ? factCheck.contradictions
    : [];
  for (const contradiction of contradictionRows) {
    const claimId = claimIds.get(contradiction.claim) ||
      insertClaim(db, jobId, contradiction.claim, 'contradicted', contradiction.explanation, []);
    const conflictingClaimId = claimIds.get(contradiction.conflicting_claim) ||
      insertClaim(
        db,
        jobId,
        contradiction.conflicting_claim,
        'contradicted',
        contradiction.explanation,
        []
      );
    const sourceRefs = (contradiction.source_urls || [])
      .map(url => sourceIds.get(url))
      .filter(Boolean);
    db.prepare(`
      INSERT INTO claim_contradictions(
        id, job_id, claim_id, conflicting_claim_id, source_ids_json,
        explanation, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(), jobId, claimId, conflictingClaimId,
      JSON.stringify(sourceRefs), contradiction.explanation,
      contradiction.status || 'open', new Date().toISOString()
    );
  }

  const unresolvedRows = Array.isArray(factCheck?.unresolved)
    ? factCheck.unresolved
    : [];
  for (const unresolved of unresolvedRows) {
    const claimId = claimIds.get(unresolved.claim) ||
      insertClaim(db, jobId, unresolved.claim, 'unverified', unresolved.reason, []);
    db.prepare(`
      INSERT INTO unresolved_claims(
        id, job_id, claim_id, question, reason, status,
        additional_query_json, created_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, 'open', ?, ?, NULL)
    `).run(
      crypto.randomUUID(), jobId, claimId, unresolved.question,
      unresolved.reason,
      JSON.stringify({ query: unresolved.additional_query }),
      new Date().toISOString()
    );
  }

  const dateChecks = claims.filter(claim => claim.date_context).map(claim => ({
    claim: claim.claim,
    date_context: claim.date_context
  }));
  const versionChecks = claims.filter(claim => claim.version_context).map(claim => ({
    claim: claim.claim,
    version_context: claim.version_context
  }));
  db.prepare(`
    INSERT INTO fact_check_runs(
      id, job_id, stage_id, status, source_count, independent_source_count,
      date_checks_json, version_checks_json, contradiction_count,
      unresolved_count, created_at
    ) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(), jobId, stageId || null, sourceRows.length,
    new Set(sourceRows.map(row => row.independence_group).filter(Boolean)).size,
    JSON.stringify(dateChecks), JSON.stringify(versionChecks),
    contradictionRows.length, unresolvedRows.length,
    new Date().toISOString()
  );

  return {
    claimCount: claims.length,
    contradictionCount: contradictionRows.length,
    unresolvedCount: unresolvedRows.length
  };
}

module.exports = { normalizeFactCheck, saveFactCheck, normalizeStatus, sourceIndependence };
