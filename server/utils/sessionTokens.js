const jwt = require('jsonwebtoken');
const { createHmac } = require('node:crypto');

const sessionScope = 'rytclean-session';
const changeScope = 'rytclean-password-change';
const secret = () => {
  if (!process.env.JWT_SECRET) throw Object.assign(new Error('Authentication is not configured.'), { status: 503 });
  return process.env.JWT_SECRET;
};
const credentialProof = (user) => createHmac('sha256', secret()).update(JSON.stringify(['password-change', user.id, user.role, user.password])).digest('hex');
const sign = (payload, expiresIn) => jwt.sign(payload, secret(), { algorithm: 'HS256', expiresIn });
const verify = (token, scope) => {
  const payload = jwt.verify(token, secret(), { algorithms: ['HS256'] });
  if (payload?.scope !== scope || !Number.isSafeInteger(payload.user_id) || payload.user_id <= 0) throw new Error('Invalid session type.');
  return payload;
};
const sessionToken = (user) => sign({ scope: sessionScope, user_id: user.id, username: user.username, fullname: user.fullname, role: user.role }, '24h');
const passwordChangeToken = (user) => sign({ scope: changeScope, user_id: user.id, proof: credentialProof(user) }, '10m');
module.exports = { sessionToken, passwordChangeToken, credentialProof, sessionScope, changeScope, verify };
