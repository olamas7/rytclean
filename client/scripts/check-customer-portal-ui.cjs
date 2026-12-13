// In-memory render and source checks only; no SMS, Paystack or application API.
const { build } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { StaticRouter } = require('react-router-dom/server');
async function main() {
    const result = await build({
        stdin: { contents: `
            export { default as Activation } from './src/views/Customer/CustomerActivation';
            export { default as Overview } from './src/views/Customer/CustomerAccountOverview';
            export { default as Reviews } from './src/views/Management/Accountant/PlanChangeRequests';
            export { default as Booking } from './src/views/Customer/BookPickup';
            export { default as Tracking } from './src/views/Customer/PickupTracking';
            export { roleDefaultRoute } from './src/constants/appRoutes';
            export { getDocumentTitle } from './src/constants/appPages';
            export { APP_NAME, APP_DESCRIPTION } from './src/constants/branding';
            export { default as Login } from './src/views/Logins';
            export { appMenuGroups } from './src/menu-items/admin';
            export { workspaceMenus } from './src/constants/workspaceMenus';
        `, resolveDir: process.cwd(), loader: 'jsx' },
        bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', define: { 'import.meta.env': '{}' },
        loader: { '.png': 'dataurl' },
        alias: Object.fromEntries(['assets', 'constants', 'services', 'ui-component', 'utils', 'views'].map((name) => [name, path.resolve('src', name)]))
    });
    const compiled = new Module(path.resolve('customer-portal-smoke.cjs'), module);
    compiled.filename = path.resolve('customer-portal-smoke.cjs'); compiled.paths = module.paths;
    compiled._compile(result.outputFiles[0].text, compiled.filename);
    const ui = compiled.exports; const previous = global.localStorage;
    const render = (Component, location, props) => renderToStaticMarkup(React.createElement(StaticRouter, { location }, React.createElement(Component, props)));
    try {
        global.localStorage = { getItem: (key) => key === 'admin_role' ? 'Customer' : null };
        const activation = render(ui.Activation, '/customer/activate');
        assert.match(activation, /Customer Tag ID/); assert.match(activation, /Send Confirmation Code/);
        assert.doesNotMatch(activation, /Inline section navigation/);
        assert.match(render(ui.Activation, '/customer/activate?view=code'), /Back to Activate Customer Account/);
        assert.match(render(ui.Activation, '/customer/activate?view=password'), /Back to Verify Phone/);
        assert.match(render(ui.Overview, '/customer/dashboard'), /Loading your account/);
        assert.match(render(ui.Overview, '/customer/subscription', { mode: 'subscription' }), /My Subscription/);
        assert.match(render(ui.Overview, '/customer/subscription?view=change&plan=HOME', { mode: 'subscription' }), /Back to My Subscription/);
        assert.match(render(ui.Reviews, '/reviews'), /Financial staff access is required/);
        assert.match(render(ui.Booking, '/booking'), /No booking is submitted/);
        assert.match(render(ui.Tracking, '/tracking'), /not connected yet/);
        global.localStorage = { getItem: () => 'Admin' };
        assert.match(render(ui.Overview, '/customer/dashboard'), /verified customer login/);
        assert.match(render(ui.Reviews, '/reviews'), /Plan Change Requests/);
        assert.match(render(ui.Reviews, '/reviews?view=review&request=1'), /Back to Plan Change Requests/);
        assert.equal(ui.roleDefaultRoute('Customer'), '/customer');
        assert.equal(ui.roleDefaultRoute('Accountant'), '/management/accountant');
        assert.equal(ui.roleDefaultRoute('Driver'), '/management/driver');
        assert.equal(ui.roleDefaultRoute('Supervisor'), '/management/driver');
        assert.equal(ui.roleDefaultRoute('Manager'), '/management/manager');
        assert.equal(ui.getDocumentTitle('/customer/subscription/'), 'My Subscription | RytClean');
        assert.equal(ui.getDocumentTitle('/pay'), 'Customer Payment | RytClean');
        assert.equal(ui.getDocumentTitle('/'), 'RytClean');
        const html = fs.readFileSync('index.html', 'utf8');
        assert.ok(html.includes(`<title>${ui.APP_NAME}</title>`));
        assert.ok(html.includes(`name="description" content="${ui.APP_DESCRIPTION}"`));
        assert.ok(html.includes(`property="og:description" content="${ui.APP_DESCRIPTION}"`));
        const login = render(ui.Login, '/login');
        for (const label of ['RytClean', 'Waste Collection', 'Billing &amp; Payments', 'Routes &amp; Fleet']) assert.ok(login.includes(label), label);
        assert.doesNotMatch(login, /Inventory|Storefront|PointOfSale/);
        const manager = ui.workspaceMenus.find(({ key }) => key === 'manager');
        const accountant = ui.workspaceMenus.find(({ key }) => key === 'accountant');
        for (const [id, path] of [['manager-billing', '/management/accountant/billing'], ['manager-plan-requests', '/management/accountant/plan-requests']]) {
            assert.equal(manager.cards.some((item) => item.id === id), false);
            assert.equal(accountant.cards.find((item) => item.id === id)?.path, path);
        }
        assert.equal(manager.cards.at(-1).id, 'admin-settings');
        global.localStorage = { getItem: () => 'Accountant' };
        assert.match(render(ui.Reviews, '/management/accountant?panel=manager-plan-requests&view=review&request=1'), /A manager or administrator must approve or reject requests/);
        assert.equal(ui.appMenuGroups.find(({ id }) => id === 'customer-portal-group').children.length, 1);
        const overview = fs.readFileSync('src/views/Customer/CustomerAccountOverview.jsx', 'utf8');
        for (const field of ['Latest 5 Payments', 'Amount Owing', 'Available Credit', 'Overdue', 'Oldest 5 Outstanding Invoices', 'Submit for Approval', 'Latest 10 Plan Requests']) assert.ok(overview.includes(field), field);
        for (const file of fs.readdirSync('src/views/Customer').filter((name) => name.endsWith('.jsx'))) assert.doesNotMatch(fs.readFileSync(`src/views/Customer/${file}`, 'utf8'), /services\/mockApi|CUST-001|submitted \(mock\)|saved \(mock\)/);
        const activationSource = fs.readFileSync('src/views/Customer/CustomerActivation.jsx', 'utf8');
        assert.match(activationSource, /Six-digit Confirmation Code/); assert.match(activationSource, /Confirm Password/);
        assert.doesNotMatch(activationSource, /localStorage|sessionStorage|console\.log/);
        console.log('Customer portal UI checks passed: activation steps, safe refresh, customer/staff guards, account loading, approval navigation, real-data fields, role destinations, Settings last and no mock customer identities. No API/SMS calls.');
    } finally { global.localStorage = previous; }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
