const crypto = require('node:crypto');

function createAuth() {
  const validTokens = new Set();

  function hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  function generateToken() {
    const token = crypto.randomBytes(32).toString('hex');
    validTokens.add(hashToken(token));
    return token;
  }

  function validateToken(token) {
    if (!token) return false;
    return validTokens.has(hashToken(token));
  }

  function revokeToken(token) {
    if (!token) return false;
    return validTokens.delete(hashToken(token));
  }

  function revokeAll() {
    validTokens.clear();
  }

  return {
    generateToken,
    validateToken,
    revokeToken,
    revokeAll
  };
}

module.exports = { createAuth };