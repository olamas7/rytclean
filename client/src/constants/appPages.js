import { appRoutes, workspaceRoutes } from './appRoutes';
import { APP_NAME } from './branding';

export const customerPages = [
    { path: appRoutes.customer.dashboard, title: 'Customer Dashboard', section: 'Customer Portal' },
    { path: appRoutes.customer.subscription, title: 'My Subscription', section: 'Customer Portal' },
    { path: appRoutes.customer.bookPickup, title: 'Book Pickup', section: 'Customer Portal' },
    { path: appRoutes.customer.tracking, title: 'Pickup Tracking', section: 'Customer Portal' },
    { path: appRoutes.customer.payments, title: 'My Payments & Balance', section: 'Customer Portal' },
    { path: appRoutes.customer.complaints, title: 'Complaints / Support', section: 'Customer Portal' },
    { path: appRoutes.customer.profile, title: 'My Profile', section: 'Customer Portal' }
];

export const managementPages = [
    { path: appRoutes.management.admin.customers, title: 'Customer Management', section: 'Manager' },
    { path: appRoutes.management.accountant.billing, title: 'Client Billing', section: 'Accountant' },
    { path: appRoutes.management.admin.sms, title: 'SMS Notifications', section: 'Manager' },
    { path: appRoutes.management.admin.dashboard, title: 'Manager Dashboard', section: 'Manager' },
    { path: appRoutes.management.admin.settings, title: 'Settings', section: 'Manager' },
    { path: appRoutes.management.admin.pickups, title: 'Pickup Management', section: 'Manager' },
    { path: appRoutes.management.admin.assignments, title: 'Driver Assignment', section: 'Manager' },
    { path: appRoutes.management.admin.routes, title: 'Zones and Routes', section: 'Manager' },
    { path: appRoutes.management.admin.complaints, title: 'Complaints Overview', section: 'Manager' },
    { path: appRoutes.management.admin.reports, title: 'Reports', section: 'Manager' },
    { path: appRoutes.management.admin.enumeration, title: 'Enumeration Visits', section: 'Management' },
    { path: appRoutes.management.admin.enumerationReview, title: 'Enumeration Review', section: 'Manager' },
    { path: appRoutes.management.admin.fieldOperations, title: 'Operations: Field Tracking', section: 'Manager' },
    { path: appRoutes.management.driver.dashboard, title: 'Driver Dashboard', section: 'Driver' },
    { path: appRoutes.management.driver.assignedPickups, title: 'Assigned Pickups', section: 'Driver' },
    { path: appRoutes.management.driver.pickupDetail, title: 'Pickup Detail', section: 'Driver' },
    { path: appRoutes.management.driver.route, title: 'Route', section: 'Driver' },
    { path: appRoutes.management.driver.tally, title: 'Record Bin Pickup', section: 'Supervisor / Driver' },
    { path: appRoutes.management.accountant.dashboard, title: 'Accountant Dashboard', section: 'Accountant' },
    { path: appRoutes.management.accountant.payments, title: 'Payments Management', section: 'Accountant' },
    { path: appRoutes.management.accountant.invoices, title: 'Invoices', section: 'Accountant' },
    { path: appRoutes.management.accountant.fuel, title: 'Fuel & Cheques', section: 'Accountant' },
    { path: appRoutes.management.accountant.planRequests, title: 'Plan Change Requests', section: 'Accountant' },
    { path: appRoutes.management.accountant.tally, title: 'Tally Billing', section: 'Accountant' },
    { path: appRoutes.management.accountant.reports, title: 'Financial Reports', section: 'Accountant' },
    { path: appRoutes.management.support.dashboard, title: 'Support', section: 'Support' },
    { path: appRoutes.management.support.tickets, title: 'Ticket Management', section: 'Support' },
    { path: appRoutes.management.support.issueDetail, title: 'Customer Issue Detail', section: 'Support' },
    { path: appRoutes.management.supervisor.dashboard, title: 'Driver Dashboard & Monitoring', section: 'Driver' },
    { path: appRoutes.management.supervisor.monitoring, title: 'Driver Monitoring', section: 'Driver' },
    { path: appRoutes.management.supervisor.oversight, title: 'Pickup Oversight', section: 'Driver' }
];

export const adminPages = [
    { path: appRoutes.management.admin.users, title: 'User Manager', section: 'Admin' },
    { path: appRoutes.admin.configuration, title: 'Configuration', section: 'Admin' }
];

export const allAppPages = [...customerPages, ...managementPages, ...adminPages];

const titleByPath = new Map([
    ...allAppPages.map(({ path, title }) => [path, title]),
    [workspaceRoutes.customer, 'Customer Portal'],
    [workspaceRoutes.manager, 'Manager'],
    [workspaceRoutes.driver, 'Supervisor / Driver'],
    [workspaceRoutes.accountant, 'Accountant'],
    [workspaceRoutes.admin, 'Admin'],
    ['/login', 'Sign In'],
    ['/pay', 'Customer Payment'],
    ['/customer/activate', 'Activate Customer Account'],
    ['/unauthorized', 'Access Denied']
]);

export const getDocumentTitle = (pathname) => {
    const title = titleByPath.get(pathname.replace(/\/+$/, '').toLowerCase());
    return title ? `${title} | ${APP_NAME}` : APP_NAME;
};
