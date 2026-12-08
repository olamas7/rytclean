import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Alert, Paper, Stack, TextField, Typography } from '@mui/material';
import { appRoutes } from 'constants/appRoutes';
import { getEnumerationReport } from 'services/api/reportsService';
import StatusBadge from 'ui-component/StatusBadge';
import ReportDateRange, { todayReportDates } from 'ui-component/ReportDateRange';
import { AppTable, TableFilter, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { formatDate } from 'utils/formatters';
import { LdButton } from 'utils/myButtons';

const initialFilters = (queue, personal) => ({ ...todayReportDates(), enumerator: '', activity: '', review: queue && !personal ? 'pending' : '', sort: 'newest' });
const time = new Intl.DateTimeFormat('en-GH', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' });
const activityOptions = [{ value: 'registered', label: 'Registered New' }, { value: 'updated', label: 'Updated' }];
export const typeLabel = (activity) => activity === 'registered' ? 'Registered New' : 'Updated';
export const actorLabel = (name, id) => name || (id == null ? 'Not recorded' : `Staff ID ${id}`);
export const completenessLabels = { complete: 'Complete', partial: 'Partial', unknown: 'Not recorded' };
export const reviewLabels = { pending: 'Awaiting Review', confirmed: 'Confirmed', follow_up: 'Follow-up Required', superseded: 'Superseded' };
export const evidenceLabels = { name: 'Name', phone: 'Valid phone', gps: 'GPS location', photo: 'House photo' };
const missingEvidence = (evidence) => Object.keys(evidenceLabels).filter((key) => evidence?.[key] === false).map((key) => evidenceLabels[key]).join(', ');

const columns = [
    { id: 'recordedAt', label: 'Date / Time (Ghana)', render: (row) => <TablePrimaryText primary={formatDate(row.recordedAt)} secondary={time.format(new Date(row.recordedAt))} /> },
    { id: 'customerName', label: 'Customer', render: (row) => <TablePrimaryText primary={row.customerName ?
        <LdButton component={Link} to={`${appRoutes.management.admin.customers}?view=details&customer=${encodeURIComponent(row.customerId)}`} variant="text" sx={{ p: 0, minWidth: 0, font: 'inherit', textTransform: 'none', textAlign: 'left' }}>{row.customerName}</LdButton>
        : 'Customer record unavailable'} secondary={row.customerId} /> },
    { id: 'activity', label: 'Activity', render: (row) => <StatusBadge label={typeLabel(row.activity)} /> },
    { id: 'enumeratorName', label: 'Enumerator', render: (row) => <TablePrimaryText primary={actorLabel(row.enumeratorName, row.enumeratorId)} secondary={row.enumeratorName && row.enumeratorId != null ? `Staff ID ${row.enumeratorId}` : undefined} /> },
    { id: 'completeness', label: 'Enum 1 · Information', render: (row) => <Stack spacing={0.5} alignItems="flex-start">
        <StatusBadge label={completenessLabels[row.completeness]} />
        {missingEvidence(row.evidence) && <Typography variant="caption">Missing: {missingEvidence(row.evidence)}</Typography>}
        {row.usesCurrent && <Typography variant="caption">Current client record</Typography>}
    </Stack> },
    { id: 'reviewStatus', label: 'Enum 2 · Review', render: (row) => <Stack spacing={0.5} alignItems="flex-start">
        <StatusBadge label={reviewLabels[row.reviewStatus]} />
        {row.reviewerId != null && <Typography variant="caption">{actorLabel(row.reviewerName, row.reviewerId)} · {formatDate(row.reviewedAt)}</Typography>}
    </Stack> }
];

export function CustomerEnumerationActivity({ queue = false, personal = false, onOpen, version = 0 }) {
    const [draft, setDraft] = useState(() => initialFilters(queue, personal));
    const [filters, setFilters] = useState(() => ({ ...draft, page: 0, limit: 25 }));
    const [result, setResult] = useState(null);
    const [enumerators, setEnumerators] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const dateError = draft.from && draft.to && draft.from > draft.to ? 'From date must be on or before To date.' : '';
    const unapplied = Object.keys(draft).some((key) => draft[key] !== filters[key]);
    const changeDraft = (values) => setDraft((current) => ({ ...current, ...values }));
    const runQuery = (values) => {
        setLoading(true);
        setError('');
        setFilters((current) => ({ ...current, page: 0, ...values }));
    };
    const search = (event) => {
        event.preventDefault();
        if (!dateError && !loading) runQuery(draft);
    };
    const refresh = () => { setLoading(true); setError(''); setRevision((value) => value + 1); };

    useEffect(() => {
        const controller = new AbortController();
        getEnumerationReport({ ...filters, scope: queue ? 'latest' : 'activity' }, controller.signal, personal).then((data) => {
            if (!controller.signal.aborted) {
                setResult(data);
                setEnumerators(data.enumerators);
            }
        }).catch((err) => {
            if (!controller.signal.aborted) setError(err.response?.data?.message || err.message);
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [filters, revision, queue, version, personal]);
    const baseColumns = personal ? columns.filter(({ id }) => id !== 'enumeratorName').map((column) => {
        if (column.id === 'customerName') return { ...column, render: (row) => <TablePrimaryText primary={row.customerName || 'Customer record unavailable'} secondary={row.customerId} /> };
        if (column.id === 'reviewStatus') return { ...column, render: (row) => <Stack spacing={0.5} alignItems="flex-start">
            {column.render(row)}
            {row.reviewNote && <Typography variant="caption" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.reviewNote}</Typography>}
        </Stack> };
        return column;
    }) : columns;
    const tableColumns = [...baseColumns, ...(queue ? [{
        id: 'subscriptionBins', label: 'Subscription Bins', align: 'right', render: (row) => row.subscriptionBins?.toLocaleString('en-GH') ?? 'Not recorded'
    }] : []), ...(personal ? [] : [{ id: 'actions', label: 'Review', render: (row) => queue
        ? <LdButton variant="outlined" onClick={() => onOpen(row.id)}>Open Review</LdButton>
        : row.hasRecord && row.isLatest ? <LdButton component={Link} variant="outlined" to={`${appRoutes.management.admin.reports}?view=review-client&activity=${row.id}`}>Open Review</LdButton> : '—' }])];

    return <Stack spacing={2}>
        <Typography variant="body2" color="text.secondary">{personal ? 'Your latest save for each client, with review status and any feedback on that save.' : queue ? 'The latest saved activity for each client. A new edit goes back to Awaiting Review.' : 'Each row is one Customer Management registration or update. A client can appear more than once.'}</Typography>
        <Paper component="form" noValidate onSubmit={search} variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center">
                <ReportDateRange from={draft.from} to={draft.to} onChange={changeDraft} invalid={Boolean(dateError)} />
                {!personal && <TableFilter label="Enumerator" allLabel="All enumerators" value={draft.enumerator || 'all'} onChange={(value) => changeDraft({ enumerator: value === 'all' ? '' : value })} options={enumerators.map((actor) => ({ value: String(actor.id), label: actor.name ? `${actor.name} · ID ${actor.id}` : `Staff ID ${actor.id}` }))} />}
                <TableFilter label="Activity" allLabel="All activity" value={draft.activity || 'all'} onChange={(value) => changeDraft({ activity: value === 'all' ? '' : value })} options={activityOptions} />
                <TableFilter label="Review Status" allLabel="All review statuses" value={draft.review || 'all'} onChange={(value) => changeDraft({ review: value === 'all' ? '' : value })}
                    options={['pending', 'follow_up', 'confirmed', ...(personal ? ['superseded'] : [])].map((value) => ({ value, label: reviewLabels[value] }))} />
                <TextField select label="Date Order" size="small" value={draft.sort} onChange={(event) => changeDraft({ sort: event.target.value })} SelectProps={{ native: true }}>
                    <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
                </TextField>
                <LdButton variant="text" onClick={() => changeDraft({ from: '', to: '' })} disabled={!draft.from && !draft.to}>All Dates</LdButton>
                <LdButton variant="text" onClick={() => setDraft(initialFilters(queue, personal))}>Reset Filters</LdButton>
                <LdButton type="submit" loading={loading} disabled={Boolean(dateError)}>Search</LdButton>
            </Stack>
            {unapplied && <Typography role="status" variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Select Search to apply your filters.</Typography>}
        </Paper>
        {dateError && <Alert severity="warning">{dateError}</Alert>}
        {queue && !loading && !error && result?.totalBins != null && <Paper variant="outlined" sx={{ px: 2, py: 1.25, borderRadius: 3 }}>
            <Typography variant="body2">Total Subscription Bins: <strong>{result.totalBins.toLocaleString('en-GH')}</strong></Typography>
            <Typography variant="caption" color="text.secondary">Across all matching clients, one latest save per client.
                {result.missingBins > 0 && ` ${result.missingBins.toLocaleString('en-GH')} ${result.missingBins === 1 ? 'client has' : 'clients have'} no recorded quantity.`}
            </Typography>
        </Paper>}
        <AppTable columns={tableColumns} rows={result?.rows || []} minWidth={880} ariaLabel="Enumeration activity" loading={loading} error={error} onRetry={refresh}
            rowsPerPageOptions={[10, 25, 50, 100]} serverPage={{ total: result?.total ?? 0, page: result?.page ?? 0, limit: result?.limit ?? 25,
                onPage: (page) => runQuery({ page }), onLimit: (limit) => runQuery({ limit }) }}
            emptyTitle="No enumeration activity found" emptyDescription={personal ? 'Try a wider date range or a different review status.' : 'Try another date range, staff member or activity type.'}
            toolbar={<TableToolbar title={personal ? 'My Enumeration Review' : queue ? 'Clients for Review' : 'Enumeration Activity'} count={loading || error ? undefined : result?.total} actions={<Stack direction="row" spacing={1} alignItems="center">
                {!loading && !error && result && <Typography variant="body2">Total rows: {result.total} · Registered: {result.registered} · Updated: {result.updated}</Typography>}
                <LdButton variant="outlined" onClick={refresh} loading={loading}>Refresh</LdButton>
            </Stack>} />} />
    </Stack>;
}
CustomerEnumerationActivity.propTypes = { queue: PropTypes.bool, personal: PropTypes.bool, onOpen: PropTypes.func, version: PropTypes.number };
