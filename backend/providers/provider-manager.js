const crypto = require('node:crypto');
const { ADAPTERS, PROVIDER_PRESETS, providerPreset } = require('./adapters');
const { getSecret, setSecret, removeSecret } = require('../security/secrets');

class ProviderManager {
  constructor({ db, secretFile }) {
    this.db = db;
    this.secretFile = secretFile;
    this.globalActive = 0;
    this.providerActive = new Map();
    this.globalQueue = [];
    this.providerQueues = new Map();
    this.globalLimit = 4;
    this.providerLimit = 2;
  }

  async withConcurrency(providerId, operation) {
    const providerActive = this.providerActive.get(providerId) || 0;
    if (this.globalActive < this.globalLimit && providerActive < this.providerLimit) {
      this.globalActive += 1;
      this.providerActive.set(providerId, providerActive + 1);
      try {
        return await operation();
      } finally {
        this.globalActive -= 1;
        this.providerActive.set(providerId, (this.providerActive.get(providerId) || 1) - 1);
        const globalNext = this.globalQueue.shift();
        if (globalNext) globalNext();
        const providerNext = this.providerQueues.get(providerId)?.shift();
        if (providerNext) providerNext();
      }
    }
    await new Promise(resolve => {
      this.globalQueue.push(resolve);
      const queue = this.providerQueues.get(providerId) || [];
      queue.push(resolve);
      this.providerQueues.set(providerId, queue);
    });
    return this.withConcurrency(providerId, operation);
  }

  async list() {
    const rows = await this.db.all(`
      SELECT id, provider_type, display_name, model_id, base_url,
             capability_snapshot_json, secret_reference, enabled,
             created_at, updated_at
      FROM provider_profiles ORDER BY created_at
    `);
    const results = [];
    for (const row of rows) {
      const matchingPreset = Object.entries(PROVIDER_PRESETS).find(([, preset]) =>
        preset.baseUrl && preset.baseUrl === row.base_url
      );
      const secretRef = row.secret_reference;
      const hasSecret = secretRef && await getSecret(this.db, null, secretRef);
      results.push({
        id: row.id,
        providerType: row.provider_type,
        presetId: matchingPreset?.[0] || 'custom',
        displayName: row.display_name,
        modelId: row.model_id,
        baseUrl: row.base_url,
        capabilitySnapshot: row.capability_snapshot_json ? JSON.parse(row.capability_snapshot_json) : {},
        configured: Boolean(secretRef && await getSecret(this.db, null, secretRef)),
        persisted: true,
        enabled: Boolean(row.enabled),
        createdAt: row.created_at,
        updatedAt: row.updated_at
      });
    }
    return results;
  }

  async upsertConfig({ id, providerType, displayName, modelId, baseUrl, capabilities }) {
    const preset = providerPreset(providerType);
    if (!preset) throw Object.assign(new Error('Unknown provider type.'), { code: 'INVALID_PROVIDER' });
    if (!modelId || typeof modelId !== 'string') throw new Error('modelId is required.');
    const normalizedBase = (baseUrl || preset.baseUrl || '').replace(/\/$/, '');
    if (providerType === 'custom' && !/^https?:\/\//.test(normalizedBase)) {
      throw new Error('Custom provider requires an HTTP(S) base URL.');
    }
    const now = new Date().toISOString();
    const profileId = id || crypto.randomUUID();
    const existing = await this.db.get('SELECT id FROM provider_profiles WHERE id = ?', profileId);
    const capabilitySnapshot = JSON.stringify(capabilities || {});
    if (existing) {
      await this.db.run(`
        UPDATE provider_profiles
        SET provider_type=?, display_name=?, model_id=?, base_url=?, capability_snapshot_json=?, updated_at=?
        WHERE id=?
      `, preset.type, displayName || preset.displayName, modelId, normalizedBase, capabilitySnapshot, now, profileId);
    } else {
      await this.db.run(`
        INSERT INTO provider_profiles
          (id, provider_type, display_name, model_id, base_url, capability_snapshot_json,
           secret_reference, enabled, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)
      `, profileId, preset.type, displayName || preset.displayName, modelId, normalizedBase, capabilitySnapshot, now, now);
    }
    return profileId;
  }

  async setSecret(id, key) {
    const profile = await this.db.get('SELECT id, secret_reference FROM provider_profiles WHERE id=?', id);
    if (!profile) throw Object.assign(new Error('Provider not found.'), { code: 'NOT_FOUND' });
    const reference = profile.secret_reference || `provider_${crypto.randomUUID().replace(/-/g, '')}`;
    await setSecret(this.db, this.secretFile, reference, key);
    if (!profile.secret_reference) {
      await this.db.run('UPDATE provider_profiles SET secret_reference=?, updated_at=? WHERE id=?', reference, new Date().toISOString(), id);
    }
  }

  async removeSecret(id) {
    const profile = await this.db.get('SELECT secret_reference FROM provider_profiles WHERE id=?', id);
    if (!profile) throw Object.assign(new Error('Provider not found.'), { code: 'NOT_FOUND' });
    if (profile.secret_reference) {
      await removeSecret(this.db, this.secretFile, profile.secret_reference);
      await this.db.run('UPDATE provider_profiles SET secret_reference=NULL, updated_at=? WHERE id=?', new Date().toISOString(), id);
    }
  }

  async removeConfig(id) {
    const profile = await this.db.get('SELECT secret_reference FROM provider_profiles WHERE id=?', id);
    if (!profile) throw Object.assign(new Error('Provider not found.'), { code: 'NOT_FOUND' });
    if (profile.secret_reference) {
      await removeSecret(this.db, this.secretFile, profile.secret_reference);
    }
    await this.db.run('DELETE FROM provider_profiles WHERE id=?', id);
  }

  async getProfile(id) {
    const row = await this.db.get(`
      SELECT id, provider_type, display_name, model_id, base_url,
             capability_snapshot_json, secret_reference, enabled
      FROM provider_profiles WHERE id=?
    `, id);
    if (!row) return null;
    const key = row.secret_reference ? await getSecret(this.db, null, row.secret_reference) : null;
    return {
      id: row.id,
      providerType: row.provider_type,
      displayName: row.display_name,
      modelId: row.model_id,
      baseUrl: row.base_url,
      capabilities: row.capability_snapshot_json ? JSON.parse(row.capability_snapshot_json) : {},
      key,
      enabled: Boolean(row.enabled)
    };
  }

  async call(id, request) {
    const profile = await this.getProfile(id);
    if (!profile || !profile.enabled) throw Object.assign(new Error('Provider is not configured.'), { code: 'NOT_CONFIGURED' });
    if (!profile.key) throw Object.assign(new Error('Provider key is missing.'), { code: 'NOT_CONFIGURED' });
    const adapter = ADAPTERS[profile.providerType];
    if (!adapter) throw Object.assign(new Error('Provider adapter is unavailable.'), { code: 'UNSUPPORTED_PROVIDER' });
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.withConcurrency(id, () => adapter(profile, profile.key, request));
      } catch (error) {
        lastError = error;
        if (!error.retryable || attempt === 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  async test(id) {
    const response = await this.call(id, {
      system: 'Reply with exactly OK.',
      user: 'OK',
      temperature: 0,
      timeoutMs: 20000
    });
    return { ok: true, model: (await this.getProfile(id)).modelId, response: response.text.slice(0, 40) };
  }

  presets() {
    return Object.entries(PROVIDER_PRESETS).map(([id, preset]) => ({
      id,
      type: preset.type,
      displayName: preset.displayName,
      defaultBaseUrl: preset.baseUrl,
      defaultModel: preset.model
    }));
  }
}

module.exports = { ProviderManager, PROVIDER_PRESETS };