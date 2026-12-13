import { useCallback, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Alert, Box, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material';
import { getSubscriptionStatuses, updateSubscriptionStatuses } from 'services/api/billingService';
import { PageHeader } from 'ui-component/PageLayout';
import StatusBadge from 'ui-component/StatusBadge';
import { AppTable, TableFilter, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { MediumDialog } from 'utils/dialogs';
import { formatDate } from 'utils/formatters';
import { LdButton } from 'utils/myButtons';

const filters = [{ value: 'not_activated', label: 'Not activated' }, { value: 'activated', label: 'Activated' }];
const actionLabels = { activate: 'Activate Billing', pause: 'Pause Billing' };
const isActivated = (row) => row.billingStatus === 'active';
const customerColumn = { id: 'fullName', label: 'Customer', render: (row) => <TablePrimaryText primary={row.fullName} secondary={row.id} /> };
const billDateColumn = { id: 'firstBillDate', label: 'First Bill Date', render: (row) => formatDate(row.firstBillDate) };
const pendingError = (error) => error.response?.data?.message || error.message;

export default function BulkBillingStatus({ navigation, onSavingChange, onChanged }) {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState('not_activated');
    const [search, setSearch] = useState('');
    const [selection, setSelection] = useState(new Set());
    const [confirmation, setConfirmation] = useState(null);
    const [saving, setSaving] = useState(false);
    const [result, setResult] = useState(null);
    const lock = useRef(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        setSelection(new Set());
        try {
            const response = await getSubscriptionStatuses();
            if (response.code !== 1) throw new Error(response.message || 'Unable to load billing status.');
            setData(response.data);
        } catch (err) {
            setError(pendingError(err));
        } finally {
            setLoading(false);
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const term = search.trim().toLowerCase();
    const rows = (data?.accounts || []).filter((row) => (filter === 'all' || isActivated(row) === (filter === 'activated'))
        && (!term || [row.fullName, row.id].some((value) => String(value || '').toLowerCase().includes(term))));
    const selectable = (row) => isActivated(row) || Boolean(data?.billingLive && !row.activationIssue && row.firstBillDate);
    const eligible = rows.filter(selectable);
    const selected = eligible.filter((row) => selection.has(row.id));
    const readyToActivate = selected.filter((row) => !isActivated(row));
    const readyToPause = selected.filter(isActivated);
    const allSelected = !!eligible.length && selected.length === eligible.length;
    const partial = !!selected.length && !allSelected;
    const blocked = loading || Boolean(error) || saving;
    const toggle = (id, checked) => setSelection((old) => {
        const next = new Set(old);
        if (checked) next.add(id);
        else next.delete(id);
        return next;
    });
    const open = (action, accounts) => {
        setResult(null);
        setConfirmation({ action, accounts });
    };
    const close = () => { if (!lock.current) setConfirmation(null); };
    const submit = async () => {
        if (lock.current || !confirmation) return;
        const { action, accounts } = confirmation;
        lock.current = true;
        setSaving(true);
        onSavingChange(true);
        const summary = { action, changed: 0, skipped: [], error: '' };
        try {
            const batchSize = 200;
            for (let start = 0; start < accounts.length; start += batchSize) {
                const batch = accounts.slice(start, start + batchSize).map(({ id, revision, firstBillDate }) => ({ id, revision, firstBillDate }));
                const response = await updateSubscriptionStatuses(action, batch);
                if (response.code !== 1) throw new Error(response.message || 'Unable to update the selected accounts.');
                summary.changed += response.data.changed.length;
                summary.skipped.push(...response.data.skipped);
            }
        } catch (err) {
            summary.error = `${pendingError(err)} Some updates could not be confirmed. Review the refreshed list before retrying.`;
        } finally {
            setResult(summary);
            setConfirmation(null);
            await Promise.all([load(), onChanged()]);
            lock.current = false;
            setSaving(false);
            onSavingChange(false);
        }
    };

    const columns = [
        { id: 'selected', label: 'Select', align: 'center', render: (row) => <Checkbox size="small" checked={selection.has(row.id)}
            disabled={blocked || !selectable(row)} inputProps={{ 'aria-label': `Select ${row.fullName} (${row.id})` }} onChange={(_, checked) => toggle(row.id, checked)} /> },
        customerColumn,
        { id: 'planName', label: 'Plan', render: (row) => row.planName || 'Not assigned' },
        { id: 'joinedDate', label: 'Registration Date', render: (row) => formatDate(row.joinedDate) },
        { id: 'billingStatus', label: 'Billing Status', render: (row) => <TablePrimaryText primary={
            <StatusBadge label={isActivated(row) ? 'activated' : row.billingStatus === 'paused' ? 'paused' : 'not activated'} />
        } secondary={row.activationIssue || row.holdReason} /> },
        { id: 'billDate', label: 'First / Next Bill', render: (row) => formatDate(isActivated(row) ? row.nextBillDate : row.activationIssue ? null : row.firstBillDate) }
    ];
    const savedNames = new Map((data?.accounts || []).map(({ id, fullName }) => [id, fullName]));
    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        <PageHeader title="Manage Billing Status" description="Activate or pause billing for selected clients." inlineNavigation={navigation} />
        {data && !data.billingLive && <Alert severity="info">Verification mode is on. You can review activation dates or pause billing. An administrator must allow billing before accounts can be activated.</Alert>}
        {result && <Alert severity={result.error || result.skipped.length ? 'warning' : 'success'}>
            {result.changed} {result.changed === 1 ? 'account' : 'accounts'} {result.action === 'activate' ? 'activated' : 'paused'}.
            {result.skipped.length > 0 && <Box component="details" sx={{ mt: 0.5 }}>
                <Box component="summary">{result.skipped.length} skipped — show reasons</Box>
                <Box component="ul" sx={{ my: 0.5 }}>
                    {result.skipped.map(({ id, reason }) => <li key={id}>{savedNames.get(id) || id}: {reason}</li>)}
                </Box>
            </Box>}
            {result.error && <Typography variant="body2">{result.error}</Typography>}
        </Alert>}
        <AppTable columns={columns} rows={rows} loading={loading} error={error} onRetry={load} minWidth={740} ariaLabel="Client billing status"
            emptyTitle="No matching clients" emptyDescription="Change your search or billing status filter."
            toolbar={<TableToolbar title="Clients" count={!loading && !error ? rows.length : undefined}
                searchLabel="Search name or customer tag" searchValue={search}
                onSearchChange={(value) => { setSearch(value); setSelection(new Set()); }}
                filters={<TableFilter label="Billing status" allLabel="All clients" options={filters} value={filter}
                    onChange={(value) => { setFilter(value); setSelection(new Set()); }} />}
                actions={<Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
                    <FormControlLabel label="Select all matching" control={<Checkbox size="small" checked={allSelected} indeterminate={partial}
                        disabled={blocked || !eligible.length} onChange={(_, checked) => setSelection(new Set(checked ? eligible.map(({ id }) => id) : []))} />} />
                    <Typography variant="body2" role="status">{selected.length} selected</Typography>
                    <LdButton disabled={blocked || !readyToActivate.length} onClick={() => open('activate', readyToActivate)}>Activate Selected</LdButton>
                    <LdButton variant="outlined" disabled={blocked || !readyToPause.length} onClick={() => open('pause', readyToPause)}>Pause Selected</LdButton>
                </Stack>} />} />
        <MediumDialog title={confirmation ? actionLabels[confirmation.action] : 'Update Billing Status'} open={Boolean(confirmation)} onClose={close}>
            {confirmation && <Stack spacing={2} sx={{ p: 2 }}>
                <Typography>{confirmation.accounts.length} {confirmation.accounts.length === 1 ? 'client selected' : 'clients selected'} for {confirmation.action === 'activate' ? 'activation' : 'pause'}.</Typography>
                <Alert severity="info">{confirmation.action === 'activate'
                    ? 'The selected clients will be scheduled for billing from the dates below. This action does not issue invoices or add past debt.'
                    : 'Future bills will stop for the selected clients. Their customer status, existing bills and payments stay as recorded.'}</Alert>
                <AppTable ariaLabel="Selected clients" columns={confirmation.action === 'activate' ? [customerColumn, billDateColumn] : [customerColumn]}
                    rows={confirmation.accounts} />
                <Stack direction="row" justifyContent="flex-end" spacing={1}>
                    <LdButton variant="outlined" disabled={saving} onClick={close}>Cancel</LdButton>
                    <LdButton loading={saving} onClick={submit}>{confirmation.action === 'activate' ? 'Confirm Activation' : 'Confirm Pause'}</LdButton>
                </Stack>
            </Stack>}
        </MediumDialog>
    </Stack></Box>;
}

BulkBillingStatus.propTypes = { navigation: PropTypes.object.isRequired, onSavingChange: PropTypes.func.isRequired, onChanged: PropTypes.func.isRequired };
