export const zoneAbbreviationPattern = /^[A-Z][A-Z0-9]{0,7}$/;
export const maxCustomerTagLength = 11;
export const validPublicCustomerTag = (value) => /^[1-9]\d{4}$/.test(value)
    || (/^[A-Z][A-Z0-9]{0,7}\d{3}$/.test(value) && !value.endsWith('000'));
