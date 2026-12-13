// Focused in-memory render/navigation checks; no production build or API calls.
const { build } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { StaticRouter } = require('react-router-dom/server');

async function main() {
  const result = await build({
    stdin: { contents: `
      export { default as InlineNavigation } from './src/ui-component/InlineNavigation';
      export { PageHeader } from './src/ui-component/PageLayout';
      export { inlineDestination, inlineParent, inlineView } from './src/utils/useInlineNavigation';
      export { default as Settings } from './src/views/Management/Admin/Settings';
      export { default as Customers } from './src/views/Management/Admin/CustomerManagement';
      export { default as Reports } from './src/views/Management/Admin/ReportsOverview';
      export { legacyReportSearch, observedBinsNavigation, reportNavigation } from './src/constants/reportSections';
      export { default as SupportWorkspace } from './src/views/Management/Support/SupportWorkspace';
      export { isRemovedSupportUserView, legacySupportDestination, supportNavigation } from './src/constants/supportSections';
      export { roleDefaultRoute } from './src/constants/appRoutes';
      export { workspaceMenus, legacyWorkspaceDestination } from './src/constants/workspaceMenus';
      export { default as WorkspaceMenu, workspaceNavigation } from './src/ui-component/WorkspaceMenu';
      export { allAppPages } from './src/constants/appPages';
      export { default as ReportDateRange, todayReportDates } from './src/ui-component/ReportDateRange';
      export { default as Enumeration } from './src/views/Management/Enumeration/EnumerationWorkspace';
      export { default as EnumerationReview } from './src/views/Management/Enumeration/CustomerEnumerationReview';
      export { default as FieldOperations } from './src/views/Management/Enumeration/FieldOperations';
      export { FieldShiftPanel } from './src/views/Management/Enumeration/FieldWorkspace';
      export { admittedFieldForm, canAutoResumeFieldShift, canOpenFieldForm, FIELD_PING_INTERVAL_MS, resumeOpenFieldShift } from './src/views/Management/Enumeration/useFieldShift';
      export { default as RecordAttribution } from './src/ui-component/RecordAttribution';
      export { default as CustomerForm, standardPlanAmount, photoNeedsUpload } from './src/views/Management/Admin/CustomerManagement/components/CustomerForm';
      export { default as HousePhotoField } from './src/views/Management/Admin/CustomerManagement/components/HousePhotoField';
      export { customerBody } from './src/services/api/customersService';
      export { default as CustomerDetails } from './src/views/Management/Admin/CustomerManagement/components/CustomerDetails';
      export { CustomerPhotoViewer } from './src/views/Management/Admin/CustomerManagement/components/HousePhotoPreview';
      export { default as Billing } from './src/views/Management/Accountant/BillingWorkspace';
      export { default as TallyBilling } from './src/views/Management/Accountant/TallyBilling';
      export { default as RecordBinPickup } from './src/views/Management/Fleet/RecordBinPickup';
      export { default as Account } from './src/views/Management/Accountant/CustomerAccount';
      export { default as Users } from './src/views/Management/Admin/UserManager';
      export { default as UserForm } from './src/views/Management/Admin/components/UserForm';
      export { MainContext } from './src/utils/context/MainContextMenu';
      export { allowedStaffCardIds, defaultMenuAccessForRole, setMenuGroupAccess, staffMenuGroups, visibleStaffMenus } from './src/constants/menuAccess';
      export { default as Configuration } from './src/views/Admin/Configuration';
      export { default as Zones } from './src/views/Management/Admin/ZonesRoutes';
      export { default as RequiredPasswordChange } from './src/views/Logins/RequiredPasswordChange';
      export { default as ZoneForm } from './src/views/Management/Admin/components/ZoneForm';
      export { default as ZoneBoundaryMapField } from './src/views/Management/Admin/components/ZoneBoundaryMapField';
      export { default as Drivers } from './src/views/Management/Admin/DriverAssignment';
      export { appMenuGroups } from './src/menu-items/admin';
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    define: { 'import.meta.env': '{}' },
    alias: Object.fromEntries(['constants', 'services', 'ui-component', 'utils'].map((name) => [name, path.resolve('src', name)]))
  });
  const compiled = new Module(path.resolve('inline-navigation-smoke.cjs'), module);
  compiled.filename = path.resolve('inline-navigation-smoke.cjs');
  compiled.paths = module.paths;
  compiled._compile(result.outputFiles[0].text, compiled.filename);
  const ui = compiled.exports;
  const previousStorage = global.localStorage;
  global.localStorage = { getItem: (key) => key === 'admin_role' ? 'Admin' : null };
  const render = (Component, location = '/', props = {}) => renderToStaticMarkup(React.createElement(StaticRouter, { location }, React.createElement(Component, props)));
  try {
    const sections = { new: { label: 'New' }, account: { label: 'Account', contextKeys: ['customer'] }, payment: { label: 'Payment', parent: 'account' } };
    const configuration = { sections, parameter: 'view', contextKeys: ['customer'] };
    const root = { pathname: '/customers', search: '?status=active&tab=payments', hash: '#clients', state: { source: 'customers' } };
    const child = ui.inlineDestination(root, configuration, 'account', { customer: '12345' });
    assert.equal(child.pathname, root.pathname);
    assert.equal(child.hash, '#clients');
    assert.equal(new URLSearchParams(child.search).get('tab'), 'payments');
    assert.equal(new URLSearchParams(child.search).get('status'), 'active');
    assert.equal(new URLSearchParams(child.search).get('customer'), '12345');
    assert.equal(ui.inlineView(child.search, 'view', sections), 'account');
    assert.equal(ui.inlineView('?view=invalid', 'view', sections), '');
    assert.throws(() => ui.inlineDestination(root, configuration, 'invalid'));
    const noOrigin = ui.inlineParent(child, configuration);
    assert.equal(noOrigin.fromInline, false);
    assert.equal(new URLSearchParams(noOrigin.target.search).has('customer'), false);
    assert.equal(noOrigin.target.pathname, root.pathname);
    const tracked = { ...child, state: { rytcleanInlineOrigin: { ...root, parameter: 'view', view: '' } } };
    const parent = ui.inlineParent(tracked, configuration);
    assert.equal(parent.fromInline, true);
    assert.equal(parent.target.search, root.search);
    assert.equal(parent.state.source, 'customers');
    assert.equal(ui.inlineParent({ ...tracked, pathname: '/elsewhere' }, configuration).fromInline, false);
    const nested = ui.inlineDestination(child, configuration, 'payment', { customer: '12345' });
    assert.equal(new URLSearchParams(ui.inlineParent(nested, configuration).target.search).get('view'), 'account');
    assert.equal(new URLSearchParams(ui.inlineParent(nested, configuration).target.search).get('customer'), '12345');
    assert.equal(render(ui.InlineNavigation, '/', { active: false, onBack() {} }), '');
    assert.equal(render(ui.InlineNavigation, '/', { active: true }), '');
    const back = render(ui.InlineNavigation, '/', { active: true, parentLabel: 'Customers', onBack() {}, disabled: true });
    assert.match(back, /Back to Customers/);
    assert.match(back, /disabled/);
    assert.match(back, /aria-label="Inline section navigation"/);
    assert.doesNotMatch(render(ui.PageHeader, '/', { title: 'Root Page' }), /Inline section navigation/);
    const settingsRoot = render(ui.Settings, '/settings');
    assert.doesNotMatch(settingsRoot, /Inline section navigation/);
    assert.match(render(ui.Settings, '/settings?section=plans'), /Back to Settings/);
    assert.match(render(ui.Settings, '/settings?section=billing'), /Back to Settings/);
    assert.match(render(ui.Settings, '/settings?section=new-plan'), /Back to Plan Settings/);
    assert.match(render(ui.Settings, '/settings?section=edit-plan&plan=1'), /Back to Plan Settings/);
    const customerMenu = render(ui.Customers, '/customers');
    assert.match(customerMenu, /Open Enumerators/);
    assert.match(customerMenu, /Open Customer List/);
    assert.doesNotMatch(customerMenu, /Back to Customer Management/);
    assert.match(render(ui.Customers, '/customers?view=list'), /Back to Customer Management/);
    const fieldList = render(ui.Customers, '/customers?view=field');
    assert.match(fieldList, /My Work Today \(Ghana\)/);
    assert.match(fieldList, /<button[^>]*disabled[^>]*>[^<]*(?:<[^>]*>[^<]*)*?Add Customer<\/button>/);
    for (const view of ['field-new', 'field-edit&customer=12345']) {
      const locked = render(ui.Customers, `/customers?view=${view}`);
      assert.match(locked, /Back to Enumerators/);
      assert.match(locked, /Checking your field shift/);
      assert.doesNotMatch(locked, /Loading customer form|Save Customer|Update Customer/);
    }
    assert.match(render(ui.Customers, '/customers?view=new'), /Back to Customer List/);
    const activeShift = render(ui.FieldShiftPanel, '/', { tracker: { shift: { status: 'recent' }, sharing: true, ready: true, perform() {}, retry() {} } });
    assert.match(activeShift, /Location sharing on/);
    assert.match(activeShift, /End Shift/);
    assert.equal(ui.FIELD_PING_INTERVAL_MS, 60000);
    const fixTime = Date.parse('2026-11-29T10:00:00Z');
    const tracker = { shift: { status: 'recent', capturedMs: fixTime }, sharing: true };
    assert.equal(ui.canOpenFieldForm(tracker, fixTime + 120000), true); // One missed ping is not an interruption.
    assert.equal(ui.canOpenFieldForm(tracker, fixTime + 180000), false);
    assert.equal(ui.canOpenFieldForm({ ...tracker, sharing: false }, fixTime), false);
    assert.equal(ui.canOpenFieldForm({ ...tracker, shift: { ...tracker.shift, status: 'stopped' } }, fixTime), false);
    assert.equal(ui.admittedFieldForm(null, 'first-form', true), 'first-form');
    assert.equal(ui.admittedFieldForm('first-form', 'first-form', false), 'first-form');
    assert.equal(ui.admittedFieldForm('first-form', 'next-form', false), null);
    assert.equal(ui.admittedFieldForm('first-form', null, true), null);
    const staleShift = render(ui.FieldShiftPanel, '/', { tracker: { ...tracker, ready: false, perform() {}, retry() {} } });
    assert.match(staleShift, /Waiting for a fresh GPS update/);
    assert.match(staleShift, /Refresh Location/);
    assert.equal(ui.canAutoResumeFieldShift({ status: 'recent', shiftKey: 'from-server' }, 'granted'), true);
    assert.equal(ui.canAutoResumeFieldShift({ status: 'stale', shiftKey: 'from-server' }, 'unknown'), true);
    for (const [status, shiftKey, permission] of [['stopped', 'from-server', 'granted'], ['not_started', null, 'granted'],
      ['recent', null, 'granted'], ['recent', 'from-server', 'prompt'], ['recent', 'from-server', 'denied']]) {
      assert.equal(ui.canAutoResumeFieldShift({ status, shiftKey }, permission), false);
    }
    const locationCalls = [];
    let visible = true;
    const resumeOptions = {
      canContinue: () => visible, readLocation: async () => ({ latitude: 5.6, longitude: -0.1, capturedMs: fixTime }),
      sendLocation: async (body) => { locationCalls.push(body); return { capturedMs: body.capturedMs }; }
    };
    const existing = { status: 'stale', shiftKey: 'server-shift' };
    assert.equal(await ui.resumeOpenFieldShift({ ...existing, status: 'stopped' }, 'granted', resumeOptions), null);
    assert.equal(await ui.resumeOpenFieldShift(existing, 'denied', resumeOptions), null);
    assert.equal(await ui.resumeOpenFieldShift(existing, 'granted', {
      ...resumeOptions, readLocation: async () => { visible = false; return {}; }
    }), null);
    assert.equal(locationCalls.length, 0);
    visible = true;
    assert.deepEqual(await ui.resumeOpenFieldShift(existing, 'granted', resumeOptions), { status: 'recent', shiftKey: 'server-shift', capturedMs: fixTime });
    assert.deepEqual(locationCalls, [{ latitude: 5.6, longitude: -0.1, capturedMs: fixTime, shiftKey: 'server-shift' }]);
    assert.match(render(ui.FieldOperations, '/management/operations/field-tracking'), /Enumerator Locations/);
    const reports = render(ui.Reports, '/management/admin/reports');
    for (const label of ['Enumeration Review', 'Enumeration Activity', 'Observed Bins', 'Bin Rate Review', 'Customer Notes']) assert.ok(reports.includes(`Open ${label}`), label);
    assert.ok(reports.indexOf('Open Enumeration Review') < reports.indexOf('Open Enumeration Activity'));
    assert.equal((reports.match(/<button\b/g) || []).length, 5);
    assert.match(reports, /<button[^>]*aria-label="Open Enumeration Review"[^>]*>.*subscription bin totals.*<\/button>/);
    for (const icon of ['FactCheckOutlined', 'HistoryOutlined', 'RestoreFromTrashOutlined', 'PriceCheckOutlined', 'AssignmentOutlined']) {
        assert.ok(reports.includes(`data-testid="${icon}Icon"`), icon);
    }
    assert.doesNotMatch(reports, /role="tab"|Inline section navigation|From Date/);
    const queueReport = render(ui.Reports, '/management/admin/reports?view=enumeration-review');
    for (const label of ['From Date', 'To Date', 'Enumerator', 'Date Order', 'Enum 1', 'Enum 2', 'Review Status', 'Clients for Review']) assert.ok(queueReport.includes(label), label);
    assert.match(queueReport, /Back to Reports/);
    const activityReport = render(ui.Reports, '/management/admin/reports?view=enumeration-activity');
    assert.match(activityReport, /Back to Reports/);
    assert.match(activityReport, /Customer Management registration or update/);
    const observedReport = render(ui.Reports, '/management/admin/reports?view=observed-bins');
    assert.match(observedReport, /Back to Reports/);
    assert.match(observedReport, /Customers with Observed Bins/);
    assert.match(observedReport, /Search name, tag or zone/);
    assert.match(observedReport, />Actions</);
    assert.match(observedReport, /Bin, Rate or Other Observed Notes/);
    const binRateReport = render(ui.Reports, '/management/admin/reports?view=bin-rate-review');
    assert.match(binRateReport, /Back to Reports/);
    for (const label of ['Subscribed Bins', 'Standard Estimate / Month', 'Amount on File / Month', 'Difference', 'All differences', 'Reason / Notes']) assert.ok(binRateReport.includes(label), label);
    const customerNotesReport = render(ui.Reports, '/management/admin/reports?view=customer-notes');
    assert.match(customerNotesReport, /Back to Reports/);
    assert.match(customerNotesReport, /Customers with Notes/);
    assert.match(customerNotesReport, /Search name, tag, zone or note/);
    const nestedReview = render(ui.Reports, '/management/admin/reports?view=review-client&activity=1');
    assert.match(nestedReview, /Back to Enumeration Review/);
    assert.doesNotMatch(nestedReview, /Back to Reports/);
    assert.equal(ui.inlineParent({ pathname: '/management/admin/reports', search: '?view=review-client&activity=1&ref=ops' }, ui.reportNavigation).target.search,
        '?view=enumeration-review&ref=ops');
    assert.equal(ui.legacyReportSearch('?tab=customer-notes&ref=ops'), '?ref=ops&view=customer-notes');
    assert.equal(ui.legacyReportSearch('?view=client&activity=12'), '?view=review-client&activity=12');
    assert.deepEqual(ui.todayReportDates(new Date('2026-11-25T23:45:00-02:00')), { from: '2026-11-26', to: '2026-11-26' });
    const reportToday = ui.todayReportDates().from.split('-').reverse().join('/');
    assert.equal(queueReport.split(`value="${reportToday}"`).length - 1, 2);
    assert.ok(activityReport.includes(`value="${reportToday}"`));
    assert.match(queueReport, /All Dates/);
    assert.match(queueReport, /type="submit"[^>]*>.*?Search<\/button>/);
    const emptyDates = render(ui.ReportDateRange, '/', { from: '', to: '', onChange() {} });
    assert.ok(emptyDates.includes(`placeholder="${reportToday}"`));
    assert.match(render(ui.Enumeration, '/management/enumeration/visits?view=new'), /Back to Enumeration Visits/);
    assert.match(render(ui.Enumeration, '/management/enumeration/visits?view=new'), /Visit Outcome/);
    assert.match(render(ui.EnumerationReview, '/management/enumeration/review?view=client&activity=1'), /Back to Enumeration Review/);
    assert.doesNotMatch(JSON.stringify(ui.appMenuGroups), /manager-enumeration-(visits|review)/);
    const attribution = render(ui.RecordAttribution, '/', { createdLabel: 'Registered', createdByUserId: 9, createdByName: 'Registration Staff', updatedByUserId: 1 });
    assert.match(attribution, /Registered by:.*Registration Staff · ID 9/);
    assert.match(attribution, /Last updated by:.*Staff ID 1/);
    assert.match(render(ui.RecordAttribution, '/'), /Not recorded/);
    assert.match(render(ui.Customers, '/customers?view=details&customer=12345'), /Back to Customer List/);
    assert.match(render(ui.Customers, '/customers?view=edit&customer=12345'), /Back to Customer Details/);
    assert.match(render(ui.Customers, '/customers?view=account&customer=12345'), /Back to Customer Details/);
    const profile = render(ui.CustomerDetails, '/customers?view=details&customer=12345', {
        customer: { id: '12345', fullName: 'Test Client', status: 'active', address: 'Collection House', createdByUserId: 9, createdByName: 'Test Registrar' },
        navigation: { active: true, parentLabel: 'Customers', onBack() {} }, hasLocation: false, canViewBilling: true, onEdit() {}, onAccount() {}
    });
    for (const label of ['TEST CLIENT', '12345', 'Test Registrar', 'Edit Customer', 'Billing &amp; Payments', 'Collection House', 'No house / frontage photo attached', 'No bin photo attached']) assert.ok(profile.includes(label), label);
    const photoViewer = render(ui.CustomerPhotoViewer, '/', { src: 'blob:sample-photo', alt: 'bin photo for TEST CLIENT', title: 'Bin Photo', height: 280, onError() {} });
    assert.match(photoViewer, /<button[^>]*aria-label="View bin photo for TEST CLIENT full screen"[^>]*aria-haspopup="dialog"/);
    const monthly = { value: 'HOME', label: 'Home', amount: '120.00', nextAmount: '150.00', nextEffectiveDate: '2026-12-01', billingCycle: 'monthly' };
    assert.equal(ui.standardPlanAmount(monthly, '2026-11-30'), '120.00');
    assert.equal(ui.standardPlanAmount(monthly, '2026-12-01'), '150.00');
    const standardPlan = { amount: '120.00' };
    const customerRateProps = { mode: 'edit', initialValues: { id: '12345', planId: 'HOME', billingCycle: 'monthly', planBinCount: 2, nextCustomRateCents: 9625 }, standardPlan, onSubmit() {}, onCancel() {} };
    const customerEdit = render(ui.CustomerForm, '/customers?view=edit&customer=12345', customerRateProps);
    assert.match(customerEdit, /aria-label="Take House Photo"/);
    assert.match(customerEdit, /aria-label="Take Bin Photo"/);
    assert.match(customerEdit, /Bins Observed/);
    assert.match(customerEdit, /Bin or Rate Notes \/ Other Observed Notes \(optional\)/);
    assert.match(customerEdit, />Address \/ Location Description \(optional\)</);
    assert.doesNotMatch(customerEdit, /name="locationDescription"|>Address \(optional\)</);
    assert.ok(customerEdit.indexOf('Address / Location Description (optional)') < customerEdit.indexOf('Bins Observed'));
    const fallbackAddress = render(ui.CustomerForm, '/customers?view=edit&customer=12345', {
        ...customerRateProps, initialValues: { ...customerRateProps.initialValues, address: 'Plot 18', locationDescription: 'Blue gate behind the shop.' }
    });
    assert.match(fallbackAddress, /<textarea[^>]*name="address"[^>]*>\s*Plot 18\nBlue gate behind the shop\.<\/textarea>/);
    assert.match(customerEdit, /<label[^>]*class="[^"]*Mui-required[^"]*"[^>]*>Zone<span/);
    const customerRegistration = render(ui.CustomerForm, '/customers?view=new', {
      open: true, standardPlan, zoneOptions: [{ value: 'ZONE1', label: 'Test Zone', abbreviation: 'PP' }], onSubmit() {}, onCancel() {}
    });
    assert.doesNotMatch(customerRegistration, /Zone \(optional\)/);
    assert.match(customerRegistration, /<label[^>]*class="[^"]*Mui-required[^"]*"[^>]*>Zone<span/);
    assert.match(customerRegistration, /<input(?=[^>]*name="zoneId")(?=[^>]*role="combobox")(?=[^>]*placeholder="Search zones")[^>]*>/);
    const customerWithInactiveZone = render(ui.CustomerForm, '/customers?view=edit&customer=12345', {
        ...customerRateProps, initialValues: { ...customerRateProps.initialValues, zoneId: 'OLD', zoneName: 'Old Zone' }
    });
    assert.match(customerWithInactiveZone, /class="MuiAutocomplete-root[^"]*MuiAutocomplete-hasClearIcon/);
    assert.match(customerRegistration, /Existing Tag ID \(optional\)/);
    assert.match(customerRegistration, /leave blank to generate one from the zone/);
    assert.doesNotMatch(customerEdit, /Existing Tag ID/);
    const passwordChange = render(ui.RequiredPasswordChange, '/login', { onSubmit() {}, onCancel() {} });
    assert.match(passwordChange, /Change your password/);
    assert.match(passwordChange, /at least 6 characters/);
    assert.match(passwordChange, /Confirm new password/);
    assert.match(passwordChange, /type="password"/);
    assert.match(passwordChange, /Change Password and Sign In/);
    assert.match(render(ui.CustomerForm, '/customers?view=new', { ...customerRateProps, loading: true }), /Saving customer…/);
    const staged = { file: {}, uploadId: 'photo-token' };
    assert.equal(ui.photoNeedsUpload({ file: {} }), true);
    assert.equal(ui.photoNeedsUpload(staged), false);
    assert.equal(ui.photoNeedsUpload(staged, 'photo-token'), true);
    assert.deepEqual(ui.customerBody({ housePhoto: staged, binPhoto: { ...staged, uploadId: 'bin-token' }, fullName: 'AMA' }), {
      fullName: 'AMA', removeHousePhoto: false, removeBinPhoto: false, housePhotoUploadId: 'photo-token', binPhotoUploadId: 'bin-token'
    });
    assert.match(render(ui.HousePhotoField, '/', { type: 'bin', stageUpload: true, value: staged, onChange() {} }), /Uploaded\. Ready to save/);
    assert.match(render(ui.HousePhotoField, '/', { type: 'bin', stageUpload: true, value: staged, unavailableUploadId: staged.uploadId, onChange() {} }), /Retry Upload/);
    assert.match(customerEdit, /Amount to Bill per Month/);
    assert.match(customerEdit, /value="96.25"/);
    assert.match(customerEdit, /Standard estimate: 2 × [^=]+ = [^<]*240\.00/);
    assert.match(customerRegistration, /name="standardBinCount"[^>]*value="1"/);
    const customerFractionalBins = render(ui.CustomerForm, '/customers?view=edit&customer=12345', {
      ...customerRateProps, initialValues: { ...customerRateProps.initialValues, customPlanBinCount: 2.5 }
    });
    assert.match(customerFractionalBins, /<input(?=[^>]*name="standardBinCount")(?=[^>]*step="0.01")(?=[^>]*value="2.5")[^>]*>/);
    assert.match(customerFractionalBins, /Standard estimate: 2\.5 × [^=]+ = [^<]*300\.00/);
    const customerLargeQuantity = render(ui.CustomerForm, '/customers?view=edit&customer=12345', {
      ...customerRateProps, initialValues: { ...customerRateProps.initialValues, customPlanBinCount: 7 }
    });
    assert.match(customerLargeQuantity, /<label[^>]*class="[^"]*Mui-required[^"]*"[^>]*>Standard Plan<span/);
    assert.match(customerLargeQuantity, /name="standardBinCount"[^>]*value="7"/);
    assert.doesNotMatch(customerLargeQuantity, /name="planChoice"|name="planId"/);
    assert.doesNotMatch(render(ui.Billing, '/billing'), /Inline section navigation/);
    assert.match(render(ui.Billing, '/billing'), /Manage Billing Status/);
    const billingStatus = render(ui.Billing, '/billing?view=billing-status');
    assert.match(billingStatus, /Back to Client Billing/);
    assert.match(billingStatus, /Select all matching/);
    assert.match(billingStatus, /Activate Selected/);
    assert.match(billingStatus, /Pause Selected/);
    assert.match(render(ui.Billing, '/billing?view=account&customer=12345'), /Back to Client Billing/);
    assert.match(render(ui.Account, '/billing?view=account&customer=12345&action=payment', { customerId: '12345' }), /Back to Customer Account/);
    assert.match(render(ui.Users, '/users?view=new'), /Back to User Manager/);
    const userForm = render(ui.UserForm, '/users?view=new', { open: true, mode: 'create', onSubmit() {}, onCancel() {} });
    assert.match(userForm, /User Role/);
    assert.match(userForm, /Phone Number \(optional\)/);
    assert.match(userForm, /<input(?=[^>]*name="staffPhone")(?=[^>]*maxlength="10")(?=[^>]*type="tel")[^>]*>/i);
    assert.doesNotMatch(userForm, /Work Title/);
    assert.match(userForm, /Menu Access/);
    for (const { title } of ui.staffMenuGroups) assert.ok(userForm.includes(`aria-label="Select all ${title} menus"`), title);
    assert.match(userForm, /Use Role Defaults/);
    assert.ok((userForm.match(/type="checkbox"/g) || []).length > 15);
    const checkedMenus = (markup) => (markup.match(/<input(?![^>]*aria-label="Select all)(?=[^>]*type="checkbox")(?=[^>]*\bchecked="")[^>]*>/g) || []).length;
    assert.equal(checkedMenus(userForm), ui.defaultMenuAccessForRole('Driver').length);
    const enumeratorsCheckbox = (markup) => {
      const label = markup.match(/<label\b[^>]*>(?:(?!<\/label>).)*>Enumerators(?: \(not available for this role\))?<\/span><\/label>/s)?.[0];
      assert.ok(label, 'Enumerators is visible in Menu Access');
      return label.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0] || '';
    };
    assert.match(userForm, /Enumerators \(not available for this role\)/);
    assert.match(enumeratorsCheckbox(userForm), /\bdisabled=""/);
    assert.doesNotMatch(enumeratorsCheckbox(userForm), /\bchecked=""/);
    const supportForm = (menuAccess) => render(ui.UserForm, '/users?view=edit', { open: true, mode: 'edit',
      initialValues: { workTitle: 'support', role: 'Support', menuAccess }, onSubmit() {}, onCancel() {} });
    assert.equal(checkedMenus(supportForm(['support-tickets'])), 1);
    const tallyCheckbox = supportForm(null).match(/<label\b[^>]*>(?:(?!<\/label>).)*>Record Bin Pickup<\/span><\/label>/s)?.[0];
    assert.ok(tallyCheckbox);
    assert.doesNotMatch(tallyCheckbox, /\b(disabled|checked)=""/);
    assert.deepEqual(ui.visibleStaffMenus('Support', ['driver-tally']).map(({ key }) => key), ['driver']);
    assert.match(enumeratorsCheckbox(supportForm(ui.defaultMenuAccessForRole('Support'))), /\bchecked=""/);
    assert.doesNotMatch(enumeratorsCheckbox(supportForm(['support-tickets'])), /\b(disabled|checked)=""/);
    const support = ui.appMenuGroups.flatMap((group) => group.children).find((item) => item.id === 'management-support');
    assert.deepEqual([support.type, support.url, support.children], ['item', '/management/support/dashboard', undefined]);
    assert.equal(ui.roleDefaultRoute('Support'), support.url);
    global.localStorage = { getItem: (key) => key === 'admin_role' ? 'Support' : null };
    const supportHome = render(ui.SupportWorkspace, support.url);
    assert.ok(supportHome.indexOf('Open Enumerators') < supportHome.indexOf('Open Ticket Management'));
    for (const label of ['Enumerators', 'Ticket Management', 'Customer Issue Detail', 'Reports']) assert.ok(supportHome.includes(`Open ${label}`), label);
    assert.equal((supportHome.match(/<button\b/g) || []).length, 4);
    assert.match(supportHome, /<button[^>]*aria-label="Open Enumerators"[^>]*>.*Register or update customers.*<\/button>/);
    for (const icon of ['GroupsOutlined', 'ConfirmationNumberOutlined', 'SpeakerNotesOutlined']) {
        assert.ok(supportHome.includes(`data-testid="${icon}Icon"`), icon);
    }
    assert.doesNotMatch(supportHome, /Inline section navigation|Open Dashboard|User Manager/);
    const supportEnumerators = render(ui.SupportWorkspace, `${support.url}?view=field`);
    assert.match(supportEnumerators, /Back to Support/);
    assert.match(supportEnumerators, /My Work Today/);
    assert.match(render(ui.SupportWorkspace, `${support.url}?view=field-new`), /Back to Enumerators/);
    assert.match(render(ui.SupportWorkspace, `${support.url}?view=dashboard`), /Open Enumerators/);
    assert.match(render(ui.SupportWorkspace, `${support.url}?view=tickets`), /Back to Support/);
    assert.match(render(ui.SupportWorkspace, `${support.url}?view=ticket-new`), /Back to Ticket Management/);
    assert.match(render(ui.SupportWorkspace, `${support.url}?view=issue-detail`), /Sample complaint only/);
    for (const view of ['users', 'user-new', 'user-edit']) {
        assert.equal(ui.isRemovedSupportUserView(view), true);
        assert.equal(ui.inlineView(`?view=${view}`, 'view', ui.supportNavigation.sections), '');
        assert.deepEqual(ui.legacySupportDestination({ search: `?view=${view}&user=12&source=old`, hash: '#staff' }),
            { pathname: support.url, search: '?source=old', hash: '#staff' });
    }
    assert.deepEqual(ui.legacySupportDestination({ search: '?view=edit&user=12', hash: '#staff' }, 'users'),
        { pathname: support.url, search: '', hash: '#staff' });
    assert.equal(ui.allAppPages.some((page) => page.path === '/management/support/users'), false);
    assert.equal(ui.inlineParent({ pathname: support.url, search: '?view=field-edit&customer=12345&source=field' }, ui.supportNavigation).target.search,
        '?view=field&source=field');
    global.localStorage = { getItem: (key) => key === 'admin_role' ? 'Admin' : null };
    assert.match(render(ui.Configuration, '/configuration?view=new-category'), /Back to Client Categories/);
    assert.match(render(ui.Zones, '/zones?view=new-zone'), /Back to Zones &amp; Routes/);
    const zoneForm = render(ui.ZoneForm, '/', { open: true, onSubmit() {}, onCancel() {} });
    assert.match(zoneForm, /value="Assigned on save"/);
    assert.match(zoneForm, /Tag Abbreviation/);
    const savedZoneForm = render(ui.ZoneForm, '/', { open: true,
      initialValues: { name: 'West', city: 'Accra', zone_code: 'ZONE1', abbreviation: 'TM4', status: 'active' }, onSubmit() {}, onCancel() {} });
    assert.match(savedZoneForm, /<input[^>]*name="abbreviation"[^>]*readonly[^>]*value="TM4"/i);
    assert.match(zoneForm, /Zone boundaries are optional/);
    assert.match(zoneForm, /Add Boundary/);
    assert.doesNotMatch(zoneForm, /Edit zone boundary/);
    const boundaryEditor = render(ui.ZoneBoundaryMapField, '/', {
      value: { type: 'Polygon', coordinates: [[[-0.3, 5.6], [-0.2, 5.6], [-0.2, 5.7], [-0.3, 5.6]]] }, onChange() {}
    });
    for (const label of ['Boundary Point', 'Remove Selected Point', 'Clear Boundary', '3 boundary points selected']) assert.ok(boundaryEditor.includes(label), label);
    assert.match(render(ui.Drivers, '/drivers?view=new-driver'), /Back to Driver Assignment/);
    assert.match(render(ui.Drivers, '/drivers?fleetView=assignment'), /Back to Route Assignments &amp; Vehicles/);
    assert.ok(ui.appMenuGroups.every((group) => group.children.every((item) => item.type === 'item' && !item.children)));
    const workspaces = Object.fromEntries(ui.workspaceMenus.map((workspace) => [workspace.key, workspace]));
    assert.equal(workspaces.manager.cards.at(-1).id, 'admin-settings');
    const paths = ui.workspaceMenus.flatMap(({ cards }) => cards.map(({ path }) => path));
    assert.equal(new Set(paths).size, paths.length);
    assert.ok(paths.every((path) => ui.allAppPages.some((page) => page.path === path)));
    const managerMenu = render(ui.WorkspaceMenu, '/management/manager', { workspace: workspaces.manager, panels: {} });
    assert.match(managerMenu, /aria-label="Open Reports"/);
    assert.match(managerMenu, /aria-label="Open Operations: Field Tracking"/);
    assert.doesNotMatch(managerMenu, /Inline section navigation/);
    const workspaceReports = { workspace: workspaces.manager, panels: { 'admin-reports': React.createElement(ui.Reports) } };
    assert.match(render(ui.WorkspaceMenu, '/management/manager?panel=admin-reports', workspaceReports), /Back to Manager/);
    const nestedWorkspaceReport = render(ui.WorkspaceMenu, '/management/manager?panel=admin-reports&view=customer-notes', workspaceReports);
    assert.match(nestedWorkspaceReport, /Back to Reports/);
    assert.doesNotMatch(nestedWorkspaceReport, /Back to Manager/);
    const observedOrigin = { pathname: '/management/manager', search: '?panel=admin-reports&view=observed-bins&ref=ops', hash: '#bins' };
    const observedEdit = ui.inlineDestination(observedOrigin, ui.observedBinsNavigation, 'edit', { customer: 'PP002' });
    assert.deepEqual(observedEdit, { ...observedOrigin, search: `${observedOrigin.search}&observedCustomer=edit&customer=PP002` });
    assert.deepEqual(ui.inlineParent(observedEdit, ui.observedBinsNavigation).target, observedOrigin);
    const observedDetails = ui.inlineDestination(observedOrigin, ui.observedBinsNavigation, 'details', { customer: 'PP002' });
    assert.deepEqual(ui.inlineParent(observedDetails, ui.observedBinsNavigation).target, observedOrigin);
    for (const [location, title] of [[observedEdit, 'Edit Customer'], [observedDetails, 'Customer Details']]) {
      const customerView = render(ui.WorkspaceMenu, `${location.pathname}${location.search}${location.hash}`, workspaceReports);
      assert.match(customerView, new RegExp(title));
      assert.match(customerView, /Back to Observed Bins/);
      assert.doesNotMatch(customerView, /Back to Customer List|Back to Customer Details|Back to Reports/);
    }
    assert.deepEqual(ui.legacyWorkspaceDestination({ search: '?view=review-client&activity=12&ref=ops', hash: '#review' },
        workspaces.manager, workspaces.manager.cards.find(({ id }) => id === 'admin-reports')),
    { pathname: '/management/manager', search: '?view=review-client&activity=12&ref=ops&panel=admin-reports', hash: '#review' });
    assert.equal(ui.inlineParent({ pathname: '/management/manager', search: '?panel=admin-reports&tab=activity&ref=ops' },
        ui.workspaceNavigation(workspaces.manager)).target.search, '?ref=ops');
    const driverMenu = render(ui.WorkspaceMenu, '/management/driver', { workspace: workspaces.driver, panels: {} });
    assert.match(driverMenu, /Supervisor \/ Driver/);
    assert.match(driverMenu, /aria-label="Open Assigned Pickups"/);
    assert.doesNotMatch(driverMenu, /Open Dashboard/);
    global.localStorage = { getItem: (key) => key === 'admin_role' ? 'Driver' : null };
    assert.match(render(ui.WorkspaceMenu, '/management/driver', { workspace: workspaces.driver, panels: {} }), /Open Record Bin Pickup/);
    assert.match(render(ui.RecordBinPickup, '/management/driver?panel=driver-tally'), /Search customer name or tag/);
    global.localStorage = { getItem: (key) => key === 'admin_role' ? 'Admin' : null };
    const accountantMenu = render(ui.WorkspaceMenu, '/management/accountant', { workspace: workspaces.accountant, panels: {} });
    assert.match(accountantMenu, /aria-label="Open Fuel &amp; Cheques"/);
    assert.match(accountantMenu, /aria-label="Open Client Billing"/);
    assert.match(accountantMenu, /aria-label="Open Plan Change Requests"/);
    assert.match(accountantMenu, /aria-label="Open Tally Billing"/);
    const tallyReview = render(ui.TallyBilling, '/management/accountant?panel=accountant-tally&view=review&request=1');
    assert.match(tallyReview, /Back to Tally Billing/);
    assert.match(tallyReview, /Loading request/);
    assert.doesNotMatch(managerMenu, /Open Client Billing|Open Plan Change Requests/);
    assert.deepEqual(ui.legacyWorkspaceDestination({ search: '?panel=manager-billing&view=billing-status', hash: '#clients' },
        workspaces.accountant, workspaces.accountant.cards.find(({ id }) => id === 'manager-billing')),
    { pathname: '/management/accountant', search: '?panel=manager-billing&view=billing-status', hash: '#clients' });
    assert.deepEqual(ui.visibleStaffMenus('Accountant', ['manager-billing', 'manager-plan-requests']).map(({ key }) => key), ['accountant']);
    assert.doesNotMatch(accountantMenu, /Open Dashboard/);
    assert.deepEqual(ui.visibleStaffMenus('Support', ['support-field']).map(({ key }) => key), ['support']);
    assert.deepEqual(ui.visibleStaffMenus('Support', []).map(({ key }) => key), []);
    assert.deepEqual(ui.visibleStaffMenus('Support', ['manager-field-operations']).map(({ key }) => key), []);
    const { effectiveMenuAccess, validateMenuAccess } = require('../../server/utils/staffMenuAccess');
    const staffCardIds = ui.staffMenuGroups.flatMap(({ cards }) => cards.map(({ id }) => id));
    const adminCardIds = [...ui.allowedStaffCardIds('Admin')];
    assert.deepEqual(JSON.parse(validateMenuAccess(adminCardIds, 'Admin')), adminCardIds);
    assert.equal(staffCardIds.includes('support-users'), false);
    assert.throws(() => validateMenuAccess(['support-users'], 'Admin'));
    assert.deepEqual(effectiveMenuAccess('["support-users","support-tickets"]', 'Support'), ['support-tickets']);
    assert.deepEqual(effectiveMenuAccess('["support-users"]', 'Admin'), ['admin-users']);
    for (const [role, key] of [['Manager', 'manager'], ['Admin', 'admin'], ['Driver', 'driver'], ['Supervisor', 'driver'],
        ['Accountant', 'accountant'], ['Support', 'support']]) {
      assert.deepEqual(ui.defaultMenuAccessForRole(role), ui.staffMenuGroups.find((group) => group.key === key).cards.map(({ id }) => id));
      assert.doesNotThrow(() => validateMenuAccess(ui.defaultMenuAccessForRole(role), role));
    }
    assert.deepEqual(ui.defaultMenuAccessForRole('Staff'), ['support-field']);
    const supportIds = ui.staffMenuGroups.find(({ key }) => key === 'support').cards.map(({ id }) => id);
    assert.deepEqual(ui.setMenuGroupAccess(['admin-users'], supportIds, true), ['admin-users', ...supportIds]);
    assert.deepEqual(ui.setMenuGroupAccess(['admin-users', ...supportIds], supportIds, false), ['admin-users']);
    assert.deepEqual(ui.setMenuGroupAccess(['admin-users', 'admin-configuration', 'support-field'],
      ['admin-users', 'admin-configuration'], false, ['admin-users']), ['admin-users', 'support-field']);
    const restricted = (Component, menuAccess, props) => () => React.createElement(ui.MainContext.Provider, {
      value: { role: 'Support', menuAccess }
    }, React.createElement(Component, props));
    const fieldOnly = restricted(ui.SupportWorkspace, ['support-field']);
    const filteredSupport = render(fieldOnly, support.url);
    assert.match(filteredSupport, /Open Enumerators/);
    assert.doesNotMatch(filteredSupport, /Open Ticket Management|Open User Manager/);
    assert.match(render(fieldOnly, `${support.url}?view=ticket-new`), /This page is not assigned/);
    assert.doesNotMatch(filteredSupport, /Open Reports/);
    assert.match(render(fieldOnly, `${support.url}?view=reports`), /This page is not assigned/);
    const personalReports = render(restricted(ui.SupportWorkspace, ['support-reports']), `${support.url}?view=reports`);
    assert.match(personalReports, /Back to Support/);
    assert.match(personalReports, /role="tab"[^>]*>Enumeration Review/);
    assert.match(personalReports, /Your latest save for each client/);
    assert.doesNotMatch(personalReports, /All enumerators|Open Review|Confirm Client/);
    const reportsOnly = restricted(ui.WorkspaceMenu, ['admin-reports'], workspaceReports);
    assert.match(render(reportsOnly, '/management/manager'), /Open Reports/);
    assert.doesNotMatch(render(reportsOnly, '/management/manager'), /Open Settings/);
    assert.match(render(reportsOnly, '/management/manager?panel=admin-settings'), /This page is not assigned/);
    const blockedObservedEdit = render(reportsOnly, `${observedEdit.pathname}${observedEdit.search}`);
    assert.match(blockedObservedEdit, /Customer Management menu access is required/);
    assert.match(blockedObservedEdit, /Back to Observed Bins/);
    assert.doesNotMatch(blockedObservedEdit, /Loading customer form/);
    assert.equal(workspaces.manager.cards.some((item) => item.id === 'admin-dashboard'), false);
    console.log('Inline navigation checks passed: hidden root controls, shared/disabled Back, parent fallbacks, preserved query/hash, nested/direct links, form/detail rendering and Settings last in Manager. No API calls.');
  } finally {
    if (previousStorage === undefined) delete global.localStorage;
    else global.localStorage = previousStorage;
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
