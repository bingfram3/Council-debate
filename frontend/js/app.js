(() => {
  const $ = id => document.getElementById(id);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const renderMarkdown = text => {
    const escaped = escapeHtml(text);
    return escaped
      .replace(/^### (.+)$/gm, '<h3>$1</h3>')
      .replace(/^## (.+)$/gm, '<h2>$1</h2>')
      .replace(/^# (.+)$/gm, '<h1>$1</h1>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\n/g, '<br>');
  };

  let providers = [];
  let presets = [];
  let currentJob = null;
  let currentSession = null;
  let eventSource = null;

  function providerRows() {
    $('providers').innerHTML = providers.map(profile => `
      <div class="provider-row" data-id="${escapeHtml(profile.id)}">
        <select class="provider-type" aria-label="Provider type">
          ${presets.map(p => `<option value="${escapeHtml(p.id)}"${p.id === (profile.presetId || profile.providerType) ? ' selected' : ''}>${escapeHtml(p.displayName)}</option>`).join('')}
        </select>
        <input class="model" aria-label="Model ID" value="${escapeHtml(profile.modelId)}" placeholder="Model ID">
        <input class="base" aria-label="Base URL" value="${escapeHtml(profile.baseUrl || '')}" placeholder="Base URL">
        <input class="key" aria-label="API key" type="password" autocomplete="off" placeholder="${profile.configured ? 'Key configured — enter to replace' : 'API key'}">
        <label><input class="search" type="checkbox"${profile.capabilitySnapshot?.search ? ' checked' : ''}> Search</label>
        <button class="save" type="button">Save</button>
        <button class="test" type="button"${profile.configured ? '' : ' disabled'}>Test</button>
        <button class="remove" type="button"${profile.configured ? '' : ' disabled'}>Remove key</button>
        <button class="remove-provider" type="button">Remove provider</button>
      </div>
    `).join('');
    updateRouting();
  }

  function updateRouting() {
    const configured = providers.filter(profile => profile.configured);
    $('routing').innerHTML = configured.length
      ? configured.map(profile => `<span class="route">${escapeHtml(profile.displayName)} · ${escapeHtml(profile.modelId)}</span>`).join('')
      : 'Configure at least one provider.';
    $('start').disabled = configured.length < 3;
    $('add-provider').disabled = providers.length >= 10;
  }

  async function loadProviders() {
    const localRows = providers;
    const data = await CouncilApi.providers();
    const serverIds = new Set(data.providers.map(profile => profile.id));
    const unsavedRows = localRows.filter(profile => !profile.persisted && !serverIds.has(profile.id));
    providers = [...data.providers, ...unsavedRows];
    presets = data.presets;
    if (!providers.length) {
      for (const presetId of ['openai', 'anthropic', 'gemini']) {
        const preset = presets.find(p => p.id === presetId);
        providers.push({
          id: crypto.randomUUID(),
          presetId,
          providerType: preset.type,
          displayName: preset.displayName,
          modelId: preset.defaultModel,
          baseUrl: preset.defaultBaseUrl,
          configured: false
        });
      }
    }
    providerRows();
  }

  function providerFromRow(row) {
    const type = row.querySelector('.provider-type').value;
    const preset = presets.find(p => p.id === type);
    return {
      providerType: type,
      displayName: preset?.displayName || type,
      modelId: row.querySelector('.model').value.trim(),
      baseUrl: row.querySelector('.base').value.trim() || preset?.defaultBaseUrl || '',
      capabilities: { search: row.querySelector('.search').checked }
    };
  }

  $('providers').addEventListener('click', async event => {
    const row = event.target.closest('.provider-row');
    if (!row) return;
    const id = row.dataset.id;
    if (event.target.classList.contains('save')) {
      try {
        const config = providerFromRow(row);
        await CouncilApi.saveProvider(id, config);
        const key = row.querySelector('.key').value;
        if (key) await CouncilApi.saveSecret(id, key);
        row.querySelector('.key').value = '';
        await loadProviders();
        $('job-message').textContent = 'Provider saved. The key entry was cleared.';
      } catch (error) {
        $('job-message').textContent = error.message;
      }
    }
    if (event.target.classList.contains('test')) {
      try {
        const result = await CouncilApi.testProvider(id);
        $('job-message').textContent = `Connection ok · ${result.model}`;
      } catch (error) {
        $('job-message').textContent = error.message;
      }
    }
    if (event.target.classList.contains('remove')) {
      await CouncilApi.removeSecret(id);
      await loadProviders();
      $('job-message').textContent = 'Provider key removed.';
    }
    if (event.target.classList.contains('remove-provider')) {
      const profile = providers.find(item => item.id === id);
      if (profile?.persisted) {
        await CouncilApi.removeProvider(id);
        await loadProviders();
      } else {
        providers = providers.filter(item => item.id !== id);
        providerRows();
      }
      $('job-message').textContent = 'Provider removed.';
    }
  });

  $('add-provider').addEventListener('click', () => {
    const id = crypto.randomUUID();
    const preset = presets.find(p => p.id === 'openai') || presets[0];
    providers.push({
      id,
      providerType: preset.id,
      displayName: preset.displayName,
      modelId: preset.defaultModel,
      baseUrl: preset.defaultBaseUrl,
      configured: false
    });
    providerRows();
  });

  $('forget-all').addEventListener('click', async () => {
    await CouncilApi.forgetAll();
    await loadProviders();
    $('job-message').textContent = 'All configured provider keys were removed.';
  });

  function setActivity(message) {
    $('activity').classList.remove('empty');
    $('activity').textContent = message;
  }

  function connectEvents(jobId) {
    if (eventSource) eventSource.close();
    eventSource = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events?token=${encodeURIComponent(CouncilApi.token)}`);
    eventSource.addEventListener('job.started', event => setActivity(`Planning · ${event.data}`));
    eventSource.addEventListener('job.running', () => setActivity('Running independent exploration.'));
    eventSource.addEventListener('candidate.created', event => {
      const payload = JSON.parse(event.data);
      setActivity(`Candidate created · ${payload.title}`);
    });
    eventSource.addEventListener('stage.failed', event => {
      const payload = JSON.parse(event.data);
      setActivity(`Stage failed · ${payload.message}`);
    });
    eventSource.addEventListener('job.completed', () => loadCompletedJob(jobId));
    eventSource.addEventListener('job.cancelled', () => {
      setActivity('Job cancelled.');
      $('stop').disabled = true;
    });
  }

  async function loadCompletedJob(jobId) {
    const data = await CouncilApi.job(jobId);
    currentJob = data.job;
    currentSession = data.session;
    const candidateData = await CouncilApi.candidates(jobId);
    $('candidates').classList.remove('empty');
    $('candidates').innerHTML = candidateData.candidates.map(candidate => `
      <article class="card">
        <span class="lens">${escapeHtml(candidate.exploration_lens)}</span>
        <h3>${escapeHtml(candidate.title)}</h3>
        <p>${escapeHtml(candidate.approach)}</p>
        <p><strong>Method:</strong> ${escapeHtml(candidate.method)}</p>
        <p><strong>Risks:</strong> ${escapeHtml(candidate.risks.join('; '))}</p>
      </article>
    `).join('');
    $('answer').classList.remove('empty');
    $('answer').innerHTML = renderMarkdown(data.session.finalOutput || 'No final answer was produced.');
    $('copy-answer').disabled = false;
    $('copy-handoff').disabled = false;
    $('download-markdown').disabled = false;
    $('export').disabled = false;
    $('stop').disabled = true;
    setActivity(`Job ${data.job.status}.`);
    await loadSessions();
  }

  $('start').addEventListener('click', async () => {
    const task = $('task').value.trim();
    if (!task) {
      $('job-message').textContent = 'Describe the task first.';
      return;
    }
    const providerIds = providers.filter(profile => profile.configured).map(profile => profile.id);
    try {
      const result = await CouncilApi.createJob({
        task,
        providerIds,
        depth: Number($('depth').value),
        mode: $('mode').value,
        language: $('language').value,
        maxRuntimeMs: Number($('runtime').value) * 1000
      });
      currentJob = { id: result.id, status: result.status };
      currentSession = { id: result.sessionId };
      $('stop').disabled = false;
      $('job-message').textContent = 'Council job queued.';
      setActivity('Queued — waiting for the local scheduler.');
      connectEvents(result.id);
      setTimeout(() => loadCompletedJob(result.id), 1500);
    } catch (error) {
      $('job-message').textContent = error.message;
    }
  });

  $('stop').addEventListener('click', async () => {
    if (!currentJob) return;
    await CouncilApi.cancel(currentJob.id);
    $('stop').disabled = true;
    setActivity('Cancellation requested.');
  });

  $('export').addEventListener('click', async () => {
    if (!currentSession) return;
    const payload = await CouncilApi.exportSession(currentSession.id);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `council-session-${currentSession.id}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  });

  $('copy-answer').addEventListener('click', async () => {
    if (!currentSession) return;
    await navigator.clipboard.writeText(currentSession.finalOutput || '');
    $('job-message').textContent = 'Answer copied.';
  });

  $('copy-handoff').addEventListener('click', async () => {
    if (!currentSession) return;
    await navigator.clipboard.writeText(JSON.stringify({
      session: currentSession,
      job: currentJob
    }, null, 2));
    $('job-message').textContent = 'Handoff JSON copied.';
  });

  $('download-markdown').addEventListener('click', () => {
    if (!currentSession) return;
    const blob = new Blob([currentSession.finalOutput || ''], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'council-answer.md';
    anchor.click();
    URL.revokeObjectURL(url);
  });

  async function loadSessions() {
    const data = await CouncilApi.sessions();
    $('sessions').classList.remove('empty');
    $('sessions').innerHTML = data.sessions.length ? data.sessions.map(session => `
      <div class="session">
        <span><strong>${escapeHtml(session.title)}</strong><br><small>${escapeHtml(session.status)} · ${escapeHtml(session.updated_at)}</small></span>
        <button type="button" data-session="${escapeHtml(session.id)}">Open</button>
      </div>
    `).join('') : 'No sessions yet.';
  }

  $('sessions').addEventListener('click', async event => {
    const button = event.target.closest('[data-session]');
    if (!button) return;
    const data = await CouncilApi.session(button.dataset.session);
    currentSession = data.session;
    $('answer').innerHTML = renderMarkdown(data.session.finalOutput || 'No final answer.');
    $('answer').classList.remove('empty');
    $('copy-answer').disabled = false;
    $('copy-handoff').disabled = false;
    $('download-markdown').disabled = false;
    $('export').disabled = false;
  });

  async function init() {
    try {
      await CouncilApi.health();
      $('health').textContent = 'Local service ready';
      await loadProviders();
      await loadSessions();
      try {
        $('language').value = localStorage.councilLanguage || '';
      } catch {}
    } catch (error) {
      $('health').textContent = 'Local service unavailable';
      $('job-message').textContent = error.message;
    }

    $('language').addEventListener('input', () => {
      try {
        localStorage.councilLanguage = $('language').value;
      } catch {}
    });
  }

  init();
})();
