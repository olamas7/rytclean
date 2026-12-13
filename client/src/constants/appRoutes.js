export const appRoutes = {
    admin: {
        configuration: '/admin/configuration'
    },
    customer: {
        dashboard: '/customer/dashboard',
        subscription: '/customer/subscription',
        bookPickup: '/customer/book-pickup',
        tracking: '/customer/tracking',
        payments: '/customer/payments',
        complaints: '/customer/complaints',
        profile: '/customer/profile'
    },
    management: {
        admin: {
            dashboard: '/management/admin/dashboard',
            settings: '/management/admin/settings',
            users: '/management/admin/users',
            customers: '/management/admin/customers',
            sms: '/management/manager/sms-notifications',
            pickups: '/management/admin/pickups',
            assignments: '/management/admin/assignments',
            routes: '/management/admin/routes',
            complaints: '/management/admin/complaints',
            reports: '/management/admin/reports',
            enumeration: '/management/enumeration/visits',
            enumerationReview: '/management/enumeration/review',
            fieldOperations: '/management/operations/field-tracking'
        },
        driver: {
            tally: '/management/driver/record-bin-pickup',
            dashboard: '/management/driver/dashboard',
            assignedPickups: '/management/driver/assigned-pickups',
            pickupDetail: '/management/driver/pickup-detail',
            route: '/management/driver/route'
        },
        accountant: {
            tally: '/management/accountant/tally-billing',
            billing: '/management/accountant/billing',
            planRequests: '/management/accountant/plan-requests',
            dashboard: '/management/accountant/dashboard',
            payments: '/management/accountant/payments',
            invoices: '/management/accountant/invoices',
            fuel: '/management/accountant/route-fuel',
            reports: '/management/accountant/reports'
        },
        support: {
            dashboard: '/management/support/dashboard',
            tickets: '/management/support/tickets',
            issueDetail: '/management/support/issue-detail',
            users: '/management/support/users'
        },
        supervisor: {
            dashboard: '/management/supervisor/dashboard',
            monitoring: '/management/supervisor/monitoring',
            oversight: '/management/supervisor/oversight'
        }
    }
};

export const workspaceRoutes = {
    customer: '/customer',
    manager: '/management/manager',
    driver: '/management/driver',
    accountant: '/management/accountant',
    admin: '/admin',
    support: appRoutes.management.support.dashboard
};

export const defaultRoute = workspaceRoutes.customer;
export const roleDefaultRoute = (role) => role === 'Customer' ? workspaceRoutes.customer
    : ['Driver', 'Supervisor'].includes(role) ? workspaceRoutes.driver
        : role === 'Accountant' ? workspaceRoutes.accountant
            : role === 'Support' ? workspaceRoutes.support : workspaceRoutes.manager;
