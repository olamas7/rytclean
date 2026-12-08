const STANDARD_PLAN_CODE = 'RYT-STANDARD-BINS';
const quantityHundredths = (value) => {
  if (!['number', 'string'].includes(typeof value)) return null;
  const match = /^([0-9]{1,4})(?:\.([0-9]{1,2}))?$/.exec(String(value));
  if (!match) return null;
  const amount = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return amount >= 100 && amount <= 999900 ? amount : null;
};
const standardQuantity = (value) => quantityHundredths(value) !== null;
const standardEstimateCents = (perBinCents, hundredths) => Number((BigInt(perBinCents) * BigInt(hundredths) + 50n) / 100n);
module.exports = { STANDARD_PLAN_CODE, standardQuantity, quantityHundredths, standardEstimateCents };
