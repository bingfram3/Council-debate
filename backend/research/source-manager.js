const crypto = require('node:crypto');

function extractUrls(text) {
  const matches = String(text || '').match(/https?:\/\/[^\s"'<>()[\]{}]+/gi) || [];
  return [...new Set(matches.map(url => url.replace(/[.,;:]$/, '')))];
}

function sourceHash(source) {
  const normalized = [
    source.url || '',
    source.title || '',
    source.publisher || '',
    source.published_at || '',
    source.excerpt || ''
  ].join('|').toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function independenceGroup(source) {
  if (source.independence_group) return source.independence_group;
  try {
    return new URL(source.url).hostname.toLowerCase();
  } catch {
    return source.publisher || 'unknown';
  }
}

function saveResearch(db, jobId, research, context = {}) {
  const sources = Array.isArray(research?.sources) ? research.sources : [];
  const claims = Array.isArray(research?.claims) ? research.claims : [];
  const sourceIds = [];
  const sourceRows = [];

  for (const source of sources) {
    const url = typeof source?.url === 'string' ? source.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) continue;
    const hash = sourceHash(source);
    const existing = db.prepare(
      'SELECT id, url, independence_group FROM sources WHERE job_id=? AND (url=? OR source_hash=?)'
    ).get(jobId, url, hash);
    if (existing) {
      sourceIds.push(existing.id);
      sourceRows.push(existing);
      continue;
    }
    const id = crypto.randomUUID();
    sourceIds.push(id);
    sourceRows.push({ id, url, independence_group: independenceGroup(source) });
    db.prepare(`
      INSERT INTO sources(
        id, job_id, url, title, publisher, published_at, retrieved_at, excerpt,
        source_type, quality_notes, relevance_score, independence_group,
        source_hash, provider_id, query_id, retrieved_via, memory_only
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, jobId, url, source.title || null, source.publisher || null,
      source.published_at || null, new Date().toISOString(), source.excerpt || null,
      source.source_type || 'retrieved',
      source.quality_notes || 'Provider search result; verify independently.',
      source.relevance_score ?? null,
      independenceGroup(source),
      hash,
      context.providerId || null,
      context.queryId || null,
      context.retrievedVia || 'provider-native-search',
      source.memory_only ? 1 : 0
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

  return { sourceCount: sourceIds.length, claimCount: claims.length, sourceRows };
}

module.exports = { extractUrls, sourceHash, independenceGroup, saveResearch };
