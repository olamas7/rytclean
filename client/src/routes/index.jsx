import { useEffect } from 'react';
import { createBrowserRouter, Outlet, useLocation } from 'react-router-dom';
import { getDocumentTitle } from 'constants/appPages';

// routes
import MainRoutes from './MainRoutes';
import AuthenticationRoutes from './AuthenticationRoutes';
import CustomerPaymentCheckout from 'views/Customer/CustomerPaymentCheckout';
import CustomerActivation from 'views/Customer/CustomerActivation';

// ==============================|| ROUTING RENDER ||============================== //
function BrandedRoutes() {
    const { pathname } = useLocation();
    useEffect(() => { document.title = getDocumentTitle(pathname); }, [pathname]);
    return <Outlet />;
}

const router = createBrowserRouter([{
    element: <BrandedRoutes />,
    children: [{ path: '/pay', element: <CustomerPaymentCheckout /> }, { path: '/customer/activate', element: <CustomerActivation /> }, AuthenticationRoutes, MainRoutes]
}]);

export default router;
