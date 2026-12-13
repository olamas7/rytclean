import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { useLocation } from 'react-router-dom';
import { Add, Edit, Groups, People, Public, Refresh } from '@mui/icons-material';
import { Alert, Box, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Paper, Skeleton, Stack, Typography } from '@mui/material';
import useInlineNavigation from 'utils/useInlineNavigation';
import { createCustomer, getCustomer, getCustomerPage, updateCustomer } from 'services/api/customersService';
import { getClientCategories } from 'services/api/clientCategoriesService';
import { getPlans } from 'services/api/plansService';
import { getZones } from 'services/api/zonesRoutesService';
import StatusBadge from 'ui-component/StatusBadge';
import RecordAttribution from 'ui-component/RecordAttribution';
import { PageHeader } from 'ui-component/PageLayout';
import InlineMenuCard from 'ui-component/InlineMenuCard';
import { AppTable, TableActionButton, TableFilter, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { FullscreenDialog } from 'utils/dialogs';
import { formatCurrency, formatDate } from 'utils/formatters';
import { customerAddressText } from 'utils/customerAddress';
import { STANDARD_PLAN_CODE, standardBinLabel } from 'constants/standardBins';
import { supportNavigation } from 'constants/supportSections';
import { observedBinsNavigation } from 'constants/reportSections';
import { LdButton } from 'utils/myButtons';
import CustomerForm from './components/CustomerForm';
import CustomerDetails from './components/CustomerDetails';
import CustomerAccount from 'views/Management/Accountant/CustomerAccount';
import { FieldShiftPanel, TodayFieldWork } from '../../Enumeration/FieldWorkspace';
import useFieldShift, { admittedFieldForm, canOpenFieldForm, fieldRoles } from '../../Enumeration/useFieldShift';

const hasLocation = (customer) => [customer.latitude, customer.longitude].every((value) => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value)));
const apiMessage = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const emptyFilters = { status: 'all', zone: 'all', plan: 'all', category: 'all', enumeration: 'all' };
const CustomerLocationsMap = lazy(() => import('./components/CustomerLocationsMap'));
const sections = {
    list: { label: 'Customer List' },
    field: { label: 'Enumerators' },
    'field-new': { label: 'New Customer', parent: 'field' },
    'field-edit': { label: 'Edit Customer', parent: 'field' },
    new: { label: 'New Customer', parent: 'list' },
    details: { label: 'Customer Details', parent: 'list', contextKeys: ['customer'] },
    edit: { label: 'Edit Customer', parent: 'details' },
    account: { label: 'Customer Account', parent: 'details' }
};

const CustomerManagement = ({ inSupport = false, inObservedBins = false }) => {
    const location = useLocation();
    const [list, setList] = useState(null);
    const [customer, setCustomer] = useState(null);
    const [zones, setZones] = useState([]);
    const [plans, setPlans] = useState([]);
    const [categories, setCategories] = useState([]);
    const [query, setQuery] = useState('');
    const [filters, setFilters] = useState(emptyFilters);
    const [search, setSearch] = useState('');
    const [paging, setPaging] = useState({ page: 0, limit: 10 });
    const [sort, setSort] = useState({ id: '', direction: 'asc' });
    const [revision, setRevision] = useState(0);
    const [optionsRevision, setOptionsRevision] = useState(0);
    const [saving, setSaving] = useState(false);
    const [unavailablePhoto, setUnavailablePhoto] = useState(null);
    const navigation = inSupport ? supportNavigation : inObservedBins ? observedBinsNavigation : { sections, rootLabel: 'Customer Management', contextKeys: ['customer'] };
    const inline = useInlineNavigation({ ...navigation, blocked: saving });
    const customerId = inline.params.get('customer');
    const canViewBilling = ['Admin', 'Super Admin', 'Manager', 'Accountant'].includes(localStorage.getItem('admin_role'));
    const canUseField = fieldRoles.includes(localStorage.getItem('admin_role'));
    const inField = ['field', 'field-edit', 'field-new'].includes(inline.view);
    const tracker = useFieldShift(canUseField && inField);
    const listOpen = ['list', 'field'].includes(inline.view) && (!inField || canUseField);
    const fieldSearchPending = inField && Boolean(query.trim()) && query.trim() !== search;
    const activeFilters = inField ? emptyFilters : filters;
    const formMode = ['edit', 'field-edit'].includes(inline.view) ? 'edit' : 'create';
    const formOpen = ['new', 'edit', 'field-new', 'field-edit'].includes(inline.view);
    const fieldFormKey = inField && canUseField && formOpen ? `${location.key}:${inline.view}:${customerId || ''}` : null;
    const [openedFieldForm, setOpenedFieldForm] = useState(null);
    useEffect(() => setOpenedFieldForm((opened) => admittedFieldForm(opened, fieldFormKey, tracker.ready)), [fieldFormKey, tracker.ready]);
    const fieldFormAllowed = Boolean(fieldFormKey && openedFieldForm === fieldFormKey);
    const formAccessible = formOpen && (!inField || fieldFormAllowed);
    const needsCustomer = inline.view === 'details' || (formAccessible && formMode === 'edit');
    const selectedCustomer = customer?.id === customerId ? customer : null;
    const formPanel = useRef(null);
    const [allMapOpen, setAllMapOpen] = useState(false);
    const [registration, setRegistration] = useState(null);
    const [loading, setLoading] = useState(true);
    const [optionsLoading, setOptionsLoading] = useState(true);
    const [optionsError, setOptionsError] = useState('');
    const [detailLoading, setDetailLoading] = useState(Boolean(needsCustomer && customerId));
    const [detailError, setDetailError] = useState('');
    const savingRef = useRef(false);
    const [error, setError] = useState('');
    const [formError, setFormError] = useState('');
    const [tagConflict, setTagConflict] = useState(null);
    const [feedback, setFeedback] = useState(null);

    const loadData = () => { setRevision((value) => value + 1); setOptionsRevision((value) => value + 1); };
    const changePage = (values) => setPaging((current) => ({ ...current, page: 0, ...values }));
    useEffect(() => {
        const timer = setTimeout(() => {
            setSearch(query.trim());
            setPaging((current) => current.page === 0 ? current : { ...current, page: 0 });
        }, 250);
        return () => clearTimeout(timer);
    }, [query]);
    useEffect(() => {
        if (!listOpen || (inField && !search)) return undefined;
        const controller = new AbortController();
        setLoading(true);
        setError('');
        getCustomerPage({ ...activeFilters, ...paging, search, sort: sort.id, direction: sort.direction }, controller.signal).then((response) => {
            if (controller.signal.aborted) return;
            if (response.code !== 1) throw new Error(response.message || 'Unable to load customers.');
            setList(response);
        }).catch((err) => {
            if (!controller.signal.aborted) setError(apiMessage(err, 'Unable to load customers.'));
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [activeFilters, paging, search, sort, revision, listOpen, inField]);
    useEffect(() => {
        if (!needsCustomer || !customerId) return undefined;
        const controller = new AbortController();
        setDetailLoading(true);
        setDetailError('');
        getCustomer(customerId, controller.signal).then((response) => {
            if (controller.signal.aborted) return;
            if (response.code !== 1) throw new Error(response.message || 'Unable to load customer.');
            setCustomer(response.data);
        }).catch((err) => {
            if (!controller.signal.aborted) setDetailError(apiMessage(err, 'Unable to load customer.'));
        }).finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
        return () => controller.abort();
    }, [needsCustomer, customerId, revision]);
    useEffect(() => {
        let active = true;
        setOptionsLoading(true);
        setOptionsError('');
        Promise.all([getZones(), getPlans(), getClientCategories()]).then((responses) => {
            if (!active) return;
            const failed = responses.find((response) => response.code !== 1);
            if (failed) throw new Error(failed.message || 'Unable to load customer options.');
            setZones(responses[0].data);
            setPlans(responses[1].data);
            setCategories(responses[2].data);
        }).catch((err) => { if (active) setOptionsError(apiMessage(err, 'Unable to load customer options.')); })
            .finally(() => { if (active) setOptionsLoading(false); });
        return () => { active = false; };
    }, [optionsRevision]);
    useEffect(() => {
        if (formAccessible) {
            formPanel.current?.focus({ preventScroll: true });
            formPanel.current?.scrollIntoView({ block: 'start' });
        }
    }, [formAccessible, formMode]);

    const zoneOptions = zones.filter((zone) => zone.status === 'active').map((zone) => ({ value: zone.zone_code, label: zone.name, abbreviation: zone.abbreviation }));
    const standardPlan = plans.find((plan) => plan.planCode === STANDARD_PLAN_CODE && plan.status === 'active');
    const categoryOptions = categories.filter((category) => category.status === 'active').map((category) => ({ value: String(category.id), label: category.name }));
    const missingOptions = standardPlan?.amount == null || !categoryOptions.length || !zoneOptions.length;

    const openDetails = (customer) => {
        setFeedback(null);
        inline.open('details', { customer: customer.id });
    };
    const openForm = (customer = null) => {
        if (inField && !canOpenFieldForm(tracker)) return;
        setFormError('');
        setTagConflict(null);
        setUnavailablePhoto(null);
        setFeedback(null);
        inline.open(inField ? (customer ? 'field-edit' : 'field-new') : (customer ? 'edit' : 'new'), customer ? { customer: customer.id } : {});
    };
    const closeForm = () => { if (!savingRef.current) inline.back(); };

    const handleSubmitCustomer = async (values) => {
        // No fresh-fix check at submission: finish the form already admitted to this shift.
        if (savingRef.current || (formMode === 'edit' && !selectedCustomer)) return;
        savingRef.current = true;
        setSaving(true);
        setFormError('');
        const { location, ...details } = values;
        try {
            const payload = { ...details, latitude: location.latitude, longitude: location.longitude, locationAddress: location.locationAddress || '' };
            const response = formMode === 'edit' ? await updateCustomer(selectedCustomer.id, payload) : await createCustomer(payload);
            if (response.code !== 1) throw new Error(response.message || 'Unable to save customer.');
            // Close after a confirmed save; refresh failure must not encourage duplicate creation.
            inline.close();
            if (formMode === 'create' && response.data?.id) setRegistration(response.data);
            else setFeedback({ type: 'success', message: response.message || 'Customer saved successfully.' });
            setRevision((value) => value + 1);
        } catch (err) {
            const existingCustomer = err.response?.data?.existingCustomer;
            if (existingCustomer && details.existingTagId) {
                setTagConflict({ tag: details.existingTagId.toUpperCase(), customer: existingCustomer });
                return;
            }
            const type = err.response?.data?.photoType;
            if (['house', 'bin'].includes(type)) {
                setUnavailablePhoto({ type, uploadId: details[`${type}Photo`]?.uploadId });
            }
            setFormError(apiMessage(err, 'Unable to save customer. Your changes have been kept.'));
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    const columns = [
        { id: 'fullName', label: 'Customer', sortable: true, render: (customer) => <TablePrimaryText fontSize={14} primary={inField && !tracker.ready
            ? customer.fullName?.toUpperCase() :
            <LdButton variant="text" aria-label={`${inField ? 'Edit' : 'View details for'} ${customer.fullName}`} onClick={() => (inField ? openForm(customer) : openDetails(customer))}
                sx={{ p: 0, minWidth: 0, color: 'inherit', font: 'inherit', textAlign: 'left', textTransform: 'none', '&:hover': { textDecoration: 'underline' } }}>
                {customer.fullName?.toUpperCase()}
            </LdButton>
        } secondary={customer.id} /> },
        { id: 'phone', label: 'Contact', sortable: true, render: (customer) => <TablePrimaryText fontSize={14} primary={customer.phone} secondary={customer.email} /> },
        { id: 'categoryName', label: 'Category / Zone', sortable: true, render: (customer) => <TablePrimaryText fontSize={14} primary={customer.categoryName || 'Not assigned'} secondary={customer.zoneName || customer.zoneId || 'No zone assigned'} /> },
        { id: 'standardBinCount', label: 'Standard Plan / Joined', sortable: true, render: (customer) => <TablePrimaryText fontSize={14} primary={standardBinLabel(customer)} secondary={<>
            Joined {formatDate(customer.joinedDate)}
            {customer.customRateCents != null && <> · {formatCurrency(Number(customer.customRateCents) / 100)}/month</>}
            {customer.pendingPlanId && <><br />Next: {customer.pendingPlanName || customer.pendingPlanId} · {formatDate(customer.pendingPlanDate)}</>}
        </>} /> },
        { id: 'locationAddress', label: 'Location', render: (customer) => {
            const address = customerAddressText(customer);
            return <Box sx={{ minWidth: 160, maxWidth: 260, overflowWrap: 'anywhere' }}>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-line' }}>{customer.locationAddress || address || (hasLocation(customer) ? 'Map pin saved' : 'Not set')}</Typography>
                {customer.locationAddress && address && address !== customer.locationAddress && <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>{address}</Typography>}
            </Box>;
        } },
        { id: 'status', label: 'Status', sortable: true, render: (customer) => <Stack spacing={0.5} alignItems="flex-start"><StatusBadge label={customer.status} size="medium" />
            {customer.enumerationReviewStatus === 'follow_up' && <StatusBadge label="Follow-up Required" />}</Stack> },
        { id: 'attribution', label: 'Staff Activity', render: (customer) => <RecordAttribution {...customer} createdLabel="Registered" /> },
        { id: 'actions', label: 'Edit', align: 'right', render: (customer) => <TableActionButton label={`Edit ${customer.fullName}`} icon={<Edit />}
            disabled={inField && !tracker.ready} tooltip={inField && !tracker.ready ? 'Start or resume location sharing before editing' : 'Edit customer'}
            onClick={() => openForm(customer)} /> }
    ];

    const filterSelect = (name, label, options) => (
        <TableFilter key={name} label={label} allLabel={name === 'status' ? 'All statuses' : undefined} value={filters[name]} onChange={(value) => { setFilters((prev) => ({ ...prev, [name]: value })); changePage({}); }} options={options} />
    );
    const openWorkspace = (view) => {
        setQuery(''); setSearch(''); setList(null); setError(''); setFeedback(null); setFilters(emptyFilters);
        setSort({ id: '', direction: 'asc' }); setPaging({ page: 0, limit: 10 });
        inline.open(view);
    };
    if (!inline.view) return <Box sx={{ p: { xs: 1, md: 2 } }}>
        <PageHeader title="Customer Management" description="Choose the field workspace or browse the full customer list." />
        <Grid container spacing={2}>
            <Grid item xs={12} sm={6}>
                <InlineMenuCard label="Enumerators" description="Start your field shift, search clients, and see your work and bin totals for today."
                    icon={<Groups />} onOpen={() => openWorkspace('field')} disabled={!canUseField} disabledReason="Field staff or manager access is required." />
            </Grid>
            <Grid item xs={12} sm={6}>
                <InlineMenuCard label="Customer List" description="Browse, filter, view, and manage all customer records."
                    icon={<People />} tone="info" onOpen={() => openWorkspace('list')} />
            </Grid>
        </Grid>
    </Box>;
    if (inField && !canUseField) return <Box sx={{ p: 2 }}><PageHeader title="Enumerators" inlineNavigation={inline.navigation} />
        <Alert severity="info">Field staff or manager access is required.</Alert></Box>;

    if (inline.view === 'account' && customerId && canViewBilling) return <CustomerAccount key={customerId} customerId={customerId} onBack={inline.back} backLabel="Customer Details" />;
    if (inline.view === 'account') return <Box sx={{ p: { xs: 1, md: 2 } }}>
        <PageHeader title="Customer Account" inlineNavigation={inline.navigation} />
        <Alert severity="info">{customerId ? 'Financial account access is required.' : 'Select a customer to view their account.'}</Alert>
    </Box>;

    if (inline.view === 'details') return <Box sx={{ p: { xs: 1, md: 2 } }}>
        {!detailLoading && !detailError && selectedCustomer ? <CustomerDetails key={customerId} customer={selectedCustomer} navigation={inline.navigation}
            canViewBilling={canViewBilling} hasLocation={hasLocation(selectedCustomer)} onEdit={() => openForm(selectedCustomer)}
            onAccount={() => inline.open('account', { customer: customerId })}
            feedback={feedback && <Alert severity={feedback.type}>{feedback.message}</Alert>} /> : <>
            <PageHeader title="Customer Details" inlineNavigation={inline.navigation} />
            {detailLoading ? <Skeleton variant="rounded" height={340} aria-label="Loading customer details" /> : detailError
                ? <Alert severity="error" action={<LdButton variant="outlined" onClick={loadData}>Retry</LdButton>}>{detailError}</Alert>
                : <Alert severity="warning">Customer not found. Return to Customers and select a customer.</Alert>}
        </>}
    </Box>;

    if (formOpen && !formAccessible) return <Box sx={{ p: { xs: 1, md: 2 } }}>
        <PageHeader title={formMode === 'edit' ? 'Edit Customer' : 'New Customer'} inlineNavigation={inline.navigation} />
        <FieldShiftPanel tracker={tracker} />
    </Box>;

    if (formAccessible) return (
        <Box ref={formPanel} tabIndex={-1} sx={{ p: { xs: 1, md: 2 }, outline: 'none' }}>
            <PageHeader title={formMode === 'edit' ? 'Edit Customer' : 'New Customer'} inlineNavigation={inline.navigation} />
            {inField && <Alert severity="info" sx={{ mb: 2 }}>{tracker.ready ? 'Field shift location sharing is on.'
                : 'You can finish and save this form. Resume location sharing before starting another customer.'}</Alert>}
            {formMode === 'edit' && selectedCustomer?.enumerationReviewStatus === 'follow_up' && <Alert severity="info" sx={{ mb: 2 }}>Enumeration follow-up: {selectedCustomer.enumerationReviewNote}</Alert>}
            {(optionsError || (needsCustomer && detailError)) && <Stack spacing={1} sx={{ mb: 2 }}><Alert severity="error">{optionsError || detailError}</Alert><LdButton variant="outlined" onClick={loadData} loading={optionsLoading || detailLoading}>Retry</LdButton></Stack>}
            <Paper variant="outlined" sx={{ borderRadius: 2, p: { xs: 1, md: 2 }, maxWidth: 1100, mx: 'auto' }}>
                {optionsLoading || (needsCustomer && (detailLoading || (customerId && !selectedCustomer && !detailError))) ? <Skeleton variant="rounded" height={400} aria-label="Loading customer form" /> : !optionsError && (formMode === 'create' || (selectedCustomer && !detailError)) ? (
                    <CustomerForm key={selectedCustomer?.id || 'new'} open onSubmit={handleSubmitCustomer} onCancel={closeForm} loading={saving}
                        unavailablePhoto={unavailablePhoto} mode={formMode} initialValues={selectedCustomer} zoneOptions={zoneOptions} standardPlan={standardPlan}
                        categoryOptions={categoryOptions} error={formError} tagConflict={tagConflict} onOpenExisting={inField ? (tracker.ready ? openForm : undefined) : openDetails}
                        onDeviceLocation={inField ? tracker.sendFix : undefined} />
                ) : !optionsError && !detailError ? <Alert severity="warning">Customer not found. Return to the customer list and choose a valid customer.</Alert> : null}
            </Paper>
        </Box>
    );

    return (
        <Box sx={{ p: { xs: 1, md: 2 } }}>
            <PageHeader title={inField ? 'Enumerators' : 'Customer List'} inlineNavigation={inline.navigation} description={inField ? 'Search by name, phone or customer ID to update an existing record.' : 'Select a customer to view their details, pickup location and staff activity.'} actions={<>
                <LdButton startIcon={<Add />} onClick={() => openForm()} disabled={(inField && !tracker.ready) || optionsLoading || Boolean(optionsError) || missingOptions}
                    tooltip={inField && !tracker.ready ? 'Start or resume location sharing before adding a customer'
                        : missingOptions && !optionsLoading && !optionsError ? 'An active zone, client category and Standard Plan rate are required' : ''}>Add Customer</LdButton>
                {!inField && <LdButton variant="outlined" startIcon={<Public />} onClick={() => setAllMapOpen(true)} tooltip="Search and filter customer locations on the map">View on Map</LdButton>}
                {!inField && <LdButton variant="outlined" startIcon={<Refresh />} onClick={loadData} loading={loading}>Refresh</LdButton>}
            </>} />
            {feedback && <Alert severity={feedback.type} sx={{ mb: 2 }}>{feedback.message}</Alert>}
            {optionsError && <Alert severity="warning" sx={{ mb: 2 }}>{optionsError}</Alert>}
            {!optionsLoading && !optionsError && missingOptions && <Alert severity="warning" sx={{ mb: 2 }}>An active zone, client category and Standard Plan rate are required to add a customer.</Alert>}
            {inField && <Box sx={{ mb: 2 }}><FieldShiftPanel tracker={tracker} /></Box>}
            <AppTable columns={inField ? columns.filter(({ id }) => ['fullName', 'phone', 'categoryName', 'status', 'actions'].includes(id)) : columns}
                rows={inField && (!query.trim() || fieldSearchPending) ? [] : list?.data || []} onRowClick={inField ? (tracker.ready ? openForm : undefined) : openDetails} ariaLabel="Customers"
                loading={fieldSearchPending || (!(inField && !query.trim()) && loading)} error={inField && (!query.trim() || fieldSearchPending) ? '' : error} onRetry={loadData} minWidth={inField ? 590 : 980} fontSize={14}
                serverPage={{ total: list?.total ?? 0, page: list?.page ?? 0, limit: list?.limit ?? 10, sort,
                    onPage: (page) => changePage({ page }), onLimit: (limit) => changePage({ limit }), onSort: (value) => { setSort(value); changePage({}); } }}
                emptyTitle={inField && !query.trim() ? 'Search for a client' : search || inField || Object.values(filters).some((value) => value !== 'all') ? 'No matching customers' : 'No customers yet'}
                emptyDescription={inField && !query.trim() ? 'Enter a name, phone or customer ID to find an existing client.' : 'Try changing your search or filters, or add a customer.'}
                toolbar={<TableToolbar title={inField ? 'Find Clients' : 'Customers'} count={loading || error || fieldSearchPending || (inField && !query.trim()) ? undefined : list?.total} searchValue={query} onSearchChange={setQuery} searchLabel="Search customers" filters={!inField && <>
                    {filterSelect('status', 'Status', [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }])}
                    {filterSelect('category', 'Categories', categories.map((item) => ({ value: String(item.id), label: item.name })))}
                    {filterSelect('zone', 'Zones', zones.map((item) => ({ value: item.zone_code, label: item.name })))}
                     {filterSelect('plan', 'Plans', plans.map((item) => ({ value: item.planCode, label: item.name })))}
                     {filterSelect('enumeration', 'Enumeration', [{ value: 'follow_up', label: 'Follow-up Required' }])}
                 </>} actions={<LdButton variant="text" onClick={() => { setQuery(''); setSearch(''); setFilters(emptyFilters); changePage({}); }}>Reset</LdButton>} />}
            />
            {inField && <Box sx={{ mt: 3 }}><TodayFieldWork revision={revision} onEdit={openForm} editDisabled={!tracker.ready} /></Box>}
            <Dialog open={Boolean(registration)} onClose={() => setRegistration(null)} fullWidth maxWidth="xs" aria-labelledby="registered-tag-title">
                <DialogTitle id="registered-tag-title">Customer Registered</DialogTitle>
                <DialogContent>
                    <Typography variant="body2">Customer Tag ID</Typography>
                    <Typography variant="h2" sx={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{registration?.id}</Typography>
                    {registration?.firstBill && <Stack spacing={1} sx={{ mt: 2 }}>
                        <Typography variant="h4">First month: {formatCurrency(registration.firstBill.amountCents / 100)}</Typography>
                        <Typography>{formatDate(registration.firstBill.periodStart)} – {formatDate(registration.firstBill.periodEnd)}</Typography>
                        <Typography>Bill {registration.firstBill.reference} · Due {formatDate(registration.firstBill.dueOn)}</Typography>
                        {registration.firstBill.amountCents > 0 && <Alert severity="info">Service starts after the bill is settled. The client can pay with their tag online, or billing staff can record a payment received in Client Billing.</Alert>}
                    </Stack>}
                </DialogContent>
                <DialogActions><LdButton onClick={() => setRegistration(null)} autoFocus>Done</LdButton></DialogActions>
            </Dialog>
            <FullscreenDialog open={allMapOpen} onClose={() => setAllMapOpen(false)} title="Customer Locations">
                {allMapOpen && <Suspense fallback={<Skeleton height={320} aria-label="Loading customer map" />}><CustomerLocationsMap initialFilters={filters} initialQuery={query}
                    zoneOptions={zones.map((item) => ({ value: item.zone_code, label: item.name }))}
                    planOptions={plans.map((item) => ({ value: item.planCode, label: item.name }))}
                    categoryOptions={categories.map((item) => ({ value: String(item.id), label: item.name }))} /></Suspense>}
            </FullscreenDialog>
        </Box>
    );
};

CustomerManagement.propTypes = { inSupport: PropTypes.bool, inObservedBins: PropTypes.bool };
export default CustomerManagement;
