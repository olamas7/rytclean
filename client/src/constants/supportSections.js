import { appRoutes } from './appRoutes';

export const supportSections = {
    field: { label: 'Enumerators', description: 'Register or update customers, start a field shift, and see today’s work and bin totals.' },
    tickets: { label: 'Ticket Management', description: 'Record and resolve customer collection complaints.' },
    'issue-detail': { label: 'Customer Issue Detail', description: 'View a sample complaint timeline.' },
    reports: { label: 'Reports', description: 'View your own enumeration work and review feedback.' },
    'field-new': { label: 'New Customer', parent: 'field' },
    'field-edit': { label: 'Edit Customer', parent: 'field' },
    'ticket-new': { label: 'Record Collection Complaint', parent: 'tickets' }
};

export const supportNavigation = { sections: supportSections, rootLabel: 'Support', contextKeys: ['customer'] };

export const isRemovedSupportUserView = (view) => ['users', 'user-new', 'user-edit'].includes(view);

export function legacySupportDestination(location, section) {
    const params = new URLSearchParams(location.search);
    const previous = params.get('view');
    if (section === 'users' || (!section && isRemovedSupportUserView(previous))) {
        params.delete('view');
        params.delete('user');
    } else {
        params.set('view', section === 'tickets' && previous === 'new' ? 'ticket-new' : section);
    }
    return { pathname: appRoutes.management.support.dashboard, search: params.size ? `?${params}` : '', hash: location.hash };
}
