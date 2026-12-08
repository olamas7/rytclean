export const reportSections = {
    'enumeration-review': { label: 'Enumeration Review', description: 'Review today’s customer updates and subscription bin totals.' },
    'enumeration-activity': { label: 'Enumeration Activity', description: 'See each registration and edit, when it happened, and who made it.' },
    'observed-bins': { label: 'Observed Bins', description: 'See recorded bin counts and totals across customers.' },
    'bin-rate-review': { label: 'Bin Rate Review', description: 'Compare monthly amounts on file with the Standard Plan estimate.' },
    'customer-notes': { label: 'Customer Notes', description: 'Find saved bin, rate and other observations.' },
    'review-client': { label: 'Review Client', parent: 'enumeration-review' }
};

export const reportNavigation = { sections: reportSections, rootLabel: 'Reports', contextKeys: ['activity', 'tab'] };

export const observedBinsNavigation = {
    sections: {
        details: { label: 'Customer Details', contextKeys: ['customer'] },
        edit: { label: 'Edit Customer' },
        account: { label: 'Customer Account', parent: 'details' }
    },
    rootLabel: 'Observed Bins',
    parameter: 'observedCustomer',
    contextKeys: ['customer']
};

const oldTabs = {
    review: 'enumeration-review',
    activity: 'enumeration-activity',
    'observed-bins': 'observed-bins',
    'bin-rate-review': 'bin-rate-review',
    'customer-notes': 'customer-notes'
};

export function legacyReportSearch(search) {
    const params = new URLSearchParams(search);
    const view = params.get('view');
    const tab = params.get('tab');
    const replacement = view === 'client' ? 'review-client' : !view && Object.hasOwn(oldTabs, tab) ? oldTabs[tab] : '';
    if (!replacement) return null;
    params.set('view', replacement);
    params.delete('tab');
    if (replacement !== 'review-client') params.delete('activity');
    return `?${params}`;
}
