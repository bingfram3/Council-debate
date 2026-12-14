const dns = require('node:dns').promises;
const net = require('node:net');

function privateIpv4(address) {
  const parts = address.split('.').map(Number);
  return (
    parts[0] === 0 ||
    parts[0] === 10 ||
    parts[0] === 127 ||
    (parts[0] === 169 && parts[1] === 254) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168) ||
    (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) ||
    parts[0] >= 224
  );
}

function privateIpv6(address) {
  const normalized = address.toLowerCase();
  return (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb') ||
    normalized.startsWith('ff')
  );
}

function assertSafeAddress(address) {
  if (net.isIPv4(address) && privateIpv4(address)) throw new Error('Private IPv4 destinations are blocked.');
  if (net.isIPv6(address) && privateIpv6(address)) throw new Error('Private IPv6 destinations are blocked.');
}

async function validateUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP(S) URLs are allowed.');
  if (url.username || url.password) throw new Error('URLs containing credentials are blocked.');
  const addresses = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length) throw new Error('URL host did not resolve.');
  for (const address of addresses) assertSafeAddress(address.address);
  return url;
}

async function safeFetch(rawUrl, options = {}) {
  const timeoutMs = Math.min(15000, Math.max(1000, options.timeoutMs || 10000));
  const maxBytes = Math.min(5_000_000, Math.max(1000, options.maxBytes || 1_000_000));
  let url = await validateUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response = await fetch(url, {
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'user-agent': 'Council-Personal-Edition/1.0' }
    });
    let redirects = 0;
    while (response.status >= 300 && response.status < 400) {
      redirects += 1;
      if (redirects > 5) throw new Error('Too many redirects.');
      const location = response.headers.get('location');
      if (!location) throw new Error('Redirect lacked a location.');
      url = await validateUrl(new URL(location, url).toString());
      response = await fetch(url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'user-agent': 'Council-Personal-Edition/1.0' }
      });
    }
    if (!response.ok) throw new Error(`Remote fetch failed with status ${response.status}.`);
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new Error('Remote response exceeded the size limit.');
      }
      chunks.push(value);
    }
    const buffer = Buffer.concat(chunks);
    return {
      url: url.toString(),
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      bytes: buffer.length,
      text: buffer.toString('utf8')
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { validateUrl, safeFetch, assertSafeAddress };
