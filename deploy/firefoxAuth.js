const { createHmac, randomUUID } = require('node:crypto');

module.exports = function getFirefoxToken(key, secret) {
  if (!key || !secret) throw new Error('Missing Firefox API credentials');
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = { iss: key, jti: randomUUID(), iat: issuedAt, exp: issuedAt + 60 };
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const data = `${header}.${payload}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
};
