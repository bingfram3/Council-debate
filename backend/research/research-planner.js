function normalizeResearchPlan(value) {
  if (!value || typeof value !== 'object') return null;
  const questions = Array.isArray(value.questions) ? value.questions : [];
  const queries = Array.isArray(value.queries) ? value.queries : [];
  const gaps = Array.isArray(value.gaps) ? value.gaps : [];
  if (!questions.length && !queries.length) return null;
  return {
    questions: questions.map((question, index) => ({
      id: question.id || `Q${index + 1}`,
      question: String(question.question || '').trim(),
      importance: question.importance || 'medium',
      required: question.required !== false
    })).filter(question => question.question),
    queries: queries.map((query, index) => ({
      id: query.id || `RQ${index + 1}`,
      question_id: query.question_id || null,
      query: String(query.query || '').trim(),
      expected_source_type: query.expected_source_type || 'primary-or-authoritative',
      independent: query.independent !== false
    })).filter(query => query.query),
    gaps
  };
}

function searchProviders(profiles) {
  return profiles.filter(profile =>
    profile?.capabilities?.search === true ||
    profile?.capabilitySnapshot?.search === true
  );
}

function buildQueryAssignments(plan, profiles) {
  const searchable = searchProviders(profiles);
  const assignments = [];
  for (const query of plan.queries) {
    const candidates = searchable.length
      ? searchable.map(profile => profile.id)
      : [];
    assignments.push({
      ...query,
      providerIds: candidates.length > 1
        ? candidates.slice(0, 2)
        : candidates
    });
  }
  return assignments;
}

module.exports = { normalizeResearchPlan, searchProviders, buildQueryAssignments };
