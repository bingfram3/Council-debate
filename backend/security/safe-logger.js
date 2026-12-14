const SECRET_PATTERNS = [
  /(?:api[_-]?key|authorization|x-api-key|x-goog-api-key|secret|token)\s*[:=]\s*(?:Bearer\s+)?[A-Za-z0-9._-]+/gi,
  /\b(?:sk-|ghp_|gho_|github_pat_|Bearer\s+)[A-Za-z0-9_-]{8,}\b/g
];

function redact(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, '[REDACTED]');
  }
  return text.slice(0, 4000);
}

function safeError(error) {
  return {
    code: error?.code || 'INTERNAL_ERROR',
    message: redact(error?.message || 'Unexpected error')
  };
}

function safeLogError(error) {
  process.stderr.write(`${JSON.stringify(safeError(error))}\n`);
}

module.exports = { redact, safeError, safeLogError };
