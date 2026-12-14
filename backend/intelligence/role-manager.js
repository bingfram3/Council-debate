const crypto = require('node:crypto');

const ROLE_REGISTRY = {
  strategist: ['planning', 'decomposition'],
  researcher: ['research', 'fact-checking'],
  inventor: ['innovation', 'recombination'],
  skeptic: ['adversarial-review', 'risk-analysis'],
  challenger: ['adversarial-review', 'candidate-challenge'],
  defender: ['defense', 'rebuttal'],
  'evidence-challenger': ['evidence-challenge', 'fact-checking'],
  implementer: ['implementation', 'feasibility'],
  'risk-auditor': ['safety', 'risk-analysis'],
  evaluator: ['evaluation', 'rubric'],
  synthesizer: ['synthesis', 'delivery']
};

function providerFamily(profile) {
  return profile?.providerType || profile?.provider_type || 'unknown';
}

function assignRoles(blueprint, profiles, customRoles = {}) {
  const required = new Set([
    ...(blueprint.required_capabilities || []),
    'planning',
    'research',
    'innovation',
    'adversarial-review',
    'candidate-challenge',
    'defense',
    'rebuttal',
    'evidence-challenge',
    'fact-checking',
    'evaluation',
    'synthesis'
  ]);
  const registry = { ...ROLE_REGISTRY, ...customRoles };
  const roleIds = Object.keys(registry).filter(role =>
    (registry[role]?.capabilities || registry[role] || []).some(capability => required.has(capability))
  );
  const assignments = {};
  const families = [];
  const allProviderIds = profiles.map(profile => profile.id);
  for (let index = 0; index < roleIds.length; index += 1) {
    const role = roleIds[index];
    const profile = profiles[index % profiles.length];
    const candidates = profiles
      .map(candidate => candidate.id)
      .filter(providerId => providerId !== profile.id);
    candidates.unshift(profile.id);
    assignments[role] = {
      providerId: profile.id,
      providerType: providerFamily(profile),
      modelId: profile.modelId,
      capabilities: registry[role]?.capabilities || registry[role] || [],
      schema: registry[role]?.schema || null,
      providerCandidates: candidates,
      providerIds: allProviderIds
    };
    families.push(providerFamily(profile));
  }
  const overlap = families.length && families.every(family => family === families[0]);
  return {
    assignments,
    overlap,
    limitation: overlap
      ? 'All assigned roles use the same provider family; independence may be correlated.'
      : null
  };
}

function providerForRole(assignments, role, fallbackProviderId) {
  return assignments?.assignments?.[role]?.providerId || fallbackProviderId;
}

function providerCandidatesForRole(assignments, role, fallbackProviderId) {
  const candidates = assignments?.assignments?.[role]?.providerCandidates || [];
  if (candidates.length) return candidates;
  return fallbackProviderId ? [fallbackProviderId] : [];
}

function nextProviderForRole(assignments, role, failedProviderId, fallbackProviderId) {
  const candidates = providerCandidatesForRole(assignments, role, fallbackProviderId);
  const next = candidates.find(providerId => providerId !== failedProviderId);
  return next || fallbackProviderId || null;
}

function saveRoleAssignments(db, jobId, rolePlan) {
  const now = new Date().toISOString();
  for (const [roleId, assignment] of Object.entries(rolePlan.assignments || {})) {
    db.prepare(`
      INSERT INTO role_assignments(
        id, job_id, role_id, primary_provider_id, primary_model_id,
        provider_family, candidate_provider_ids_json, capabilities_json,
        schema_json, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
    `).run(
      crypto.randomUUID(), jobId, roleId, assignment.providerId,
      assignment.modelId || null, assignment.providerType || null,
      JSON.stringify(assignment.providerCandidates || [assignment.providerId]),
      JSON.stringify(assignment.capabilities || []),
      assignment.schema ? JSON.stringify(assignment.schema) : null,
      now
    );
  }
}

function recordRolePerformance(db, jobId, roleId, providerId, stageType, status, latencyMs, error) {
  db.prepare(`
    INSERT INTO role_performance(
      id, job_id, role_id, provider_id, stage_type, status,
      latency_ms, quality_score, failure_code, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(
    crypto.randomUUID(), jobId, roleId, providerId, stageType, status,
    latencyMs, error?.code || null, new Date().toISOString()
  );
}

async function callRoleProvider({
  rolePlan,
  role,
  fallbackProviderId,
  callProvider,
  db,
  jobId,
  stageType,
  request,
  excludedProviderIds = [],
  allowExcludedFallback = false,
  onFailure
}) {
  const excluded = new Set(excludedProviderIds);
  const candidates = providerCandidatesForRole(rolePlan, role, fallbackProviderId)
    .filter(providerId => !excluded.has(providerId));
  const fallbackCandidates = candidates.length
    ? candidates
    : allowExcludedFallback && fallbackProviderId
      ? [fallbackProviderId]
      : [];
  const usedFallback = fallbackCandidates.length > 0 && candidates.length === 0;
  let lastError;
  for (const providerId of fallbackCandidates) {
    const started = Date.now();
    try {
      const response = await callProvider(providerId, request);
      recordRolePerformance(
        db, jobId, role, providerId, stageType, 'succeeded',
        Date.now() - started, null
      );
      return {
        response,
        providerId,
        reassigned: providerId !== fallbackCandidates[0],
        independent: !excluded.has(providerId),
        limitation: usedFallback
          ? 'No non-generating provider was available; evaluator independence is limited.'
          : null
      };
    } catch (error) {
      lastError = error;
      recordRolePerformance(
        db, jobId, role, providerId, stageType, 'failed',
        Date.now() - started, error
      );
      if (onFailure) onFailure({ role, providerId, error });
    }
  }
  throw lastError || Object.assign(new Error('No provider is available for this role.'), {
    code: 'ROLE_UNAVAILABLE'
  });
}

module.exports = {
  ROLE_REGISTRY,
  assignRoles,
  providerForRole,
  providerCandidatesForRole,
  nextProviderForRole,
  saveRoleAssignments,
  recordRolePerformance,
  callRoleProvider,
  providerFamily
};
