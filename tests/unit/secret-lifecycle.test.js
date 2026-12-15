const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../../backend/storage/database.js');
const { ProviderManager } = require('../../backend/providers/provider-manager.js');
const { setSecret, getSecret, removeSecret } = require('../../backend/security/secrets.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('secret lifecycle: create provider, save secret, read back, verify configured', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-secret-test-'));
  const dbPath = path.join(dir, 'council.db');
  const secretFile = path.join(dir, 'providers.local.json');
  
  const db = openDatabase(dir);
  const providerManager = new ProviderManager({ db, secretFile });
  
  try {
    // 1. Create a provider
    const providerId = await providerManager.upsertConfig({
      providerType: 'custom',
      displayName: 'Test Provider',
      modelId: 'test-model',
      baseUrl: 'http://localhost:1234/v1',
    });
    
    // Verify provider created
    const profile = await providerManager.db.get('SELECT * FROM provider_profiles WHERE id=?', providerId);
    assert.ok(profile, 'Provider should exist');
    assert.equal(profile.secret_reference, null, 'secret_reference should be null initially');
    
    // 2. Save a secret
    await providerManager.setSecret(providerId, 'test-secret-key-12345678');
    
    // 3. Read provider back and verify secret_reference is set
    const profileAfterSecret = await providerManager.db.get('SELECT * FROM provider_profiles WHERE id=?', providerId);
    assert.ok(profileAfterSecret.secret_reference, 'secret_reference should be set after setting secret');
    assert.ok(profileAfterSecret.secret_reference.length > 0, 'secret_reference should not be empty');
    
    // 4. Verify getSecret can retrieve the secret
    const secretRow = await providerManager.db.get('SELECT secret FROM provider_secrets WHERE reference=?', profileAfterSecret.secret_reference);
    assert.ok(secretRow, 'Secret should be retrievable from database');
    assert.ok(secretRow.secret.startsWith('test-secret-key-'), 'Secret should start with test-secret-key-');
    
    // 5. Verify provider is configured
    const providersList = await providerManager.list();
    const createdProvider = providersList.find(p => p.id === providerId);
    assert.ok(createdProvider, 'Provider should be in list');
    assert.equal(createdProvider.configured, true, 'Provider should be configured');
    
    // 6. Test that missing secret results in configured=false
    const providerId2 = await providerManager.upsertConfig({
      providerType: 'custom',
      displayName: 'Test Provider 2',
      modelId: 'test-model-2',
      baseUrl: 'http://localhost:1234/v1',
    });
    
    const providersList2 = await providerManager.list();
    const provider2 = providersList2.find(p => p.id === providerId2);
    assert.equal(provider2.configured, false, 'Provider without secret should not be configured');
    
    // 7. Test removing secret
    await providerManager.removeSecret(providerId);
    const providersAfterRemove = await providerManager.list();
    const providerAfterRemove = providersAfterRemove.find(p => p.id === providerId);
    assert.equal(providerAfterRemove.configured, false, 'Provider should not be configured after removing secret');
    
    // Cleanup
    providerManager.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    providerManager.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
});