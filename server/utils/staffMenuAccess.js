const ids = new Set([
  'admin-customers', 'manager-billing', 'manager-plan-requests', 'manager-sms', 'admin-pickups', 'admin-assignments',
  'admin-routes', 'admin-complaints', 'admin-reports', 'manager-field-operations', 'admin-settings',
  'driver-assigned-pickups', 'driver-pickup-detail', 'driver-route', 'driver-monitoring', 'driver-oversight', 'driver-tally',
  'accountant-payments', 'accountant-invoices', 'accountant-fuel', 'accountant-reports', 'accountant-tally',
  'support-field', 'support-tickets', 'support-issue-detail', 'support-reports', 'admin-users', 'admin-configuration'
]);
const adminRoles = ['Admin', 'Super Admin'];
const fieldRoles = [...adminRoles, 'Manager', 'Staff', 'Support'];
const eligible = (id, role) => ids.has(id)
  && (id !== 'accountant-tally' || [...adminRoles, 'Manager', 'Accountant'].includes(role))
  && (id !== 'manager-field-operations' || [...adminRoles, 'Manager'].includes(role))
  && (id !== 'support-field' || fieldRoles.includes(role));
const parseMenuAccess = (value) => {
  if (value == null) return null; // Existing accounts are unchanged until configured.
  try {
    const list = Array.isArray(value) ? value : JSON.parse(value);
    return Array.isArray(list) ? list.filter((id) => ids.has(id)) : [];
  } catch { return []; }
};
function effectiveMenuAccess(value, role) {
  if (role === 'Customer' || role === 'Super Admin') return null;
  const list = parseMenuAccess(value);
  if (list === null) return null;
  return [...new Set([...list.filter((id) => eligible(id, role)), ...(adminRoles.includes(role) ? ['admin-users'] : [])])];
}
function validateMenuAccess(input, role) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.length > ids.size || input.some((id) => !eligible(id, role))) {
    throw Object.assign(new Error('Select valid menu cards for this user role.'), { status: 400 });
  }
  const selected = effectiveMenuAccess(input, role);
  return selected === null ? null : JSON.stringify(selected);
}
function canRecordBinPickup(role, value) {
  if (![...fieldRoles, 'Accountant', 'Driver', 'Supervisor'].includes(role)) return false;
  if (role === 'Super Admin') return true;
  const access = effectiveMenuAccess(value, role);
  return access === null ? ['Driver', 'Supervisor'].includes(role) : access.includes('driver-tally');
}
module.exports = { effectiveMenuAccess, validateMenuAccess, canRecordBinPickup };
