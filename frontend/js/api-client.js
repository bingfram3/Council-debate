(() => {
  const token = document.querySelector('meta[name="council-token"]')?.content || '';
  async function request(path, options = {}) {
    const headers = new Headers(options.headers || {});
    if (options.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
    if (options.method && options.method !== 'GET') headers.set('x-council-token', token);
    const response = await fetch(path, { ...options, headers });
    let payload;
    try {
      payload = await response.json();
    } catch {
      payload = {};
    }
    if (!response.ok) {
      const error = new Error(payload.error?.message || `Request failed (${response.status}).`);
      error.code = payload.error?.code || 'REQUEST_FAILED';
      throw error;
    }
    return payload;
  }
  window.CouncilApi = {
    token,
    health: () => request('/api/health'),
    providers: () => request('/api/providers'),
    saveProvider: (id, body) => request(`/api/providers/${encodeURIComponent(id)}/config`, {
      method: 'PUT',
      body: JSON.stringify(body)
    }),
    saveSecret: (id, key) => request(`/api/providers/${encodeURIComponent(id)}/secret`, {
      method: 'PUT',
      body: JSON.stringify({ key })
    }),
    removeSecret: id => request(`/api/providers/${encodeURIComponent(id)}/secret`, { method: 'DELETE' }),
    removeProvider: id => request(`/api/providers/${encodeURIComponent(id)}/config`, { method: 'DELETE' }),
    importLegacy: providers => request('/api/providers/import-legacy', {
      method: 'POST',
      body: JSON.stringify({ providers })
    }),
    forgetAll: () => request('/api/providers/secrets', { method: 'DELETE' }),
    testProvider: id => request(`/api/providers/${encodeURIComponent(id)}/test`, { method: 'POST' }),
    createJob: body => request('/api/jobs', { method: 'POST', body: JSON.stringify(body) }),
    job: id => request(`/api/jobs/${encodeURIComponent(id)}`),
    stages: id => request(`/api/jobs/${encodeURIComponent(id)}/stages`),
    stages: id => request(`/api/jobs/${encodeURIComponent(id)}/stages`),
    candidates: id => request(`/api/jobs/${encodeURIComponent(id)}/candidates`),
    sources: id => request(`/api/jobs/${encodeURIComponent(id)}/sources`),
    claims: id => request(`/api/jobs/${encodeURIComponent(id)}/claims`),
    cancel: id => request(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
    pause: id => request(`/api/jobs/${encodeURIComponent(id)}/pause`, { method: 'POST' }),
    resume: id => request(`/api/jobs/${encodeURIComponent(id)}/resume`, { method: 'POST' }),
    subtasks: id => request(`/api/jobs/${encodeURIComponent(id)}/subtasks`),
    relationships: id => request(`/api/jobs/${encodeURIComponent(id)}/relationships`),
    requirementCoverage: id => request(`/api/jobs/${encodeURIComponent(id)}/requirement-coverage`),
    sessions: query => request(`/api/sessions${query ? `?query=${encodeURIComponent(query)}` : ''}`),
    session: id => request(`/api/sessions/${encodeURIComponent(id)}`),
    deleteSession: id => request(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    exportSession: id => request('/api/export', {
      method: 'POST',
      body: JSON.stringify({ sessionId: id })
    })
  };
})();
