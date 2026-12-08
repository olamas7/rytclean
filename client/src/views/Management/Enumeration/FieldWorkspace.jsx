import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Alert, Paper, Stack, Typography } from '@mui/material';
import { fieldWork } from 'services/api/fieldWorkService';
import { AppTable, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { LdButton } from 'utils/myButtons';
import { fieldMessage } from './useFieldShift';

export const fieldTime = (value) => value == null ? 'Not reported' : new Date(value).toLocaleString('en-GH', { timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short' });

export function FieldShiftPanel({ tracker }) {
    const { shift, sharing, ready, pending, loading, error, perform, retry } = tracker;
    const open = shift?.status === 'recent' || shift?.status === 'stale';
    const waitingForFix = sharing && !ready && !loading && !pending;
    return <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Stack spacing={1}>
            <Typography variant="h4" component="h2">Field Shift</Typography>
            <Typography role="status" color={ready ? 'success.main' : 'text.secondary'}>
                {loading ? 'Checking your field shift…' : waitingForFix ? 'Waiting for a fresh GPS update' : sharing ? 'Location sharing on in this workspace' : 'Location sharing off in this browser'}
                {shift?.capturedMs != null && ` · Last report: ${fieldTime(Number(shift.capturedMs))}`}
            </Typography>
            <Typography variant="body2">Managers can see your last reported location. Updates run about once a minute while this workspace is visible. An open shift resumes automatically when you return if your browser allows location access.</Typography>
            {!loading && !pending && !ready && <Typography variant="body2">
                {waitingForFix ? 'Sharing will retry automatically. A fresh location is needed to open an Add or Edit form.'
                    : 'Start or resume sharing to add or edit customers. You can still search while sharing is off.'}
            </Typography>}
            {error && <Alert severity="warning">{error}</Alert>}
            <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
                {(!sharing || waitingForFix || pending === 'start') && <LdButton loading={pending === 'start'} disabled={loading || Boolean(pending)}
                    onClick={() => perform('start')}>{sharing ? 'Refresh Location' : open ? 'Resume Sharing' : 'Start Shift'}</LdButton>}
                {open && <LdButton variant="outlined" color="error" loading={pending === 'end'} disabled={loading || Boolean(pending)} onClick={() => perform('end')}>End Shift</LdButton>}
                {error && <LdButton variant="text" disabled={loading || Boolean(pending)} onClick={retry}>Refresh Shift</LdButton>}
            </Stack>
        </Stack>
    </Paper>;
}
FieldShiftPanel.propTypes = { tracker: PropTypes.shape({ shift: PropTypes.object, sharing: PropTypes.bool, ready: PropTypes.bool, pending: PropTypes.string,
    loading: PropTypes.bool, error: PropTypes.string, perform: PropTypes.func.isRequired, retry: PropTypes.func.isRequired }).isRequired };

export function TodayFieldWork({ revision, onEdit, editDisabled = false }) {
    const [result, setResult] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        const load = () => fieldWork('today', { signal: controller.signal }).then((data) => {
            if (!controller.signal.aborted) { setResult(data); setError(''); }
        }).catch((err) => { if (!controller.signal.aborted) setError(fieldMessage(err)); })
            .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        setLoading(true); load();
        const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
        return () => { clearInterval(timer); controller.abort(); };
    }, [revision, retry]);
    const columns = [
        { id: 'fullName', label: 'Client', render: (row) => <TablePrimaryText primary={row.fullName || 'Customer record unavailable'} secondary={row.id} /> },
        { id: 'action', label: 'Latest Activity', render: (row) => row.action === 'REGISTER_CUSTOMER' ? 'Registered' : 'Updated' },
        { id: 'savedAt', label: 'Saved (Ghana)', render: (row) => fieldTime(row.savedAt) },
        { id: 'planBinCount', label: 'Subscription Bins', render: (row) => row.planBinCount ?? 'Not recorded' },
        { id: 'edit', label: 'Edit', render: (row) => row.fullName && <LdButton variant="outlined" disabled={editDisabled}
            tooltip={editDisabled ? 'Start or resume location sharing before editing' : undefined} onClick={() => onEdit(row)}>Edit Client</LdButton> }
    ];
    return <Stack spacing={1}>
        {result && !loading && !error && <Typography variant="body2">Clients worked on: <strong>{result.clients}</strong> · Subscription bins: <strong>{result.bins}</strong>
            {result.missing > 0 && ` · Subscription quantity not recorded for ${result.missing} ${result.missing === 1 ? 'client' : 'clients'}`}</Typography>}
        <AppTable columns={columns} rows={result?.rows || []} loading={loading} error={error} onRetry={() => setRetry((value) => value + 1)}
            ariaLabel="My clients worked on today" emptyTitle="No clients saved today" emptyDescription="Clients you register or update today will appear here."
            toolbar={<TableToolbar title="My Work Today (Ghana)" count={!loading && !error ? result?.clients : undefined} />} />
    </Stack>;
}
TodayFieldWork.propTypes = { revision: PropTypes.number.isRequired, onEdit: PropTypes.func.isRequired, editDisabled: PropTypes.bool };
