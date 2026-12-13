const TALLY_RATE_CENTS = 3000;
function tallyQuantity(value) {
  return ['string', 'number'].includes(typeof value) && /^[1-9]\d{0,3}$/.test(String(value)) ? Number(value) : null;
}
module.exports = { TALLY_RATE_CENTS, tallyQuantity };
