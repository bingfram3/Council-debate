const { test, expect } = require('@playwright/test');
const { startMockProvider } = require('./mock-provider');

let mock;

const crypto = require('node:crypto');

async function setupProviders(baseUrl, mockBaseUrl) {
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

  // Create 3 provider entries WITH secrets so the UI shows 3 rows AND start button is enabled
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
        baseUrl: mockBaseUrl
      })
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Failed to create provider ${i}: ${response.status} ${text}`);
    }
    console.log(`[setupProviders] Created provider ${i} config, status: ${response.status}`);

    // Now set the secret/key for this provider
    const secretResponse = await fetch(`${baseUrl}/api/providers/${providerId}/secret`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'x-council-token': actualToken
      },
      body: JSON.stringify({ key: `prepopulated-key-${i}-${Date.now()}` })
    });
    console.log(`[setupProviders] Set secret for provider ${i}, status: ${secretResponse.status}`);
    if (!secretResponse.ok) {
      const text = await secretResponse.text();
      throw new Error(`Failed to set secret for provider ${i}: ${secretResponse.status} ${text}`);
    }
    console.log(`[setupProviders] Provider ${i} configured successfully`);

    // Verify the provider is now configured
    const verifyResponse = await fetch(`${baseUrl}/api/providers`, {
      headers: { 'x-council-token': actualToken }
    });
    const verifyData = await verifyResponse.json();
    const createdProvider = verifyData.providers.find(p => p.id === providerId);
    console.log(`[setupProviders] Provider ${i} after secret: configured=${createdProvider?.configured}`);
  }
}

test.describe.serial('Council UI and API', () => {
  let mock;

  test.beforeAll(async () => {
    mock = await startMockProvider();
    // Pre-populate 3 providers so the UI shows 3 rows initially
    await setupProviders('http://127.0.0.1:4317', mock.baseUrl);
  });

  test.afterAll(async () => {
    await new Promise(resolve => mock.server.close(resolve));
  });

  test.beforeEach(async ({ page }) => {
    // Ensure providers are configured for tests that need them
    const baseUrl = 'http://127.0.0.1:4317';
    try {
      // Navigate to the base URL first to establish the session
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      const actualToken = await page.evaluate(async () => {
        const response = await fetch('/');
        const html = await response.text();
        const tokenMatch = html.match(/<meta name="council-token" content="([^"]*)"/);
        return tokenMatch ? tokenMatch[1] : '';
      });
      
      if (!actualToken) {
        console.log('[beforeEach] No token found in HTML');
        return;
      }
      
      const providersData = await page.evaluate(async ({ baseUrl, token }) => {
        const response = await fetch(`${baseUrl}/api/providers`, {
          headers: { 'x-council-token': token }
        });
        return response.json();
      }, { baseUrl, token: actualToken });
      
      const existingProviders = providersData.providers || [];
      
      // Check if providers have secrets (are configured)
      const configuredCount = existingProviders.filter(p => p.configured).length;
      console.log('[beforeEach] Configured providers:', configuredCount, 'out of', existingProviders.length);
      
      if (configuredCount < 3) {
        // Re-create providers with secrets
        for (const provider of existingProviders) {
          await page.evaluate(async ({ baseUrl, token, providerId }) => {
            await fetch(`${baseUrl}/api/providers/${providerId}/config`, {
              method: 'DELETE',
              headers: { 'x-council-token': token }
            });
          }, { baseUrl, token: actualToken, providerId: provider.id });
        }
        await setupProviders('http://127.0.0.1:4317', mock.baseUrl);
        console.log('[beforeEach] Re-created providers with secrets');
      } else {
        console.log('[beforeEach] Providers already configured');
      }
    } catch (error) {
      console.error('[beforeEach] Error:', error.message);
      throw error;
    }
  });

  test('loads, configures providers, tests keys, and preserves controls', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#health')).toHaveText('Local service ready');
    await expect(page.locator('.provider-row')).toHaveCount(3);
    await expect(page.locator('#start')).toBeEnabled();
    await expect(page.locator('#stop')).toBeDisabled();
    await expect(page.locator('#copy-answer')).toBeDisabled();
    await expect(page.locator('#copy-handoff')).toBeDisabled();
    await expect(page.locator('#download-markdown')).toBeDisabled();
    await expect(page.locator('#download-html')).toBeDisabled();
    await expect(page.locator('#download-text')).toBeDisabled();
    await expect(page.locator('#print-pdf')).toBeDisabled();
    await expect(page.locator('#download-pdf')).toBeDisabled();
    await expect(page.locator('#export')).toBeDisabled();

    // Add 7 more providers to reach the limit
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
  });

  test('runs, cancels, completes, exports, copies, downloads, and opens sessions', async ({ page }) => {
    const consoleMessages = [];
    page.on('console', msg => consoleMessages.push(msg.text()));
    page.on('pageerror', error => consoleMessages.push('ERROR: ' + error.message));

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.locator('#task')).toBeVisible({ timeout: 30000 });
    console.log('Console messages:', consoleMessages);
    await page.locator('#task').fill('Plan a reliable local-first application.');
    await page.locator('#depth').selectOption('2');
    await page.locator('#mode').selectOption('answer');
    await page.locator('#runtime').fill('30');

    mock.setDelay(10);
    const token = await page.locator('meta[name="council-token"]').getAttribute('content');
    console.log('About to click start button, start button enabled:', await page.locator('#start').isEnabled());
    console.log('Start button visible:', await page.locator('#start').isVisible());

    // Debug: check provider state before clicking
    const providersDebug = await page.evaluate(async ({ token }) => {
      const response = await fetch('/api/providers', {
        headers: { 'x-council-token': token }
      });
      const data = await response.json();
      return { providers: data.providers, count: data.providers?.length };
    }, { token });
    console.log('Providers state:', JSON.stringify(providersDebug, null, 2));

    await page.locator('#start').click({ timeout: 10000 });
    console.log('Start button clicked');
    await expect(page.locator('#stop')).toBeEnabled({ timeout: 30000 });
    console.log('Stop button enabled');
    // Wait for the pause button to be enabled (indicating job is running)
    await expect(page.locator('#pause')).toBeEnabled({ timeout: 30000 });
    console.log('Pause button enabled');
    // Wait a bit more for the backend job status to update to 'running'
    await page.waitForTimeout(2000);
    await page.locator('#pause').click();
    await expect(page.locator('#resume')).toBeEnabled({ timeout: 30000 });
    console.log('Resume button enabled');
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
  });

  test('enforces provider and job API validation', async ({ page }) => {
    await page.goto('/');
    const token = await page.locator('meta[name="council-token"]').getAttribute('content');
    expect(token).toBeTruthy();
    expect(token.length).toBeGreaterThan(0);

    // Test 1: Legitimate browser-originated provider save with valid token succeeds
    // First create provider config, then set secret
    const validSave = await page.evaluate(async ({ token }) => {
      const crypto = require('node:crypto');
      const providerId = crypto.randomUUID();

      // First create provider config
      const configResponse = await fetch(`/api/providers/${providerId}/config`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({
          providerType: 'custom',
          modelId: 'test-model',
          baseUrl: 'http://localhost:1234/v1'
        })
      });

      if (!configResponse.ok) {
        const text = await configResponse.text();
        return { status: configResponse.status, body: await configResponse.json(), error: text };
      }

      // Then set the secret/key
      const secretResponse = await fetch(`/api/providers/${providerId}/secret`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({ key: 'test-key-' + Date.now() })
      });

      return { status: secretResponse.status, body: await secretResponse.json() };
    }, { token });
    expect(validSave.status).toBe(200);
    expect(validSave.body.configured).toBe(true);

    // Test 2: Missing token is rejected
    const missingToken = await page.evaluate(async () => {
      const crypto = require('node:crypto');
      const providerId = crypto.randomUUID();
      const response = await fetch(`/api/providers/${providerId}/config`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          providerType: 'custom',
          modelId: 'test-model',
          baseUrl: 'http://localhost:1234/v1'
        })
      });
      return { status: response.status, body: await response.json() };
    });
    expect(missingToken.status).toBe(403);
    expect(missingToken.body.error.code).toBe('INVALID_REQUEST_TOKEN');

    // Test 3: Incorrect token is rejected
    const invalidToken = await page.evaluate(async ({ token }) => {
      const crypto = require('node:crypto');
      const providerId = crypto.randomUUID();
      const response = await fetch(`/api/providers/${providerId}/config`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token + '-invalid'
        },
        body: JSON.stringify({
          providerType: 'custom',
          modelId: 'test-model',
          baseUrl: 'http://localhost:1234/v1'
        })
      });
      return { status: response.status, body: await response.json() };
    }, { token: token + '-invalid' });
    expect(invalidToken.status).toBe(401);
    expect(invalidToken.body.error.code).toBe('UNAUTHORIZED');

    // Test 4: Valid token works for PUT (update) operations
    const validUpdate = await page.evaluate(async ({ token }) => {
      const crypto = require('node:crypto');
      const providerId = crypto.randomUUID();

      // First create a provider
      const configResponse = await fetch(`/api/providers/${providerId}/config`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-council-token': token
        },
        body: JSON.stringify({
          providerType: 'custom',
          modelId: 'test-model-update',
          baseUrl: 'http://localhost:1234/v1'
        })
      });
      if (!configResponse.ok) {
        const text = await configResponse.text();
        return { status: configResponse.status, error: text };
      }

      // Now update it
      const updateResponse = await fetch(`/api/providers/${providerId}/config`, {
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