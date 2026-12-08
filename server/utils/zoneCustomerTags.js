const abbreviationError = 'Enter a zone abbreviation of 1–8 letters or digits, starting with a letter (for example, PP or TM4).';
const normalizeAbbreviation = (value) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^[A-Za-z][A-Za-z0-9]{0,7}$/.test(text) ? text.toUpperCase() : null;
};
const publicTag = (value) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^[1-9]\d{4}$/.test(text) || (/^[A-Za-z][A-Za-z0-9]{0,7}\d{3}$/.test(text) && !text.endsWith('000'))
    ? text.toUpperCase() : null;
};
const legacyPublicTag = (tag) => /^[1-9]\d{4}$/.test(tag);
const publicTagError = 'Enter your customer tag ID (for example, TM4002 or an existing five-digit ID).';
const duplicateAbbreviation = (error) => error?.code === 'ER_DUP_ENTRY' && String(error.sqlMessage || error.message).includes('uq_zone_abbreviation');

module.exports = { normalizeAbbreviation, abbreviationError, duplicateAbbreviation, publicTag, legacyPublicTag, publicTagError };
