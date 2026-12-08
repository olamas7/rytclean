const express = require('express');
const verifyJWT = require('../middleware/verifyJWT');
const limit = require('../middleware/requestLimit');
const access = require('../services/customerAccess');
const portal = require('../services/customerPortal');
const router = express.Router();
const handle = (work) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try { res.json({ code: 1, data: await work(req) }); }
  catch (error) { res.status(error.code === 'ER_DUP_ENTRY' ? 409 : error.status || 500).json({ code: 2, message: error.code === 'ER_DUP_ENTRY' ? 'This account or request already exists. Refresh before retrying.' : error.status ? error.message : 'Unable to process this request. Please retry or contact the office.' }); }
};
router.post('/activation/code', limit(10, 600000), handle((req) => access.requestCode(req.body.customerId)));
router.post('/activation/verify', limit(30, 600000), handle((req) => access.verifyCode(req.body.challenge, req.body.code)));
router.post('/activation/password', limit(15, 600000), handle((req) => access.setPassword(req.body.setupToken, req.body.password, req.body.confirmPassword)));
router.use(verifyJWT);
router.get('/me', handle((req) => portal.summary(req.user)));
router.post('/me/plan-requests', handle((req) => portal.requestPlan(req.user, req.body)));
router.get('/plan-requests', handle((req) => portal.listRequests(req.user)));
router.get('/plan-requests/:id', handle((req) => portal.reviewDetail(req.user, req.params.id)));
router.post('/plan-requests/:id/review', handle((req) => portal.decide(req.user, req.params.id, req.body)));
module.exports = router;
