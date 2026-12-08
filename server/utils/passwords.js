const { randomBytes, scrypt, timingSafeEqual } = require('crypto');
const { promisify } = require('util');
const derive = promisify(scrypt);
const MAX_PASSWORD_LENGTH = 128;
const passwordLengthAllowed = (password, min = 6) => {
  if (typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH * 2) return false;
  const length = Array.from(password).length;
  return length >= min && length <= MAX_PASSWORD_LENGTH;
};
const passwordLengthMessage = 'Use a password of 6–128 characters.';
async function encodePassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt}$${key.toString('hex')}`;
}
async function hashPassword(password) {
  if (!passwordLengthAllowed(password)) throw Object.assign(new Error(passwordLengthMessage), { status: 400 });
  return encodePassword(password);
}
async function verifyPassword(password, stored) {
  if (!passwordLengthAllowed(password, 1) || typeof stored !== 'string' || !/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(stored)) return false;
  const [, salt, expected] = stored.split('$');
  const actual = await derive(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(actual, Buffer.from(expected, 'hex'));
}
module.exports = { hashPassword, verifyPassword, passwordLengthAllowed, passwordLengthMessage };
