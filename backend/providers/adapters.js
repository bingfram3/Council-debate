const PROVIDER_PRESETS = {
  openai: { type: 'openai', displayName: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  anthropic: { type: 'anthropic', displayName: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' },
  gemini: { type: 'gemini', displayName: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' },
  openrouter: { type: 'openai', displayName: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-flash' },
  groq: { type: 'openai', displayName: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  deepseek: { type: 'openai', displayName: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  mistral: { type: 'openai', displayName: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-large-latest' },
  xai: { type: 'openai', displayName: 'xAI', baseUrl: 'https://api.x.ai/v1', model: 'grok-3' },
  perplexity: { type: 'openai', displayName: 'Perplexity', baseUrl: 'https://api.perplexity.ai', model: 'sonar-pro' },
  custom: { type: 'openai', displayName: 'Custom OpenAI-compatible', baseUrl: '', model: '' }
};

function normalizeError(status, message, provider) {
  if (status === 401 || status === 403) return Object.assign(new Error('Authentication failed.'), { code: 'AUTHENTICATION', retryable: false, provider });
  if (status === 429) return Object.assign(new Error('Provider quota or rate limit reached.'), { code: 'RATE_LIMIT', retryable: true, provider });
  if (status >= 500) return Object.assign(new Error('Provider outage.'), { code: 'PROVIDER_OUTAGE', retryable: true, provider });
  if (status === 400 || status === 404 || status === 422) return Object.assign(new Error('Invalid provider request.'), { code: 'INVALID_REQUEST', retryable: false, provider });
  return Object.assign(new Error(message || 'Provider request failed.'), { code: 'PROVIDER_ERROR', retryable: false, provider });
}

async function fetchJson(url, options, timeoutMs = 45000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw Object.assign(new Error('Provider returned malformed JSON.'), { code: 'INVALID_RESPONSE', retryable: false });
    }
    if (!response.ok) {
      const message = json.error?.message || json.error || text.slice(0, 160);
      throw normalizeError(response.status, message, options.providerName || 'provider');
    }
    return json;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw Object.assign(new Error('Provider request timed out.'), { code: 'TIMEOUT', retryable: true });
    }
    if (error.code) throw error;
    throw Object.assign(new Error('Provider network failure.'), { code: 'NETWORK', retryable: true, cause: error });
  } finally {
    clearTimeout(timeout);
  }
}

async function openAICompatible(profile, key, request) {
  const base = (profile.baseUrl || profile.base_url || '').replace(/\/$/, '');
  const json = await fetchJson(`${base}/chat/completions`, {
    providerName: profile.display_name,
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: (profile.modelId || profile.model_id) + (
        request.search &&
        base.includes('openrouter.ai') &&
        !(profile.modelId || profile.model_id).endsWith(':online')
          ? ':online'
          : ''
      ),
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user }
      ],
      temperature: request.temperature ?? 0.3
    })
  }, request.timeoutMs);
  const text = json.choices?.[0]?.message?.content;
  if (typeof text !== 'string') {
    throw Object.assign(new Error('Provider response did not contain text.'), { code: 'INVALID_RESPONSE', retryable: false });
  }
  return {
    text,
    finishReason: json.choices?.[0]?.finish_reason || null,
    usage: json.usage || null,
    raw: json
  };
}

async function anthropic(profile, key, request) {
  const base = (profile.baseUrl || profile.base_url || '').replace(/\/$/, '');
  const json = await fetchJson(`${base}/messages`, {
    providerName: profile.display_name,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({
      model: profile.modelId || profile.model_id,
      max_tokens: request.maxTokens || 4000,
      system: request.system,
      messages: [{ role: 'user', content: request.user }],
      ...(request.search ? {
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 4 }]
      } : {})
    })
  }, request.timeoutMs);
  const text = Array.isArray(json.content)
    ? json.content.filter(block => block.type === 'text').map(block => block.text).join('')
    : null;
  if (typeof text !== 'string') {
    throw Object.assign(new Error('Provider response did not contain text.'), { code: 'INVALID_RESPONSE', retryable: false });
  }
  return {
    text,
    finishReason: json.stop_reason || null,
    usage: json.usage || null,
    raw: json
  };
}

async function gemini(profile, key, request) {
  const base = (profile.baseUrl || profile.base_url || '').replace(/\/$/, '');
  const model = encodeURIComponent(profile.modelId || profile.model_id);
  const json = await fetchJson(`${base}/models/${model}:generateContent`, {
    providerName: profile.display_name,
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [{ role: 'user', parts: [{ text: request.user }] }],
      generationConfig: { temperature: request.temperature ?? 0.3 },
      ...(request.search ? { tools: [{ google_search: {} }] } : {})
    })
  }, request.timeoutMs);
  const parts = json.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts) ? parts.map(part => part.text || '').join('') : null;
  if (typeof text !== 'string') {
    throw Object.assign(new Error('Provider response did not contain text.'), { code: 'INVALID_RESPONSE', retryable: false });
  }
  return {
    text,
    finishReason: json.candidates?.[0]?.finishReason || null,
    usage: json.usageMetadata || null,
    raw: json
  };
}

const ADAPTERS = { openai: openAICompatible, anthropic, gemini };

function providerPreset(providerType) {
  return PROVIDER_PRESETS[providerType] || null;
}

module.exports = { PROVIDER_PRESETS, ADAPTERS, providerPreset, normalizeError };
