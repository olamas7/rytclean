const { runQuery, withTransaction } = require('../db');
const { fail, audit, rebalance, today } = require('./billingAccounts');

const reviewRoles = ['Manager', 'Accountant'];
const financialRoles = [...reviewRoles, 'Admin', 'Super Admin'];
const query = async (sql, params) => { const [error, rows] = await runQuery(sql, params); if (error) throw error; return rows; };
const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,17}$/.test(id);
const note = (value, message) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 500) throw fail(message);
  return text;
};

async function checkRole(connection, actor, roles) {
  const [[user]] = await connection.query('SELECT role, status FROM users WHERE id = ? FOR UPDATE', [actor]);
  if (Number(user?.status) !== 1 || !roles.includes(user.role)) throw fail('You do not have permission to perform this payment correction action.', 403);
}

async function lockAccounts(connection, sourceId, destinationId) {
  if (sourceId === destinationId) throw fail('Choose a different customer from the original payment.');
  const customers = new Map();
  // Other ledger writers lock the customer before touching payment/ledger rows.
  for (const id of [sourceId, destinationId].sort((a, b) => a - b)) {
    const [[customer]] = await connection.query('SELECT id, customer_code, status FROM customers WHERE id = ? FOR UPDATE', [id]);
    if (!customer) throw fail('A customer account could not be found.', 404);
    customers.set(id, customer);
  }
  return customers;
}

function requireActive(customer) {
  if (customer.status !== 'active') throw fail('The intended customer must have an active account.', 409);
}

async function lockEligiblePayment(connection, gatewayId, sourceId) {
  const [[gateway]] = await connection.query('SELECT * FROM gateway_payments WHERE id = ? FOR UPDATE', [gatewayId]);
  if (!gateway || gateway.customer_id !== sourceId || gateway.status !== 'success' || gateway.environment !== 'live' || !gateway.ledger_id) {
    throw fail('Only verified live Paystack payments already posted to the ledger can be corrected.', 409);
  }
  const [[entry]] = await connection.query('SELECT * FROM account_ledger WHERE id = ? FOR UPDATE', [gateway.ledger_id]);
  const [[reversal]] = await connection.query('SELECT id FROM account_ledger WHERE reverses_entry_id = ? FOR UPDATE', [gateway.ledger_id]);
  const amount = Number(gateway.amount_cents);
  if (!entry || entry.customer_id !== sourceId || entry.entry_type !== 'payment' || entry.payment_source !== 'paystack' ||
      entry.payment_reference !== gateway.reference || Number(entry.credit_cents) !== amount || Number(entry.debit_cents) !== 0 ||
      !Number.isSafeInteger(amount) || amount <= 0 || reversal) {
    throw fail('This payment was already reversed or moved, or its ledger entry does not match the verified transaction.', 409);
  }
  return { gateway, amount };
}

async function listCorrections() {
  const rows = await query(`SELECT q.id, q.status, q.confirmation_note AS confirmationNote, q.rejection_reason AS rejectionReason,
    g.reference, g.amount_cents AS amountCents, CAST(g.ledger_id AS CHAR) AS originalLedgerId, CAST(q.replacement_id AS CHAR) AS replacementId,
    s.customer_code AS sourceCode, UPPER(s.full_name) AS sourceName, d.customer_code AS destinationCode, UPPER(d.full_name) AS destinationName,
    requester.fullname AS requestedBy, reviewer.fullname AS reviewedBy,
    DATE_FORMAT(q.requested_at, '%Y-%m-%d') AS requestedOn, DATE_FORMAT(q.reviewed_at, '%Y-%m-%d') AS reviewedOn
    FROM payment_corrections q JOIN gateway_payments g ON g.id = q.gateway_id JOIN customers s ON s.id = g.customer_id
    JOIN customers d ON d.id = q.destination_id LEFT JOIN users requester ON requester.id = q.requested_by
    LEFT JOIN users reviewer ON reviewer.id = q.reviewed_by ORDER BY q.id DESC`);
  return rows.map((row) => ({ ...row, id: String(row.id), amountCents: Number(row.amountCents) }));
}

async function requestCorrection(gatewayId, input, actor) {
  if (!validId(gatewayId)) throw fail('Select a valid Paystack transaction.');
  const destinationCode = typeof input.destinationCode === 'string' ? input.destinationCode.trim().toUpperCase() : '';
  if (!destinationCode || destinationCode.length > 60) throw fail('Enter the intended customer’s tag ID.');
  if (input.confirmedByPhone !== true) throw fail('Confirm that you called the payer to verify the intended customer.');
  const confirmationNote = note(input.note, 'Record how the payer confirmed the intended customer (up to 500 characters).');
  const [source] = await query('SELECT customer_id FROM gateway_payments WHERE id = ?', [gatewayId]);
  if (!source) throw fail('Paystack transaction not found.', 404);
  const [destination] = await query('SELECT id FROM customers WHERE customer_code = ?', [destinationCode]);
  if (!destination) throw fail('The intended customer tag was not found.', 404);
  return withTransaction(async (connection) => {
    await checkRole(connection, actor, financialRoles);
    const customers = await lockAccounts(connection, source.customer_id, destination.id);
    requireActive(customers.get(destination.id));
    await lockEligiblePayment(connection, gatewayId, source.customer_id);
    const [[open]] = await connection.query('SELECT id, destination_id, confirmation_note FROM payment_corrections WHERE open_gateway_id = ? FOR UPDATE', [gatewayId]);
    if (open) {
      if (open.destination_id === destination.id && open.confirmation_note === confirmationNote) return { id: String(open.id), repeated: true };
      throw fail('A correction is already awaiting approval for this payment.', 409);
    }
    const [result] = await connection.query(`INSERT INTO payment_corrections (gateway_id, destination_id, confirmation_note, requested_by)
      VALUES (?, ?, ?, ?)`, [gatewayId, destination.id, confirmationNote, actor]);
    await audit(connection, actor, 'REQUEST_PAYMENT_CORRECTION', { correctionId: String(result.insertId), gatewayId,
      from: customers.get(source.customer_id).customer_code, to: customers.get(destination.id).customer_code });
    return { id: String(result.insertId), repeated: false };
  });
}

async function reviewCorrection(id, input, actor) {
  if (!validId(id) || !['approve', 'reject'].includes(input.decision)) throw fail('Select a valid correction and decision.');
  const approved = input.decision === 'approve';
  const reason = approved ? null : note(input.reason, 'Enter a rejection reason (up to 500 characters).');
  const [candidate] = await query(`SELECT g.customer_id, q.destination_id FROM payment_corrections q
    JOIN gateway_payments g ON g.id = q.gateway_id WHERE q.id = ?`, [id]);
  if (!candidate) throw fail('Payment correction not found.', 404);
  return withTransaction(async (connection) => {
    await checkRole(connection, actor, reviewRoles);
    // Lock the accounts before the correction row, in the same order as submission.
    const accounts = approved ? await lockAccounts(connection, candidate.customer_id, candidate.destination_id) : null;
    const [[correction]] = await connection.query('SELECT * FROM payment_corrections WHERE id = ? FOR UPDATE', [id]);
    const status = approved ? 'approved' : 'rejected';
    if (correction.status === status) return { status, repeated: true };
    if (correction.status !== 'pending') throw fail('This correction was already reviewed.', 409);
    let reversalId = null, replacementId = null;
    if (approved) {
      const { gateway, amount } = await lockEligiblePayment(connection, correction.gateway_id, candidate.customer_id);
      const from = accounts.get(candidate.customer_id), to = accounts.get(candidate.destination_id);
      requireActive(to);
      const date = today();
      const [reversal] = await connection.query(`INSERT INTO account_ledger
        (customer_id, entry_type, debit_cents, occurred_on, description, reverses_entry_id, request_key, created_by_user_id)
        VALUES (?, 'reversal', ?, ?, ?, ?, ?, ?)`,
      [from.id, amount, date, `Payment moved to the intended customer (correction #${id})`, gateway.ledger_id, `correction-${id}-reversal`, actor]);
      const [replacement] = await connection.query(`INSERT INTO account_ledger
        (customer_id, entry_type, credit_cents, occurred_on, description, payment_method, payment_reference, request_key, created_by_user_id, payment_source)
        VALUES (?, 'payment', ?, ?, ?, 'paystack', ?, ?, ?, 'paystack')`,
      [to.id, amount, date, `Verified Paystack credit reassigned (correction #${id})`, gateway.reference, `correction-${id}-credit`, actor]);
      reversalId = reversal.insertId;
      replacementId = replacement.insertId;
      await rebalance(connection, from.id);
      await rebalance(connection, to.id);
    }
    await connection.query(`UPDATE payment_corrections SET status = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(),
      rejection_reason = ?, reversal_id = ?, replacement_id = ? WHERE id = ?`, [status, actor, reason, reversalId, replacementId, id]);
    await audit(connection, actor, approved ? 'APPROVE_PAYMENT_CORRECTION' : 'REJECT_PAYMENT_CORRECTION', {
      correctionId: id, gatewayId: String(correction.gateway_id), reversalId, replacementId, reason
    });
    return { status, repeated: false };
  });
}

module.exports = { listCorrections, requestCorrection, reviewCorrection, reviewRoles };
