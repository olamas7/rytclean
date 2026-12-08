import { AccountBalanceWallet, AdminPanelSettings, BusinessCenter, LocalShipping, Person, SupportAgent } from '@mui/icons-material';
import { workspaceRoutes } from 'constants/appRoutes';

const workspaceItem = (id, title, key, icon) => ({
    id, title, type: 'item', url: workspaceRoutes[key], icon, breadcrumbs: false
});

export const appMenuGroups = [
    { id: 'customer-portal-group', title: 'Customer Portal', type: 'group', children: [
        workspaceItem('customer-workspace', 'Customer Menu', 'customer', Person)
    ] },
    { id: 'management-portal-group', title: 'Management Portal', type: 'group', children: [
        workspaceItem('management-manager', 'Manager', 'manager', BusinessCenter),
        workspaceItem('management-driver', 'Supervisor / Driver', 'driver', LocalShipping),
        workspaceItem('management-accountant', 'Accountant', 'accountant', AccountBalanceWallet),
        workspaceItem('management-support', 'Support', 'support', SupportAgent)
    ] },
    { id: 'admin-portal-group', title: 'Administration', type: 'group', children: [
        workspaceItem('admin-workspace', 'Admin', 'admin', AdminPanelSettings)
    ] }
];
