function normalizeSource(source) {
  if (!source || typeof source !== 'object') return null;
  const url = typeof source.url === 'string' ? source.url.trim() : '';
  if (!/^https?:\/\//i.test(url)) return null;
  return {
    url,
    title: source.title || null,
    publisher: source.publisher || source.site_name || null,
    published_at: source.published_at || source.publication_date || null,
    excerpt: source.excerpt || source.snippet || null,
    source_type: source.source_type || source.type || 'retrieved',
    quality_notes: source.quality_notes || null,
    relevance_score:
      Number.isFinite(Number(source.relevance_score))
        ? Number(source.relevance_score)
        : null,
    independence_group: source.independence_group || null,
    memory_only: false
  };
}

function extractProviderSources(response) {
  const raw = response?.raw || {};
  const candidates = [];
  if (Array.isArray(response?.sources)) candidates.push(...response.sources);
  if (typeof response?.text === 'string') {
    try {
      const parsed = JSON.parse(response.text.replace(/```(?:json)?/gi, '').trim());
      if (Array.isArray(parsed.sources)) candidates.push(...parsed.sources);
      if (Array.isArray(parsed.citations)) candidates.push(...parsed.citations);
    } catch {
      // The provider response was prose, not a structured search result.
    }
  }
  if (Array.isArray(raw.citations)) candidates.push(...raw.citations);
  if (Array.isArray(raw.choices?.[0]?.message?.annotations)) {
    candidates.push(...raw.choices[0].message.annotations
      .map(annotation => annotation.url_citation || annotation)
      .filter(Boolean));
  }
  const groundingChunks = raw.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (Array.isArray(groundingChunks)) {
    candidates.push(...groundingChunks.map(chunk => chunk.web || chunk));
  }
  const normalized = candidates.map(normalizeSource).filter(Boolean);
  const byUrl = new Map();
  for (const source of normalized) byUrl.set(source.url, source);
  return [...byUrl.values()];
}

function normalizeSearchResponse(response) {
  const sources = extractProviderSources(response);
  return {
    sources,
    text: response?.text || '',
    finishReason: response?.finishReason || null,
    usage: response?.usage || null,
    providerMemoryOnly: sources.length === 0
  };
}

function scoreSourceRelevance(source, query) {
  const queryTerms = new Set(
    String(query || '').toLowerCase().match(/[a-z0-9]+/g) || []
  );
  const sourceTerms = new Set(
    [
      source.title,
      source.publisher,
      source.excerpt,
      source.source_type
    ].filter(Boolean).join(' ').toLowerCase().match(/[a-z0-9]+/g) || []
  );
  if (!queryTerms.size || !sourceTerms.size) return 0;
  const overlap = [...queryTerms].filter(term => sourceTerms.has(term)).length;
  return Number((overlap / queryTerms.size).toFixed(2));
}

function analyzeSourceEvidence(sources, query) {
  const analyzed = (sources || []).map(source => {
    const relevanceScore = scoreSourceRelevance(source, query);
    const independenceGroup = source.independence_group ||
      (() => {
        try {
          return new URL(source.url).hostname.toLowerCase();
        } catch {
          return source.publisher || 'unknown';
        }
      })();
    return {
      ...source,
      relevance_score: relevanceScore,
      independence_group: independenceGroup
    };
  }).sort((left, right) =>
    (right.relevance_score || 0) - (left.relevance_score || 0)
  );
  const groups = new Set(analyzed.map(source => source.independence_group));
  return {
    sources: analyzed,
    independentSourceCount: groups.size,
    independenceGroups: [...groups],
    sourceCount: analyzed.length,
    limitation: analyzed.length > 1 && groups.size === 1
      ? 'Multiple sources share one independence group; corroboration may be correlated.'
      : analyzed.length
        ? 'Source independence is based on publisher/domain groups, not provenance verification.'
        : 'No retrieved sources were available.'
  };
}

module.exports = {
  normalizeSource,
  extractProviderSources,
  normalizeSearchResponse,
  scoreSourceRelevance,
  analyzeSourceEvidence
};
