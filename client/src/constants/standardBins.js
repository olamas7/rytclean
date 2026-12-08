export const STANDARD_PLAN_CODE = 'RYT-STANDARD-BINS';
export const customerBinQuantity = (customer) => customer?.customPlanBinCount ?? customer?.planBinCount ?? null;
export const standardBinLabel = (customer) => {
    const bins = customerBinQuantity(customer);
    return bins == null ? 'Bin quantity not recorded' : `Standard · ${bins} ${Number(bins) === 1 ? 'bin' : 'bins'}`;
};
