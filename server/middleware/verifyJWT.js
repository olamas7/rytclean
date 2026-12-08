const { sessionScope, verify } = require('../utils/sessionTokens');

module.exports = (req, res, next) => {
  const token = req.headers['x-access-token'];
  if (!token) return res.status(401).json({ auth: false, message: 'A token is required for authentication' });
  try {
    req.user = verify(token, sessionScope);
  } catch (error) {
    return res.status(error.status || 401).json({ auth: false, message: error.status ? error.message : 'Your session is invalid or has expired. Sign in again.' });
  }
  return next();
};
