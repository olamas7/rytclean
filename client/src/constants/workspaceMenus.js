import {
    AccountBalanceWallet, AdminPanelSettings, AssignmentTurnedIn, Dashboard, Engineering, Hub, Insights, LocalShipping,
    ManageAccounts, MonitorHeart, Payments, People, Person, Public, ReceiptLong, Route, Settings, Sms, Subscriptions,
    SupportAgent, Timeline
} from '@mui/icons-material';
import { appRoutes, workspaceRoutes } from './appRoutes';

const { admin, driver, accountant, supervisor } = appRoutes.management;
const customer = appRoutes.customer;
const tones = ['primary', 'info', 'success', 'secondary', 'warning'];
const card = (id, label, path, Icon, description, roles) => ({ id, label, path, Icon, description, roles });
const workspace = (key, title, cards) => ({
    key, title, path: workspaceRoutes[key],
    cards: cards.map((entry, index) => ({ ...entry, tone: tones[index % tones.length] }))
});

export const workspaceMenus = [
    workspace('customer', 'Customer Portal', [
        card('customer-dashboard', 'Dashboard', customer.dashboard, Dashboard, 'See your account and collection subscription at a glance.'),
        card('customer-subscription', 'Subscription', customer.subscription, Subscriptions, 'View your plan, rate and plan-change requests.'),
        card('customer-book-pickup', 'Book Pickup', customer.bookPickup, LocalShipping, 'Find out how to arrange a special collection.'),
        card('customer-tracking', 'Tracking', customer.tracking, Timeline, 'Find out how to check your collection schedule.'),
        card('customer-payments', 'Payments', customer.payments, Payments, 'View your balance, payments and receipts.'),
        card('customer-complaints', 'Complaints', customer.complaints, SupportAgent, 'Find help with customer collection issues.'),
        card('customer-profile', 'Profile', customer.profile, Person, 'View your registered contact and address details.')
    ]),
    workspace('manager', 'Manager', [
        card('admin-customers', 'Customer Management', admin.customers, People, 'Register, search and update customers or open the field workspace.'),
        card('manager-sms', 'SMS Notifications', admin.sms, Sms, 'Send approved announcements and review notification history.'),
        card('admin-pickups', 'Pickup Management', admin.pickups, AssignmentTurnedIn, 'View collection pickups and filter by status.'),
        card('admin-assignments', 'Driver Assignment', admin.assignments, Engineering, 'Manage driver profiles, vehicles and route assignments.'),
        card('admin-routes', 'Zones & Routes', admin.routes, Route, 'Configure service zones and collection routes.'),
        card('admin-complaints', 'Complaints Overview', admin.complaints, Hub, 'Record and resolve customer collection complaints.'),
        card('admin-reports', 'Reports', admin.reports, Insights, 'Review enumeration, bins, monthly rates and customer notes.'),
        card('manager-field-operations', 'Operations: Field Tracking', admin.fieldOperations, Public, 'See locations shared by enumerators in the field.',
            ['Admin', 'Super Admin', 'Manager']),
        card('admin-settings', 'Settings', admin.settings, AdminPanelSettings, 'Manage plan and billing settings.')
    ]),
    workspace('driver', 'Supervisor / Driver', [
        { ...card('driver-tally', 'Record Bin Pickup', driver.tally, AssignmentTurnedIn, 'Record bins actually emptied for Tally Billing.'),
            defaultRoles: ['Driver', 'Supervisor', 'Super Admin'] },
        card('driver-assigned-pickups', 'Assigned Pickups', driver.assignedPickups, AssignmentTurnedIn, 'Open your assigned pickups and customer stops.'),
        card('driver-pickup-detail', 'Pickup Detail', driver.pickupDetail, ReceiptLong, 'Review route details and collection evidence.'),
        card('driver-route', 'Route', driver.route, Route, 'Open your route and use foreground tracking.'),
        card('driver-monitoring', 'Monitoring', supervisor.monitoring, MonitorHeart, 'View driver and vehicle monitoring.'),
        card('driver-oversight', 'Pickup Oversight', supervisor.oversight, AssignmentTurnedIn, 'Review pickup oversight and evidence.')
    ]),
    workspace('accountant', 'Accountant', [
        card('accountant-tally', 'Tally Billing', accountant.tally, ReceiptLong, 'Review Tally switches and recorded collections.', ['Accountant', 'Manager', 'Admin', 'Super Admin']),
        card('manager-billing', 'Client Billing', accountant.billing, AccountBalanceWallet, 'Review client balances, bills, payments and corrections.'),
        card('manager-plan-requests', 'Plan Change Requests', accountant.planRequests, Subscriptions, 'Review requests for changes to customer plans.'),
        card('accountant-payments', 'Payments Management', accountant.payments, Payments, 'Review payment records and receipts.'),
        card('accountant-invoices', 'Invoices', accountant.invoices, ReceiptLong, 'Review customer bills.'),
        card('accountant-fuel', 'Fuel & Cheques', accountant.fuel, Payments, 'Record fuel issues and cheque details.'),
        card('accountant-reports', 'Financial Reports', accountant.reports, Insights, 'Preview the financial reports screen.')
    ]),
    workspace('admin', 'Admin', [
        card('admin-users', 'User Manager', admin.users, ManageAccounts, 'View and manage staff accounts.'),
        card('admin-configuration', 'Configuration', appRoutes.admin.configuration, Settings, 'Configure client categories, billing and SMS.')
    ])
];

// Keep the card IDs so moving the cards preserves per-user menu selections.
export const movedAccountantPanels = {
    '/management/manager/billing': 'manager-billing',
    '/management/manager/plan-requests': 'manager-plan-requests'
};

export function legacyWorkspaceDestination(location, workspace, card) {
    const params = new URLSearchParams(location.search);
    params.set('panel', card.id);
    return { pathname: workspace.path, search: `?${params}`, hash: location.hash };
}
