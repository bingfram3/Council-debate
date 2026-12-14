const { test, expect } = require('@playwright/test');
const { startMockProvider } = require('./mock-provider');

let mock;

test.describe.serial('Council UI and API', () => {
  test.beforeAll(async () => {
    mock = await startMockProvider();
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
    await page.locator('#depth').selectOption('1');
    await page.locator('#mode').selectOption('answer');
    await page.locator('#runtime').fill('30');

    mock.setDelay(2000);
    await page.locator('#start').click();
    await expect(page.locator('#stop')).toBeEnabled();
    await page.locator('#stop').click();
    await expect(page.locator('#activity')).toContainText('Cancellation requested');

    mock.setDelay(0);
    await page.locator('#start').click();
    await expect(page.locator('#answer')).toContainText('A bounded local-first workflow', { timeout: 30000 });
    await expect(page.locator('#copy-answer')).toBeEnabled();
    await expect(page.locator('#copy-handoff')).toBeEnabled();
    await expect(page.locator('#download-markdown')).toBeEnabled();
    await expect(page.locator('#export')).toBeEnabled();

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

    await expect(page.locator('#sessions')).toContainText('Plan a reliable local-first application');
    await page.locator('#sessions button').first().click();
    await expect(page.locator('#answer')).toContainText('A bounded local-first workflow');

    await page.locator('#task').fill('Créer une application locale fiable.');
    await page.locator('#mode').selectOption('spec');
    await page.locator('#language').fill('French');
    await page.locator('#start').click();
    await expect(page.locator('#answer')).toContainText('Spécification de construction', { timeout: 30000 });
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
      const sessionId = sessions.sessions[0].id;
      const sessionResponse = await fetch(`/api/sessions/${sessionId}`);
      const session = await sessionResponse.json();
      const jobId = session.session.jobs[0].id;
      const stageResponse = await fetch(`/api/jobs/${jobId}/stages`);
      const candidateResponse = await fetch(`/api/jobs/${jobId}/candidates`);
      const sourceResponse = await fetch(`/api/jobs/${jobId}/sources`);
      const claimResponse = await fetch(`/api/jobs/${jobId}/claims`);
      const experimentResponse = await fetch(`/api/jobs/${jobId}/experiments`);
      const decisionResponse = await fetch(`/api/jobs/${jobId}/decisions`);
      const approvalResponse = await fetch(`/api/jobs/${jobId}/approvals`);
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
    expect(archiveRoundTrip.pauseStatus).toBe(409);
    expect(archiveRoundTrip.resumeStatus).toBe(409);
    expect(archiveRoundTrip.exportStatus).toBe(200);
    expect(archiveRoundTrip.archiveFormat).toBe('council-session-export');
    expect(archiveRoundTrip.importStatus).toBe(200);
    expect(archiveRoundTrip.imported.imported).toBe(1);
    expect(archiveRoundTrip.deleteStatus).toBe(200);
  });
});
