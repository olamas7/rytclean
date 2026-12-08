// Keep both old text fields visible until staff explicitly replace them with one.
export const customerAddressText = (customer) => [...new Set([customer?.address, customer?.locationDescription]
    .map((value) => (value || '').trim()).filter(Boolean))].join('\n');
