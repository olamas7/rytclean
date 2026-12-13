import { lazy } from 'react';

// project imports
import MainLayout from 'layout/MainLayout';
import Loadable from 'ui-component/Loadable';
import { MainProvider } from 'utils/context/MainContextMenu';
import { appRoutes } from 'constants/appRoutes';
import { allAppPages } from 'constants/appPages';
import { movedAccountantPanels, workspaceMenus } from 'constants/workspaceMenus';
import WorkspaceMenu, { LegacyStaffPage, LegacyWorkspacePage } from 'ui-component/WorkspaceMenu';
import ProtectedRoute from './checkAuth/protectRoutes';

// routing views
const Unauthorized = Loadable(lazy(() => import('views/Pages/Unauthorized')));
const PagePlaceholder = Loadable(lazy(() => import('views/AppPages/PagePlaceholder')));
const CustomerDashboard = Loadable(lazy(() => import('views/Customer/CustomerDashboard')));
const SubscriptionPlans = Loadable(lazy(() => import('views/Customer/SubscriptionPlans')));
const BookPickup = Loadable(lazy(() => import('views/Customer/BookPickup')));
const PickupTracking = Loadable(lazy(() => import('views/Customer/PickupTracking')));
const CustomerPayments = Loadable(lazy(() => import('views/Customer/CustomerPayments')));
const CustomerComplaints = Loadable(lazy(() => import('views/Customer/CustomerComplaints')));
const CustomerProfile = Loadable(lazy(() => import('views/Customer/CustomerProfile')));
const AdminDashboard = Loadable(lazy(() => import('views/Management/Admin/AdminDashboard')));
const AdminSettings = Loadable(lazy(() => import('views/Management/Admin/Settings')));
const Configuration = Loadable(lazy(() => import('views/Admin/Configuration')));
const UserManager = Loadable(lazy(() => import('views/Management/Admin/UserManager')));
const CustomerManagement = Loadable(lazy(() => import('views/Management/Admin/CustomerManagement')));
const ClientBilling = Loadable(lazy(() => import('views/Management/Accountant/BillingWorkspace')));
const SmsNotifications = Loadable(lazy(() => import('views/Management/Admin/SmsNotifications')));
const PlanChangeRequests = Loadable(lazy(() => import('views/Management/Accountant/PlanChangeRequests')));
const TallyBilling = Loadable(lazy(() => import('views/Management/Accountant/TallyBilling')));
const RecordBinPickup = Loadable(lazy(() => import('views/Management/Fleet/RecordBinPickup')));
const PickupManagement = Loadable(lazy(() => import('views/Management/Admin/PickupManagement')));
const DriverAssignment = Loadable(lazy(() => import('views/Management/Admin/DriverAssignment')));
const ZonesRoutes = Loadable(lazy(() => import('views/Management/Admin/ZonesRoutes')));
const ComplaintsOverview = Loadable(lazy(() => import('views/Management/Admin/ComplaintsOverview')));
const ReportsOverview = Loadable(lazy(() => import('views/Management/Admin/ReportsOverview')));
const EnumerationWorkspace = Loadable(lazy(() => import('views/Management/Enumeration/EnumerationWorkspace')));
const CustomerEnumerationReview = Loadable(lazy(() => import('views/Management/Enumeration/CustomerEnumerationReview')));
const FieldOperations = Loadable(lazy(() => import('views/Management/Enumeration/FieldOperations')));
const DriverDashboard = Loadable(lazy(() => import('views/Management/Driver/DriverDashboard')));
const AssignedPickups = Loadable(lazy(() => import('views/Management/Driver/AssignedPickups')));
const PickupDetail = Loadable(lazy(() => import('views/Management/Driver/PickupDetail')));
const DriverRoute = Loadable(lazy(() => import('views/Management/Driver/DriverRoute')));
const SupportWorkspace = Loadable(lazy(() => import('views/Management/Support/SupportWorkspace')));
const AccountantDashboard = Loadable(lazy(() => import('views/Management/Accountant/AccountantDashboard')));
const PaymentsManagement = Loadable(lazy(() => import('views/Management/Accountant/PaymentsManagement')));
const Invoices = Loadable(lazy(() => import('views/Management/Accountant/Invoices')));
const RouteFuel = Loadable(lazy(() => import('views/Management/Accountant/RouteFuel')));
const FinancialReports = Loadable(lazy(() => import('views/Management/Accountant/FinancialReports')));
const SupervisorDashboard = Loadable(lazy(() => import('views/Management/Supervisor/SupervisorDashboard')));
const DriverMonitoring = Loadable(lazy(() => import('views/Management/Supervisor/DriverMonitoring')));
const PickupOversight = Loadable(lazy(() => import('views/Management/Supervisor/PickupOversight')));

// dashboard default for users
const DashboardDefault = Loadable(lazy(() => import('views/Dashboard')));

const buildPageElement = (page) => {
    if (page.path === appRoutes.management.admin.enumeration) return <EnumerationWorkspace key="visits" />;
    if (page.path === appRoutes.management.admin.enumerationReview) return <CustomerEnumerationReview />;
    if (page.path === appRoutes.management.admin.fieldOperations) return <FieldOperations />;
    if (page.path === appRoutes.management.accountant.planRequests) return <PlanChangeRequests />;
    if (page.path === appRoutes.management.accountant.tally) return <TallyBilling />;
    if (page.path === appRoutes.management.driver.tally) return <RecordBinPickup />;
    if (page.path === appRoutes.admin.configuration) {
        return <Configuration />;
    }

    if (page.path === appRoutes.customer.dashboard) {
        return <CustomerDashboard />;
    }

    if (page.path === appRoutes.customer.subscription) {
        return <SubscriptionPlans />;
    }

    if (page.path === appRoutes.customer.bookPickup) {
        return <BookPickup />;
    }

    if (page.path === appRoutes.customer.tracking) {
        return <PickupTracking />;
    }

    if (page.path === appRoutes.customer.payments) {
        return <CustomerPayments />;
    }

    if (page.path === appRoutes.customer.complaints) {
        return <CustomerComplaints />;
    }

    if (page.path === appRoutes.customer.profile) {
        return <CustomerProfile />;
    }

    if (page.path === appRoutes.management.admin.dashboard) {
        return <AdminDashboard />;
    }

    if (page.path === appRoutes.management.admin.settings) {
        return <AdminSettings />;
    }

    if (page.path === appRoutes.management.admin.users) {
        return <UserManager />;
    }

    if (page.path === appRoutes.management.admin.customers) {
        return <CustomerManagement />;
    }

    if (page.path === appRoutes.management.accountant.billing) {
        return <ClientBilling />;
    }

    if (page.path === appRoutes.management.admin.sms) {
        return <SmsNotifications />;
    }

    if (page.path === appRoutes.management.admin.pickups) {
        return <PickupManagement />;
    }

    if (page.path === appRoutes.management.admin.assignments) {
        return <DriverAssignment />;
    }

    if (page.path === appRoutes.management.admin.routes) {
        return <ZonesRoutes />;
    }

    if (page.path === appRoutes.management.admin.complaints) {
        return <ComplaintsOverview />;
    }

    if (page.path === appRoutes.management.admin.reports) {
        return <ReportsOverview />;
    }

    if (page.path === appRoutes.management.driver.dashboard) {
        return <DriverDashboard />;
    }

    if (page.path === appRoutes.management.driver.assignedPickups) {
        return <AssignedPickups />;
    }

    if (page.path === appRoutes.management.driver.pickupDetail) {
        return <PickupDetail />;
    }

    if (page.path === appRoutes.management.driver.route) {
        return <DriverRoute />;
    }

    if (page.path === appRoutes.management.support.dashboard) {
        return <SupportWorkspace />;
    }

    if (page.path === appRoutes.management.support.tickets) {
        return <SupportWorkspace legacy="tickets" />;
    }

    if (page.path === appRoutes.management.support.issueDetail) {
        return <SupportWorkspace legacy="issue-detail" />;
    }

    if (page.path === appRoutes.management.accountant.dashboard) {
        return <AccountantDashboard />;
    }

    if (page.path === appRoutes.management.accountant.payments) {
        return <PaymentsManagement />;
    }

    if (page.path === appRoutes.management.accountant.invoices) {
        return <Invoices />;
    }
    if (page.path === appRoutes.management.accountant.fuel) return <RouteFuel />;

    if (page.path === appRoutes.management.accountant.reports) {
        return <FinancialReports />;
    }

    if (page.path === appRoutes.management.supervisor.dashboard) {
        return <SupervisorDashboard />;
    }

    if (page.path === appRoutes.management.supervisor.monitoring) {
        return <DriverMonitoring />;
    }

    if (page.path === appRoutes.management.supervisor.oversight) {
        return <PickupOversight />;
    }

    return <PagePlaceholder title={page.title} section={page.section} />;
};

const pageElements = new Map(allAppPages.map((page) => [page.path, buildPageElement(page)]));
const workspacePages = new Map(workspaceMenus.flatMap((workspace) => workspace.cards.map((card) => [card.path, { workspace, card }])));
const legacyStaffCards = new Map([
    [appRoutes.management.admin.dashboard, 'admin-customers'], [appRoutes.management.admin.enumeration, 'admin-customers'],
    [appRoutes.management.admin.enumerationReview, 'admin-reports'], [appRoutes.management.driver.dashboard, 'driver-assigned-pickups'],
    [appRoutes.management.supervisor.dashboard, 'driver-monitoring'], [appRoutes.management.accountant.dashboard, 'accountant-payments']
]);
const appPageChildren = allAppPages.map((page) => ({
    path: page.path.replace(/^\//, ''),
    element: workspacePages.has(page.path) ? <LegacyWorkspacePage {...workspacePages.get(page.path)} />
        : legacyStaffCards.has(page.path) ? <LegacyStaffPage cardId={legacyStaffCards.get(page.path)}>{pageElements.get(page.path)}</LegacyStaffPage>
            : pageElements.get(page.path)
}));
const workspaceChildren = workspaceMenus.map((workspace) => ({
    path: workspace.path.replace(/^\//, ''),
    element: <WorkspaceMenu workspace={workspace} panels={Object.fromEntries(workspace.cards.map((card) => [card.id, pageElements.get(card.path)]))} />
}));
const accountantWorkspace = workspaceMenus.find(({ key }) => key === 'accountant');
const movedAccountantChildren = Object.entries(movedAccountantPanels).map(([path, id]) => ({
    path: path.replace(/^\//, ''),
    element: <LegacyWorkspacePage workspace={accountantWorkspace} card={accountantWorkspace.cards.find((card) => card.id === id)} />
}));

const MainRoutes = {
    path: '/',
    element: <ProtectedRoute element={<MainProvider><MainLayout /></MainProvider>} />,
    children: [
        {
            path: '*',
            element: <DashboardDefault />
        },
        ...appPageChildren,
        ...workspaceChildren,
        ...movedAccountantChildren,
        {
            path: appRoutes.management.support.users.replace(/^\//, ''),
            element: <SupportWorkspace legacy="users" />
        },
        {
            path: 'unauthorized',
            element: <Unauthorized />
        }
    ]
};

export default MainRoutes;
