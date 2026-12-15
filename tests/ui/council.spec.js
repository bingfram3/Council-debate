const { test, expect } = require('@playwright/test');
const { startMockProvider } = require('./mock-provider');

let mock;

const crypto = require('node:crypto');

async function setupProviders(baseUrl) {
  // First, fetch the HTML page to extract the actual token from the meta tag
  const htmlResponse = await fetch(`${baseUrl}/`);
  const html = await htmlResponse.text();
  const tokenMatch = html.match(/<meta name="council-token" content="([^"]*)"/);
  const actualToken = tokenMatch ? tokenMatch[1] : '';
  
  if (!actualToken) {
    throw new Error('Could not extract token from HTML');
  }
  
  // First, clear any existing providers to ensure clean state
  const listResponse = await fetch(`${baseUrl}/api/providers`, {
    headers: { 'x-council-token': actualToken }
  });
  const providersData = await listResponse.json();
  const existingProviders = providersData.providers || [];
  
  // Delete existing providers
  for (const provider of existingProviders) {
    await fetch(`${baseUrl}/api/providers/${provider.id}/config`, {
      method: 'DELETE',
      headers: { 'x-council-token': actualToken }
    });
  }
  
  // Create 3 provider entries WITHOUT secrets so the UI shows 3 rows but start button is disabled
  for (let i = 0; i < 3; i++) {
    const providerId = crypto.randomUUID();
    const response = await fetch(`${baseUrl}/api/providers/${providerId}/config`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'x-council-token': actualToken
      },
      body: JSON.stringify({
        providerType: 'custom',
        modelId: `mock-model-${i}`,
        baseUrl: 'http://localhost:1234/v1'
      })
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Failed to create provider ${i}: ${response.status} ${text}`);
    }
  }
}

test.describe.serial('Council UI and API', () => {
  test.beforeAll(async () => {
    mock = await startMockProvider();
    // Pre-populate 3 providers so the UI shows 3 rows initially
    await setupProviders('http://127.0.0.1:4317');
  });

  test.afterAll(async () => {
    await new Promise(resolve => mock.server.close(resolve));
  });

  test('loads, configures providers, tests keys, and preserves controls', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#health')).toHaveText('Local service ready');
    await expect(page.locator('.provider-row')).toHaveCount(3);
    await expect(page.locator('#start')).toBeDisabled();
    await expect(page.locator('#stop')).toBeDisabled();
    await expect(page.locator('#copy-answer')).toBeDisabled();
    await expect(page.locator('#copy-handoff')).toBeDisabled();
    await expect(page.locator('#download-markdown')).toBeDisabled();
    await expect(page.locator('#download-html')).toBeDisabled();
    await expect(page.locator('#download-text')).toBeDisabled();
    await expect(page.locator('#print-pdf')).toBeDisabled();
    await expect(page.locator('#export')).toBeDisabled();

    for (let index = 0; index < 3; index++) {
      const row = page.locator('.provider-row').nth(index);
      await row.locator('.provider-type').selectOption('custom');
      await row.locator('.model').fill('mock-model');
      await row.locator('.base').fill(mock.baseUrl);
      await row.locator('.key').fill(`test-secret-key-${index}-123456`);
      if (index === 0) await row.locator('.search').check();
      await row.locator('.save').click();
      await expect(page.locator('#job-message')).toContainText('Provider saved');
      await expect(page.locator('.provider-row')).toHaveCount(3);
    }

    const first = page.locator('.provider-row').first();
    await expect(first.locator('.key')).toHaveValue('');
    await expect(first.locator('.search')).toBeChecked();
    await first.locator('.test').click();
    await expect(page.locator('#job-message')).toContainText('Connection ok');

    await first.locator('.remove').click();
    await expect(page.locator('#job-message')).toContainText('Provider key removed');
    await expect(first.locator('.test')).toBeDisabled();

    await first.locator('.key').fill('replacement-secret-key-123456');
    await first.locator('.save').click();
    await expect(page.locator('#job-message')).toContainText('Provider saved');

    await page.locator('#add-provider').click();
    await expect(page.locator('.provider-row')).toHaveCount(4);
    await page.locator('.provider-row').nth(3).locator('.remove-provider').click();
    await expect(page.locator('.provider-row')).toHaveCount(3);

    for (let index = 0; index < 7; index++) {
      await page.locator('#add-provider').click();
    }
    await expect(page.locator('.provider-row')).toHaveCount(10);
    await expect(page.locator('#add-provider')).toBeDisabled();
    for (let index = 9; index >= 3; index--) {
      await page.locator('.provider-row').nth(index).locator('.remove-provider').click();
    }
    await expect(page.locator('.provider-row')).toHaveCount(3);
    await expect(page.locator('#add-provider')).toBeEnabled();

    await page.locator('#language').fill('English');
    await page.reload();
    await expect(page.locator('#language')).toHaveValue('English');

    await page.locator('#forget-all').click();
    await expect(page.locator('#job-message')).toContainText('All configured provider keys were removed');
    await expect(page.locator('.provider-row').first().locator('.test')).toBeDisabled();

    await page.locator('#legacy-file').setInputFiles({
      name: 'legacy.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify([{ p: 'OpenAI', model: 'legacy-model', base: 'http://127.0.0.1:12345/v1', key: 'legacy-secret-key-123456' }]))
    });
    await expect(page.locator('#job-message')).toContainText('Imported 1 legacy provider');
    await expect(page.locator('.provider-row')).toHaveCount(4);
    await page.locator('.provider-row').nth(3).locator('.remove-provider').click();
    await expect(page.locator('.provider-row')).toHaveCount(3);

    await page.locator('#add-provider').click();
    const fourth = page.locator('.provider-row').nth(3);
    await fourth.locator('.provider-type').selectOption('custom');
    await fourth.locator('.model').fill('mock-model');
    await fourth.locator('.base').fill(mock.baseUrl);
    await fourth.locator('.key').fill('saved-provider-secret-key-123456');
    await fourth.locator('.save').click();
    await expect(page.locator('#job-message')).toContainText('Provider saved');
    await fourth.locator('.remove-provider').click();
    await expect(page.locator('#job-message')).toContainText('Provider removed');
  });

  test('runs, cancels, completes, exports, copies, downloads, and opens sessions', async ({ page }) => {
    await page.goto('/');
    for (let index = 0; index < 3; index++) {
      const row = page.locator('.provider-row').nth(index);
      await row.locator('.provider-type').selectOption('custom');
      await row.locator('.model').fill('mock-model');
      await row.locator('.base').fill(mock.baseUrl);
      await row.locator('.key').fill(`test-secret-key-${index}-123456`);
      await row.locator('.save').click();
      await expect(page.locator('#job-message')).toContainText('Provider saved');
    }

    await page.locator('#task').fill('Plan a reliable local-first application.');
    await page.locator('#depth').selectOption('2');
    await page.locator('#mode').selectOption('answer');
    await page.locator('#runtime').fill('30');

    mock.setDelay(2000);
    await page.locator('#start').click();
    await expect(page.locator('#stop')).toBeEnabled();
    await page.locator('#pause').click();
    await expect(page.locator('#resume')).toBeEnabled();
    await page.locator('#resume').click();
    await expect(page.locator('#pause')).toBeEnabled();
    await page.locator('#stop').click();
    await expect(page.locator('#activity')).toContainText('Cancellation requested');

    mock.setDelay(0);
    await page.locator('#start').click();
    await expect(page.locator('#answer')).toContainText('A bounded local-first workflow', { timeout: 30000 });
    await expect(page.locator('#copy-answer')).toBeEnabled();
    await expect(page.locator('#copy-handoff')).toBeEnabled();
    await expect(page.locator('#download-markdown')).toBeEnabled();
    await expect(page.locator('#download-html')).toBeEnabled();
    await expect(page.locator('#download-text')).toBeEnabled();
    await expect(page.locator('#print-pdf')).toBeEnabled();
    await expect(page.locator('#download-pdf')).toBeEnabled();
    await expect(page.locator('#export')).toBeEnabled();
    await expect(page.locator('#stage-summary')).toContainText('frame');
    await expect(page.locator('#stage-summary')).toContainText('research');
    await expect(page.locator('#stage-summary')).toContainText('experiment');
    await expect(page.locator('#research')).toContainText('Mock research source');
    await expect(page.locator('#research')).toContainText('A bounded workflow can be verified');
    const records = await page.evaluate(async () => {
      const sessionResponse = await fetch('/api/sessions');
      const sessions = await sessionResponse.json();
      const sessionId = sessions.sessions.find(session => session.status === 'completed').id;
      const session = await (await fetch(`/api/sessions/${sessionId}`)).json();
      const jobId = session.session.jobs[0].id;
      const job = await (await fetch(`/api/jobs/${jobId}`)).json();
      const sources = await (await fetch(`/api/jobs/${jobId}/sources`)).json();
      const claims = await (await fetch(`/api/jobs/${jobId}/claims`)).json();
      const experiments = await (await fetch(`/api/jobs/${jobId}/experiments`)).json();
      const subtasks = await (await fetch(`/api/jobs/${jobId}/subtasks`)).json();
      const relationships = await (await fetch(`/api/jobs/${jobId}/relationships`)).json();
      const coverage = await (await fetch(`/api/jobs/${jobId}/requirement-coverage`)).json();
      const explorationRuns = await (await fetch(`/api/jobs/${jobId}/exploration-runs`)).json();
      const researchQueries = await (await fetch(`/api/jobs/${jobId}/research-queries`)).json();
      const researchGaps = await (await fetch(`/api/jobs/${jobId}/research-gaps`)).json();
      const factCheckRuns = await (await fetch(`/api/jobs/${jobId}/fact-check-runs`)).json();
      const contradictions = await (await fetch(`/api/jobs/${jobId}/contradictions`)).json();
      const unresolvedClaims = await (await fetch(`/api/jobs/${jobId}/unresolved-claims`)).json();
      const stages = await (await fetch(`/api/jobs/${jobId}/stages`)).json();
      return {
        sources,
        claims,
        experiments,
        subtasks,
        relationships,
        coverage,
        explorationRuns,
        researchQueries,
        researchGaps,
        factCheckRuns,
        contradictions,
        unresolvedClaims,
        stages,
        sessions,
        job
      };
    });
    expect(records.sources.sources).toHaveLength(2);
    expect(records.claims.claims).toHaveLength(2);
    expect(records.experiments.experiments).toHaveLength(1);
    expect(records.experiments.experiments[0].actual_result).toBe('4');
    expect(records.subtasks.subtasks).toHaveLength(1);
    expect(records.relationships.relationships.length).toBeGreaterThan(0);
    expect(records.coverage.coverage.length).toBeGreaterThan(0);
    expect(records.researchQueries.researchQueries).toHaveLength(2);
    expect(records.researchQueries.researchQueries[0].status).toBe('succeeded');
    expect(records.researchGaps.researchGaps.length).toBeGreaterThan(0);
    expect(records.factCheckRuns.factCheckRuns).toHaveLength(1);
    expect(records.contradictions.contradictions).toHaveLength(1);
    expect(records.unresolvedClaims.unresolvedClaims).toHaveLength(1);
    expect(records.explorationRuns.explorationRuns.length).toBeGreaterThanOrEqual(4);
    expect(records.job.session.settings.solutionSpace.convergence.converged).toBe(true);
    await expect(page.locator('#solution-space')).toContainText('Candidate pool is highly similar');
    await expect(page.locator('#solution-space')).toContainText('Exploration runs:');
    await expect(page.locator('#research')).toContainText('Query succeeded');
    await expect(page.locator('#research')).toContainText('Research gap open');
    await expect(page.locator('#research')).toContainText('Contradiction open');
    await expect(page.locator('#research')).toContainText('Unresolved resolved');
    await expect(page.locator('#subtasks')).toContainText('Define the local planner contract');

    await page.locator('#copy-answer').click();
    await expect(page.locator('#job-message')).toContainText('Answer copied');
    await page.locator('#copy-handoff').click();
    await expect(page.locator('#job-message')).toContainText('Handoff JSON copied');

    const markdownDownload = page.waitForEvent('download');
    await page.locator('#download-markdown').click();
    expect((await markdownDownload).suggestedFilename()).toBe('council-answer.md');

    const exportDownload = page.waitForEvent('download');
    await page.locator('#export').click();
    expect((await exportDownload).suggestedFilename()).toMatch(/^council-session-.+\.json$/);

    const htmlDownload = page.waitForEvent('download');
    await page.locator('#download-html').click();
    expect((await htmlDownload).suggestedFilename()).toBe('council-answer.html');
    const textDownload = page.waitForEvent('download');
    await page.locator('#download-text').click();
    expect((await textDownload).suggestedFilename()).toBe('council-answer.txt');
    const pdfDownload = page.waitForEvent('download');
    await page.locator('#download-pdf').click();
    expect((await pdfDownload).suggestedFilename()).toMatch(/\.pdf$/);

    await page.locator('#tool-code').fill("console.log('sandbox-ui-ok')");
    await page.locator('#run-code').click();
    await expect(page.locator('#approve-code')).toBeEnabled();
    await page.locator('#approve-code').click();
    await expect(page.locator('#tool-output')).toContainText('sandbox-ui-ok');

    await page.locator('#research-url').fill('http://127.0.0.1:4317');
    await page.locator('#fetch-url').click();
    await expect(page.locator('#research-result')).toContainText('Private IPv4 destinations are blocked');

    await page.locator('#backup').click();
    await expect(page.locator('#job-message')).toContainText('Backup created');
    await page.locator('#restore').click();
    await expect(page.locator('#job-message')).toContainText('Backup restored');

    await expect(page.locator('#sessions')).toContainText('Plan a reliable local-first application');
    await page.locator('#session-search').fill('reliable local-first');
    await expect(page.locator('#sessions')).toContainText('Plan a reliable local-first application');
    await page.locator('#session-search').fill('not-a-real-session');
    await expect(page.locator('#sessions')).toContainText('No sessions yet');
    await page.locator('#session-search').fill('');
    await page.locator('#sessions .session').filter({ hasText: 'completed' }).locator('[data-session]').first().click();
    await expect(page.locator('#answer')).toContainText('A bounded local-first workflow');

    const sessionCount = await page.locator('#sessions [data-delete]').count();
    await page.locator('#sessions [data-delete]').first().click();
    await expect(page.locator('#sessions [data-delete]')).toHaveCount(sessionCount - 1);

    await page.locator('#sessions [data-duplicate]').first().click();
    await expect(page.locator('#job-message')).toContainText('Session duplicated');

    await page.locator('#task').fill('Quick bounded task.');
    await page.locator('#depth').selectOption('1');
    await page.locator('#mode').selectOption('answer');
    await page.locator('#start').click();
    await expect(page.locator('#answer')).toContainText('A bounded local-first workflow', { timeout: 30000 });
    await expect(page.locator('#stage-summary')).toContainText('research · skipped');
    await expect(page.locator('#stage-summary')).toContainText('challenge · skipped');
    await expect(page.locator('#stage-summary')).toContainText('debate · skipped');
    await expect(page.locator('#stage-summary')).toContainText('experiment · succeeded');

    await page.locator('#task').fill('Créer une application locale fiable.');
    await page.locator('#mode').selectOption('spec');
    await page.locator('#depth').selectOption('3');
    await page.locator('#iterations').fill('1');
    await page.locator('#language').fill('French');
    await page.locator('#start').click();
    await expect(page.locator('#answer')).toContainText('Spécification de construction', { timeout: 30000 });
    await expect(page.locator('#stage-summary')).toContainText('improve');
    await expect(page.locator('#stage-summary')).toContainText('final-gate');
    await expect(page.locator('#stage-summary')).toContainText('final-gate · succeeded');
    await expect(page.locator('#stage-summary')).toContainText('debate · succeeded');
    await expect(page.locator('#stage-summary')).toContainText('evaluate · succeeded');
    const explorationCount = await page.evaluate(async () => {
      const sessions = await (await fetch('/api/sessions')).json();
      const sessionId = sessions.sessions.find(session => session.status === 'completed').id;
      const session = await (await fetch(`/api/sessions/${sessionId}`)).json();
      const jobId = session.session.jobs[0].id;
      const stages = await (await fetch(`/api/jobs/${jobId}/stages`)).json();
      return stages.stages.filter(stage => stage.stage_type === 'explore').length;
    });
    expect(explorationCount).toBe(1);

    const debateRecords = await page.evaluate(async () => {
      const sessions = await (await fetch('/api/sessions')).json();
      const sessionId = sessions.sessions.find(session => session.status === 'completed').id;
      const session = await (await fetch(`/api/sessions/${sessionId}`)).json();
      const jobId = session.session.jobs[0].id;
      const debateRounds = await (await fetch(`/api/jobs/${jobId}/debate-rounds`)).json();
      const evaluatorRuns = await (await fetch(`/api/jobs/${jobId}/evaluator-runs`)).json();
      return { debateRounds, evaluatorRuns };
    });
    expect(debateRecords.debateRounds.debateRounds).toHaveLength(1);
    expect(debateRecords.debateRounds.debateRounds[0].stopping_reason)
      .toBe('No meaningful new objection appeared.');
    expect(debateRecords.evaluatorRuns.evaluatorRuns).toHaveLength(1);
    expect(JSON.parse(debateRecords.evaluatorRuns.evaluatorRuns[0].candidate_order_json).length)
      .toBeGreaterThan(0);
    expect(JSON.parse(debateRecords.evaluatorRuns.evaluatorRuns[0].disagreement_json).level)
      .toBe('none');
  });

  test('enforces provider and job API validation', async ({ page }) => {
    await page.goto('/');
    const token = await page.locator('meta[name="council-token"]').getAttribute('content');
    const invalidProvider = await page.evaluate(async ({ token }) => {
      const response = await fetch('/api/providers/bad/config', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({ providerType: 'unknown', modelId: 'x' })
      });
      return { status: response.status, body: await response.json() };
    }, { token });
    expect(invalidProvider.status).toBe(400);
    expect(invalidProvider.body.error.code).toBe('INVALID_REQUEST');

    const idempotent = await page.evaluate(async ({ token }) => {
      const body = {
        task: 'Idempotent job',
        providerIds: ['provider-1', 'provider-2', 'provider-3'],
        depth: 1,
        maxRuntimeMs: 30000
      };
      const request = () => fetch('/api/jobs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token,
          'idempotency-key': 'browser-idempotency-1'
        },
        body: JSON.stringify(body)
      });
      const first = await request();
      const second = await request();
      return {
        firstStatus: first.status,
        secondStatus: second.status,
        firstBody: await first.json(),
        secondBody: await second.json()
      };
    }, { token });
    expect(idempotent.firstStatus).toBe(202);
    expect(idempotent.secondStatus).toBe(202);
    expect(idempotent.firstBody.id).toBe(idempotent.secondBody.id);

    const missingToken = await page.evaluate(async () => {
      const response = await fetch('/api/providers/bad/config', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ providerType: 'openai', modelId: 'x' })
      });
      return response.status;
    });
    expect(missingToken).toBe(403);

    const providerResponse = await page.evaluate(async () => {
      const response = await fetch('/api/providers');
      return response.json();
    });
    expect(JSON.stringify(providerResponse)).not.toContain('test-secret-key');
    expect(JSON.stringify(providerResponse)).not.toContain('legacy-secret-key');

    const invalidJob = await page.evaluate(async ({ token }) => {
      const response = await fetch('/api/jobs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({ task: '', providerIds: [], depth: 9 })
      });
      return { status: response.status, body: await response.json() };
    }, { token });
    expect(invalidJob.status).toBe(400);
    expect(invalidJob.body.error.code).toBe('INVALID_REQUEST');

    const oneProviderJob = await page.evaluate(async ({ token }) => {
      const response = await fetch('/api/jobs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({
          task: 'One provider is not enough',
          providerIds: ['provider-1'],
          depth: 1
        })
      });
      return { status: response.status, body: await response.json() };
    }, { token });
    expect(oneProviderJob.status).toBe(400);

    const settings = await page.evaluate(async ({ token }) => {
      const put = await fetch('/api/settings', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({ maxIterations: 5, autonomy: 'guided' })
      });
      const get = await fetch('/api/settings');
      return {
        putStatus: put.status,
        settings: await get.json()
      };
    }, { token });
    expect(settings.putStatus).toBe(200);
    expect(settings.settings.settings.maxIterations).toBe(5);

    const legacyImport = await page.evaluate(async ({ token }) => {
      const response = await fetch('/api/providers/import-legacy', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({
          providers: [{
            providerType: 'openai',
            displayName: 'Legacy OpenAI',
            modelId: 'mock-model',
            baseUrl: 'http://127.0.0.1:12345/v1',
            key: 'legacy-secret-key-123456'
          }]
        })
      });
      return { status: response.status, body: await response.json() };
    }, { token });
    expect(legacyImport.status).toBe(200);
    expect(legacyImport.body.imported).toHaveLength(1);

    const archiveRoundTrip = await page.evaluate(async ({ token }) => {
      const sessionsResponse = await fetch('/api/sessions');
      const sessions = await sessionsResponse.json();
      console.log(JSON.stringify(sessions.sessions));
      const sessionId = sessions.sessions.find(session => session.status === 'failed')?.id || sessions.sessions[0].id;
      const sessionResponse = await fetch(`/api/sessions/${sessionId}`);
      const session = await sessionResponse.json();
      const jobId = session.session.jobs[0].id;
      const job = await (await fetch(`/api/jobs/${jobId}`)).json();
      const stageResponse = await fetch(`/api/jobs/${jobId}/stages`);
      const candidateResponse = await fetch(`/api/jobs/${jobId}/candidates`);
      const sourceResponse = await fetch(`/api/jobs/${jobId}/sources`);
      const claimResponse = await fetch(`/api/jobs/${jobId}/claims`);
      const experimentResponse = await fetch(`/api/jobs/${jobId}/experiments`);
      const decisionResponse = await fetch(`/api/jobs/${jobId}/decisions`);
      const approvalResponse = await fetch(`/api/jobs/${jobId}/approvals`);
      const researchQueryResponse = await fetch(`/api/jobs/${jobId}/research-queries`);
      const researchGapResponse = await fetch(`/api/jobs/${jobId}/research-gaps`);
      const factCheckRunResponse = await fetch(`/api/jobs/${jobId}/fact-check-runs`);
      const contradictionResponse = await fetch(`/api/jobs/${jobId}/contradictions`);
      const unresolvedResponse = await fetch(`/api/jobs/${jobId}/unresolved-claims`);
      const debateRoundResponse = await fetch(`/api/jobs/${jobId}/debate-rounds`);
      const evaluatorRunResponse = await fetch(`/api/jobs/${jobId}/evaluator-runs`);
      const pauseResponse = await fetch(`/api/jobs/${jobId}/pause`, {
        method: 'POST',
        headers: { 'x-council-token': token }
      });
      const resumeResponse = await fetch(`/api/jobs/${jobId}/resume`, {
        method: 'POST',
        headers: { 'x-council-token': token }
      });
      const exportResponse = await fetch('/api/export', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({ sessionId })
      });
      const archive = await exportResponse.json();
      const importResponse = await fetch('/api/import', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify(archive)
      });
      const imported = await importResponse.json();
      const deleteResponse = await fetch(`/api/sessions/${sessionId}`, {
        method: 'DELETE',
        headers: { 'x-council-token': token }
      });
      return {
        sessionId,
        jobId,
        stageStatus: stageResponse.status,
        candidateStatus: candidateResponse.status,
        sourceStatus: sourceResponse.status,
        claimStatus: claimResponse.status,
        experimentStatus: experimentResponse.status,
        decisionStatus: decisionResponse.status,
        approvalStatus: approvalResponse.status,
        researchQueryStatus: researchQueryResponse.status,
        researchGapStatus: researchGapResponse.status,
        factCheckRunStatus: factCheckRunResponse.status,
        contradictionStatus: contradictionResponse.status,
        unresolvedStatus: unresolvedResponse.status,
        debateRoundStatus: debateRoundResponse.status,
        evaluatorRunStatus: evaluatorRunResponse.status,
        pauseStatus: pauseResponse.status,
        resumeStatus: resumeResponse.status,
        exportStatus: exportResponse.status,
        archiveFormat: archive.format,
        importStatus: importResponse.status,
        imported,
        deleteStatus: deleteResponse.status
      };
    }, { token });
    expect(archiveRoundTrip.stageStatus).toBe(200);
    expect(archiveRoundTrip.candidateStatus).toBe(200);
    expect(archiveRoundTrip.sourceStatus).toBe(200);
    expect(archiveRoundTrip.claimStatus).toBe(200);
    expect(archiveRoundTrip.experimentStatus).toBe(200);
    expect(archiveRoundTrip.decisionStatus).toBe(200);
    expect(archiveRoundTrip.approvalStatus).toBe(200);
    expect(archiveRoundTrip.researchQueryStatus).toBe(200);
    expect(archiveRoundTrip.researchGapStatus).toBe(200);
    expect(archiveRoundTrip.factCheckRunStatus).toBe(200);
    expect(archiveRoundTrip.contradictionStatus).toBe(200);
    expect(archiveRoundTrip.unresolvedStatus).toBe(200);
    expect(archiveRoundTrip.debateRoundStatus).toBe(200);
    expect(archiveRoundTrip.evaluatorRunStatus).toBe(200);
    expect(archiveRoundTrip.pauseStatus).toBe(409);
    expect(archiveRoundTrip.resumeStatus).toBe(409);
    expect(archiveRoundTrip.exportStatus).toBe(200);
    expect(archiveRoundTrip.archiveFormat).toBe('council-session-export');
    expect(archiveRoundTrip.importStatus).toBe(200);
    expect(archiveRoundTrip.imported.imported).toBe(1);
      expect(archiveRoundTrip.deleteStatus).toBe(200);
  });

  test('validates token authentication for provider operations', async ({ page }) => {
    await page.goto('/');
    const token = await page.locator('meta[name="council-token"]').getAttribute('content');
    expect(token).toBeTruthy();
    expect(token.length).toBeGreaterThan(0);

    // Test 1: Legitimate browser-originated provider save with valid token succeeds
    const validSave = await page.evaluate(async ({ token }) => {
      const response = await fetch('/api/providers', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({
          providerType: 'custom',
          modelId: 'test-model',
          baseUrl: 'http://localhost:1234/v1',
          key: 'test-key-' + Date.now()
        })
      });
      return { status: response.status, body: await response.json() };
    }, { token });
    expect(validSave.status).toBe(200);
    expect(validSave.body.id).toBeTruthy();

    // Test 2: Missing token is rejected
    const missingToken = await page.evaluate(async () => {
      const response = await fetch('/api/providers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          providerType: 'custom',
          modelId: 'test-model',
          baseUrl: 'http://localhost:1234/v1',
          key: 'test-key'
        })
      });
      return { status: response.status, body: await response.json() };
    });
    expect(missingToken.status).toBe(403);
    expect(missingToken.body.error.code).toBe('UNAUTHORIZED');

    // Test 3: Incorrect token is rejected
    const invalidToken = await page.evaluate(async ({ token }) => {
      const response = await fetch('/api/providers', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token + '-invalid'
        },
        body: JSON.stringify({
          providerType: 'custom',
          modelId: 'test-model',
          baseUrl: 'http://localhost:1234/v1',
          key: 'test-key'
        })
      });
      return { status: response.status, body: await response.json() };
    }, { token: token + '-invalid' });
    expect(invalidToken.status).toBe(401);
    expect(invalidToken.body.error.code).toBe('UNAUTHORIZED');

    // Test 4: Valid token works for PUT (update) operations
    const validUpdate = await page.evaluate(async ({ token }) => {
      // First create a provider
      const createResponse = await fetch('/api/providers', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({
          providerType: 'custom',
          modelId: 'test-model-update',
          baseUrl: 'http://localhost:1234/v1',
          key: 'update-test-key-' + Date.now()
        })
      });
      const created = await createResponse.json();
      if (!created.id) return { status: createResponse.status, error: 'Create failed' };

      // Now update it
      const updateResponse = await fetch(`/api/providers/${created.id}/config`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({ modelId: 'updated-model' })
      });
      return { status: updateResponse.status, body: await updateResponse.json() };
    }, { token });
    expect(validUpdate.status).toBe(200);
    expect(validUpdate.body.configured).toBe(true);
  });
});
