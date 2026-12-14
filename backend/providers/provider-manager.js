const crypto = require('node:crypto');
const { ADAPTERS, PROVIDER_PRESETS, providerPreset } = require('./adapters');
const { getSecret } = require('../security/secrets');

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

  list() {
    return this.db.prepare(`
      SELECT id, provider_type, display_name, model_id, base_url,
             capability_snapshot_json, secret_reference, enabled,
             created_at, updated_at
      FROM provider_profiles ORDER BY created_at
    `).all().map(row => {
      const matchingPreset = Object.entries(PROVIDER_PRESETS).find(([, preset]) =>
        preset.baseUrl && preset.baseUrl === row.base_url
      );
      return {
        id: row.id,
        providerType: row.provider_type,
        presetId: matchingPreset?.[0] || 'custom',
        displayName: row.display_name,
        modelId: row.model_id,
        baseUrl: row.base_url,
        capabilitySnapshot: row.capability_snapshot_json ? JSON.parse(row.capability_snapshot_json) : {},
        configured: Boolean(row.secret_reference && getSecret(this.secretFile, row.secret_reference)),
        persisted: true,
        enabled: Boolean(row.enabled),
        createdAt: row.created_at,
        updatedAt: row.updated_at
      };
    });
  }

  upsertConfig({ id, providerType, displayName, modelId, baseUrl, capabilities }) {
    const preset = providerPreset(providerType);
    if (!preset) throw Object.assign(new Error('Unknown provider type.'), { code: 'INVALID_PROVIDER' });
    if (!modelId || typeof modelId !== 'string') throw new Error('modelId is required.');
    const normalizedBase = (baseUrl || preset.baseUrl || '').replace(/\/$/, '');
    if (providerType === 'custom' && !/^https?:\/\//.test(normalizedBase)) {
      throw new Error('Custom provider requires an HTTP(S) base URL.');
    }
    const now = new Date().toISOString();
    const profileId = id || crypto.randomUUID();
    const existing = this.db.prepare('SELECT id FROM provider_profiles WHERE id = ?').get(profileId);
    const capabilitySnapshot = JSON.stringify(capabilities || {});
    if (existing) {
      this.db.prepare(`
        UPDATE provider_profiles
        SET provider_type=?, display_name=?, model_id=?, base_url=?, capability_snapshot_json=?, updated_at=?
        WHERE id=?
      `).run(preset.type, displayName || preset.displayName, modelId, normalizedBase, capabilitySnapshot, now, profileId);
    } else {
      this.db.prepare(`
        INSERT INTO provider_profiles
          (id, provider_type, display_name, model_id, base_url, capability_snapshot_json,
           secret_reference, enabled, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)
      `).run(profileId, preset.type, displayName || preset.displayName, modelId, normalizedBase, capabilitySnapshot, now, now);
    }
    return profileId;
  }

  setSecret(id, key) {
    const profile = this.db.prepare('SELECT id, secret_reference FROM provider_profiles WHERE id=?').get(id);
    if (!profile) throw Object.assign(new Error('Provider not found.'), { code: 'NOT_FOUND' });
    const reference = profile.secret_reference || `provider_${crypto.randomUUID().replace(/-/g, '')}`;
    const { setSecret } = require('../security/secrets');
    setSecret(this.secretFile, reference, key);
    if (!profile.secret_reference) {
      this.db.prepare('UPDATE provider_profiles SET secret_reference=?, updated_at=? WHERE id=?')
        .run(reference, new Date().toISOString(), id);
    }
  }

  removeSecret(id) {
    const profile = this.db.prepare('SELECT secret_reference FROM provider_profiles WHERE id=?').get(id);
    if (!profile) throw Object.assign(new Error('Provider not found.'), { code: 'NOT_FOUND' });
    if (profile.secret_reference) {
      const { removeSecret } = require('../security/secrets');
      removeSecret(this.secretFile, profile.secret_reference);
      this.db.prepare('UPDATE provider_profiles SET secret_reference=NULL, updated_at=? WHERE id=?')
        .run(new Date().toISOString(), id);
    }
  }

  removeConfig(id) {
    const profile = this.db.prepare('SELECT secret_reference FROM provider_profiles WHERE id=?').get(id);
    if (!profile) throw Object.assign(new Error('Provider not found.'), { code: 'NOT_FOUND' });
    if (profile.secret_reference) {
      const { removeSecret } = require('../security/secrets');
      removeSecret(this.secretFile, profile.secret_reference);
    }
    this.db.prepare('DELETE FROM provider_profiles WHERE id=?').run(id);
  }

  getProfile(id) {
    const row = this.db.prepare(`
      SELECT id, provider_type, display_name, model_id, base_url,
             capability_snapshot_json, secret_reference, enabled
      FROM provider_profiles WHERE id=?
    `).get(id);
    if (!row) return null;
    const key = row.secret_reference ? getSecret(this.secretFile, row.secret_reference) : null;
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
    const profile = this.getProfile(id);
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
    return { ok: true, model: this.getProfile(id).modelId, response: response.text.slice(0, 40) };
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
