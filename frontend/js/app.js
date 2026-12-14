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
  let currentApproval = null;
  let latestBackup = null;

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

  $('import-legacy').addEventListener('click', () => $('legacy-file').click());
  $('legacy-file').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const rows = Array.isArray(parsed) ? parsed : parsed.providers;
      if (!Array.isArray(rows)) throw new Error('Legacy provider JSON must contain a provider array.');
      const providersToImport = rows.map(row => ({
        providerType: row.p?.toLowerCase() === 'openrouter' ? 'openrouter'
          : row.p?.toLowerCase() === 'anthropic' ? 'anthropic'
          : row.p?.toLowerCase() === 'gemini' ? 'gemini'
          : row.p?.toLowerCase() === 'custom' ? 'custom'
          : 'openai',
        displayName: row.p || 'Legacy provider',
        modelId: row.model,
        baseUrl: row.base,
        key: row.key
      })).filter(row => row.modelId && row.key);
      const result = await CouncilApi.importLegacy(providersToImport);
      await loadProviders();
      $('job-message').textContent = `Imported ${result.imported.length} legacy provider(s).`;
    } catch (error) {
      $('job-message').textContent = error.message;
    }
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
      $('pause').disabled = true;
      $('resume').disabled = true;
    });
  }

  async function loadCompletedJob(jobId) {
    const data = await CouncilApi.job(jobId);
    currentJob = data.job;
    currentSession = data.session;
    const candidateData = await CouncilApi.candidates(jobId);
    const sourceData = await CouncilApi.sources(jobId);
    const researchQueryData = await CouncilApi.researchQueries(jobId);
    const researchGapData = await CouncilApi.researchGaps(jobId);
    const contradictionData = await CouncilApi.contradictions(jobId);
    const unresolvedData = await CouncilApi.unresolvedClaims(jobId);
    const debateData = await CouncilApi.debateRounds(jobId);
    const evaluatorData = await CouncilApi.evaluatorRuns(jobId);
    const claimData = await CouncilApi.claims(jobId);
    const stageData = await CouncilApi.stages(jobId);
    const subtaskData = await CouncilApi.subtasks(jobId);
    const relationshipData = await CouncilApi.relationships(jobId);
    const explorationData = await CouncilApi.explorationRuns(jobId);
    const coverageData = await CouncilApi.requirementCoverage(jobId);
    const metricsData = await CouncilApi.metrics(jobId);
    const failureData = await CouncilApi.failureRecords(jobId);
    const rolePlan = data.session.settings?.rolePlan;
    $('candidates').classList.remove('empty');
    $('candidates').innerHTML = candidateData.candidates.map(candidate => `
      <article class="card">
        <span class="lens">${escapeHtml(candidate.exploration_lens)}</span>
        <h3>${escapeHtml(candidate.title)}</h3>
        <p>${escapeHtml(candidate.approach)}</p>
        <p><strong>Method:</strong> ${escapeHtml(candidate.method)}</p>
        <p><strong>Principle:</strong> ${escapeHtml(candidate.principle)}</p>
        <p><strong>Difference:</strong> ${escapeHtml(candidate.difference_from_known_approaches)}</p>
        <p><strong>Feasibility:</strong> ${escapeHtml(candidate.feasibility)}</p>
        <p><strong>Novelty:</strong> ${escapeHtml(candidate.novelty_status)}</p>
        <p><strong>Evidence:</strong> ${escapeHtml(candidate.evidence.join('; ') || 'No candidate evidence recorded.')}</p>
        <p><strong>Risks:</strong> ${escapeHtml(candidate.risks.join('; '))}</p>
      </article>
    `).join('');
    $('stage-summary').innerHTML = stageData.stages.map(stage =>
      `<span class="stage">${escapeHtml(stage.stage_type)} · ${escapeHtml(stage.status)}</span>`
    ).join('');
    $('subtasks').innerHTML = subtaskData.subtasks.length
      ? subtaskData.subtasks.map(subtask =>
          `<div class="subtask"><strong>${escapeHtml(subtask.description)}</strong><br>${escapeHtml(subtask.status)}</div>`
        ).join('')
      : '';
    $('candidates').insertAdjacentHTML('beforeend',
      relationshipData.relationships.length
        ? `<p class="empty">${relationshipData.relationships.length} candidate relationship(s) recorded.</p>`
        : ''
    );
    $('subtasks').insertAdjacentHTML('beforeend',
      coverageData.coverage.length
        ? `<p class="empty">${coverageData.coverage.length} requirement(s) tracked.</p>`
        : ''
    );
    const solutionSpace = data.session.settings?.solutionSpace;
    $('solution-space').classList.remove('empty');
    $('solution-space').innerHTML = solutionSpace
      ? `<strong>Solution-space map:</strong> ${escapeHtml(solutionSpace.warning || 'Candidate pool was diverse.')}
        <br><strong>Average similarity:</strong> ${escapeHtml(solutionSpace.convergence?.averageSimilarity ?? 0)}
        <br><strong>Unexplored directions:</strong> ${escapeHtml((solutionSpace.unexploredDirections || []).join(', ') || 'none')}
        <br><strong>Exploration runs:</strong> ${explorationData.explorationRuns.length}`
      : `Exploration runs: ${explorationData.explorationRuns.length}`;
    $('metrics').innerHTML = Object.entries(metricsData.metrics)
      .filter(([key]) => key !== 'limitation')
      .map(([key, value]) => `<span class="stage">${escapeHtml(key)} · ${escapeHtml(value)}</span>`)
      .join('');
    $('role-plan').classList.remove('empty');
    $('role-plan').innerHTML = rolePlan
      ? `<strong>Role assignments:</strong> ${Object.entries(rolePlan.assignments || {})
          .map(([role, assignment]) => `${escapeHtml(role)} → ${escapeHtml(assignment.providerType)}`
          ).join(', ')}${rolePlan.limitation ? `<br><strong>Independence limitation:</strong> ${escapeHtml(rolePlan.limitation)}` : ''}`
      : 'No role plan was recorded.';
    $('metrics').insertAdjacentHTML('beforeend',
      failureData.failureRecords.length
        ? `<span class="stage">failure records · ${failureData.failureRecords.length}</span>`
        : ''
    );
    $('research').classList.remove('empty');
    $('research').innerHTML = [
      ...sourceData.sources.map(source =>
        `<p><strong>Source:</strong> <a href="${escapeHtml(source.url)}" target="_blank" rel="noopener">${escapeHtml(source.title || source.url)}</a>
        <br><small>Relevance ${escapeHtml(source.relevance_score ?? 'not scored')} · Independence group ${escapeHtml(source.independence_group || 'unknown')} · Retrieved ${escapeHtml(source.retrieved_at || 'unknown')}</small></p>`
      ),
      ...claimData.claims.map(claim =>
        `<p><strong>${escapeHtml(claim.verification_status)}:</strong> ${escapeHtml(claim.claim_text)}</p>`
      ),
      ...researchQueryData.researchQueries.map(query =>
        `<p><strong>Query ${escapeHtml(query.status)}:</strong> ${escapeHtml(query.query)}
        <br><small>${escapeHtml(query.error_summary || 'No query error')}</small></p>`
      ),
      ...researchGapData.researchGaps.map(gap =>
        `<p><strong>Research gap ${escapeHtml(gap.status)}:</strong> ${escapeHtml(gap.question)}
        <br><small>${escapeHtml(gap.reason || 'No gap reason')}</small></p>`
      ),
      ...contradictionData.contradictions.map(contradiction =>
        `<p><strong>Contradiction ${escapeHtml(contradiction.status)}:</strong> ${escapeHtml(contradiction.explanation)}</p>`
      ),
      ...unresolvedData.unresolvedClaims.map(unresolved =>
        `<p><strong>Unresolved ${escapeHtml(unresolved.status)}:</strong> ${escapeHtml(unresolved.question)}
        <br><small>${escapeHtml(unresolved.reason || 'No reason')}</small></p>`
      ),
      ...debateData.debateRounds.map(round =>
        `<p><strong>Debate round ${escapeHtml(round.round_number)}:</strong> ${escapeHtml(round.status)}
        <br><small>${escapeHtml(round.stopping_reason || 'No stopping reason')}</small></p>`
      ),
      ...evaluatorData.evaluatorRuns.map(run =>
        `<p><strong>Evaluator:</strong> ${escapeHtml(run.evaluator_model_id || run.evaluator_provider_id)}
        <br><small>Acceptance threshold ${escapeHtml(run.acceptance_threshold)} · ${escapeHtml(run.status)}</small></p>`
      )
    ].join('') || 'No research records were produced.';
    $('answer').classList.remove('empty');
    $('answer').innerHTML = renderMarkdown(data.session.finalOutput || 'No final answer was produced.');
    $('copy-answer').disabled = false;
    $('copy-handoff').disabled = false;
    $('download-markdown').disabled = false;
    $('download-html').disabled = false;
    $('download-text').disabled = false;
    $('print-pdf').disabled = false;
    $('download-pdf').disabled = false;
    $('export').disabled = false;
    $('stop').disabled = true;
    $('pause').disabled = true;
    $('resume').disabled = true;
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
        maxIterations: Number($('iterations').value),
        maxTokens: Number($('tokens').value),
        maxProviderTokens: Number($('provider-tokens').value),
        autonomy: $('autonomy').value,
        roleConfig: JSON.parse($('role-config').value || '{}'),
        autonomyScope: JSON.parse($('autonomy-scope').value || '{}'),
        maxRuntimeMs: Number($('runtime').value) * 1000
      });
      currentJob = { id: result.id, status: result.status };
      currentSession = { id: result.sessionId };
      $('stop').disabled = false;
      $('pause').disabled = false;
      $('run-code').disabled = false;
      $('fetch-url').disabled = false;
      $('job-message').textContent = 'Council job queued.';
      setActivity('Queued — waiting for the local scheduler.');
      connectEvents(result.id);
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

  $('pause').addEventListener('click', async () => {
    if (!currentJob) return;
    await CouncilApi.pause(currentJob.id);
    $('pause').disabled = true;
    $('resume').disabled = false;
    setActivity('Pause requested at the next safe stage boundary.');
  });

  $('resume').addEventListener('click', async () => {
    if (!currentJob) return;
    await CouncilApi.resume(currentJob.id);
    $('pause').disabled = false;
    $('resume').disabled = true;
    setActivity('Job resumed.');
  });

  $('run-code').addEventListener('click', async () => {
    if (!currentJob) return;
    try {
      const approval = await CouncilApi.createApproval(currentJob.id, {
        actionSummary: 'Run JavaScript in a restricted bubblewrap sandbox.',
        requestedPermissions: { sandbox: true, network: false, filesystem: 'none' }
      });
      currentApproval = approval.id;
      $('approve-code').disabled = false;
      $('tool-output').textContent = 'Approval pending. A human must approve this exact sandbox action.';
    } catch (error) {
      $('tool-output').textContent = error.message;
    }
  });

  $('approve-code').addEventListener('click', async () => {
    if (!currentApproval) return;
    try {
      await CouncilApi.approve(currentApproval);
      const result = await CouncilApi.runTool({
        approvalId: currentApproval,
        toolName: 'sandboxed-node',
        input: { code: $('tool-code').value, timeoutMs: 3000 }
      });
      $('tool-output').textContent = result.output.stdout || result.output.stderr || 'Sandbox completed with no output.';
      $('approve-code').disabled = true;
      currentApproval = null;
    } catch (error) {
      $('tool-output').textContent = error.message;
    }
  });

  $('fetch-url').addEventListener('click', async () => {
    if (!currentJob) return;
    try {
      const result = await CouncilApi.fetchUrl(currentJob.id, $('research-url').value);
      $('research-result').classList.remove('empty');
      $('research-result').textContent = `${result.url} · ${result.bytes} bytes · ${result.text.slice(0, 500)}`;
    } catch (error) {
      $('research-result').textContent = error.message;
    }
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

  $('download-html').addEventListener('click', async () => {
    if (!currentSession) return;
    try {
      const html = await CouncilApi.exportHtml(currentSession.id);
      const blob = new Blob([html], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'council-answer.html';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      $('job-message').textContent = error.message;
    }
  });

  $('download-text').addEventListener('click', () => {
    if (!currentSession) return;
    const blob = new Blob([currentSession.finalOutput || ''], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'council-answer.txt';
    anchor.click();
    URL.revokeObjectURL(url);
  });

  $('print-pdf').addEventListener('click', () => window.print());

  $('download-pdf').addEventListener('click', async () => {
    if (!currentSession) return;
    const blob = await CouncilApi.pdf(currentSession.id);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `council-${currentSession.id}.pdf`;
    anchor.click();
    URL.revokeObjectURL(url);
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

  $('export-markdown').addEventListener('click', async () => {
    if (!currentSession) return;
    try {
      const markdown = await CouncilApi.exportMarkdown(currentSession.id);
      const blob = new Blob([markdown], { type: 'text/markdown' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `council-session-${currentSession.id}.md`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      $('job-message').textContent = error.message;
    }
  });

  async function loadSessions(query = '') {
    const data = await CouncilApi.sessions(query);
    $('sessions').classList.remove('empty');
    $('sessions').innerHTML = data.sessions.length ? data.sessions.map(session => `
      <div class="session">
        <span><strong>${escapeHtml(session.title)}</strong><br><small>${escapeHtml(session.status)} · ${escapeHtml(session.updated_at)}</small></span>
        <button type="button" data-session="${escapeHtml(session.id)}">Open</button>
        <button type="button" data-rename="${escapeHtml(session.id)}">Rename</button>
        <button type="button" data-duplicate="${escapeHtml(session.id)}">Duplicate</button>
        <button type="button" data-usage="${escapeHtml(session.id)}">Usage</button>
        <button type="button" class="danger" data-delete="${escapeHtml(session.id)}">Delete</button>
      </div>
    `).join('') : 'No sessions yet.';
  }

  $('session-search').addEventListener('input', () => {
    loadSessions($('session-search').value);
  });

  $('sessions').addEventListener('click', async event => {
    const renameButton = event.target.closest('[data-rename]');
    if (renameButton) {
      const id = renameButton.dataset.rename;
      const newTitle = prompt('Enter new title:', '');
      if (newTitle) {
        await CouncilApi.renameSession(id, newTitle);
        await loadSessions();
        $('job-message').textContent = 'Session renamed.';
      }
      return;
    }
    const usageButton = event.target.closest('[data-usage]');
    if (usageButton) {
      const id = usageButton.dataset.usage;
      const usage = await CouncilApi.sessionUsage(id);
      alert(`Session Usage:\nTotal Tokens: ${usage.totalTokens}\nTotal Cost: $${usage.totalCost.toFixed(4)}\nBy Provider: ${JSON.stringify(usage.byProvider, null, 2)}`);
      return;
    }
    const duplicateButton = event.target.closest('[data-duplicate]');
    if (duplicateButton) {
      await CouncilApi.duplicateSession(duplicateButton.dataset.duplicate);
      await loadSessions();
      $('job-message').textContent = 'Session duplicated.';
      return;
    }
    const deleteButton = event.target.closest('[data-delete]');
    if (deleteButton) {
      if (confirm('Delete this session?')) {
        await CouncilApi.deleteSession(deleteButton.dataset.delete);
        await loadSessions();
        $('job-message').textContent = 'Session deleted.';
      }
      return;
    }
    const button = event.target.closest('[data-session]');
    if (!button) return;
    const data = await CouncilApi.session(button.dataset.session);
    currentSession = data.session;
    $('answer').innerHTML = renderMarkdown(data.session.finalOutput || 'No final answer.');
    $('answer').classList.remove('empty');
    $('copy-answer').disabled = false;
    $('copy-handoff').disabled = false;
    $('download-markdown').disabled = false;
    $('download-html').disabled = false;
    $('download-text').disabled = false;
    $('print-pdf').disabled = false;
    $('download-pdf').disabled = false;
    $('export').disabled = false;
    $('export-markdown').disabled = false;
  });

  async function loadPresets() {
    try {
      const data = await CouncilApi.getPresets();
      const presetSelect = $('preset-select');
      if (presetSelect) {
        presetSelect.innerHTML = '<option value="">-- Select preset --</option>' + 
          data.presets.map(p => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`).join('');
      }
    } catch (error) {
      console.warn('Failed to load presets:', error);
    }
  }

  $('save-preset').addEventListener('click', async () => {
    const name = $('preset-name').value.trim();
    if (!name) {
      $('job-message').textContent = 'Enter a preset name.';
      return;
    }
    const config = {
      depth: Number($('depth').value),
      mode: $('mode').value,
      language: $('language').value,
      maxIterations: Number($('iterations').value),
      maxTokens: Number($('tokens').value),
      maxProviderTokens: Number($('provider-tokens').value),
      autonomy: $('autonomy').value,
      maxRuntimeMs: Number($('runtime').value) * 1000
    };
    try {
      await CouncilApi.savePreset(name, config);
      $('preset-name').value = '';
      await loadPresets();
      $('job-message').textContent = `Preset "${name}" saved.`;
    } catch (error) {
      $('job-message').textContent = error.message;
    }
  });

  $('load-preset').addEventListener('click', async () => {
    const name = $('preset-select').value;
    if (!name) {
      $('job-message').textContent = 'Select a preset.';
      return;
    }
    try {
      const data = await CouncilApi.getPresets();
      const preset = data.presets.find(p => p.name === name);
      if (preset) {
        $('depth').value = preset.config.depth || 2;
        $('mode').value = preset.config.mode || 'answer';
        $('language').value = preset.config.language || '';
        $('iterations').value = preset.config.maxIterations || 3;
        $('tokens').value = preset.config.maxTokens || 100000;
        $('provider-tokens').value = preset.config.maxProviderTokens || 40000;
        $('autonomy').value = preset.config.autonomy || 'guided';
        $('runtime').value = (preset.config.maxRuntimeMs || 180000) / 1000;
        $('job-message').textContent = `Preset "${name}" loaded.`;
      }
    } catch (error) {
      $('job-message').textContent = error.message;
    }
  });

  $('delete-preset').addEventListener('click', async () => {
    const name = $('preset-select').value;
    if (!name) {
      $('job-message').textContent = 'Select a preset.';
      return;
    }
    if (confirm(`Delete preset "${name}"?`)) {
      try {
        await CouncilApi.deletePreset(name);
        await loadPresets();
        $('job-message').textContent = `Preset "${name}" deleted.`;
      } catch (error) {
        $('job-message').textContent = error.message;
      }
    }
  });

  $('backup').addEventListener('click', async () => {
    const result = await CouncilApi.backup();
    latestBackup = result.file;
    $('job-message').textContent = `Backup created: ${result.file}`;
  });

  $('restore').addEventListener('click', async () => {
    if (!latestBackup) {
      $('job-message').textContent = 'Create a backup first.';
      return;
    }
    await CouncilApi.restore(latestBackup);
    $('job-message').textContent = 'Backup restored.';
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
