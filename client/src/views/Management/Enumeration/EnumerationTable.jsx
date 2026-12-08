import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Alert, Paper, Stack, TablePagination, TextField, Typography } from '@mui/material';
import { Visibility } from '@mui/icons-material';
import { appRoutes } from 'constants/appRoutes';
import { getVisits } from 'services/api/enumerationService';
import StatusBadge from 'ui-component/StatusBadge';
import ReportDateRange, { todayReportDates } from 'ui-component/ReportDateRange';
import { AppTable, TableActionButton, TableFilter, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { formatDate } from 'utils/formatters';
import { LdButton } from 'utils/myButtons';

export const fieldLabels = { unavailable: 'Client Not Available', partial: 'Partially Complete', completed: 'Completed' };
export const reviewLabels = { pending: 'Awaiting Review', follow_up: 'Follow-up Required', confirmed: 'Confirmed' };
export const managerRoles = ['Admin', 'Super Admin', 'Manager'];
export const enumerationRoles = [...managerRoles, 'Staff', 'Support'];
const options = (labels) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const initial = (mode) => ({
    ...(mode === 'report' ? todayReportDates() : { from: '', to: '' }),
    enumerator: '', field: '', review: mode === 'review' ? 'pending' : '', sort: 'newest', page: 0, limit: 25
});
const time = new Intl.DateTimeFormat('en-GH', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' });

export default function EnumerationTable({ mode, onOpen, revision = 0 }) {
    const [filters, setFilters] = useState(() => initial(mode));
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const dateError = filters.from && filters.to && filters.from > filters.to ? 'From date must be on or before To date.' : '';
    const change = (values) => { setLoading(true); setError(''); setFilters((previous) => ({ ...previous, page: 0, ...values })); };
    const refresh = () => { setLoading(true); setError(''); setRetry((previous) => previous + 1); };
    useEffect(() => {
        if (dateError) return undefined;
        const controller = new AbortController();
        getVisits({ ...filters, scope: mode === 'mine' ? 'mine' : 'review' }, controller.signal)
            .then((data) => { if (!controller.signal.aborted) { setReport(data); setError(''); } })
            .catch((err) => { if (!controller.signal.aborted) setError(err.response?.data?.message || err.message); })
            .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [filters, mode, retry, revision, dateError]);

    const filter = (key, label, values) => <TableFilter label={label} value={filters[key] || 'all'} options={values}
        onChange={(value) => change({ [key]: value === 'all' ? '' : value })} />;
    const columns = [
        { id: 'fieldSavedAt', label: 'Last Field Save (Ghana)', render: (row) => <TablePrimaryText primary={formatDate(row.fieldSavedAt)} secondary={time.format(new Date(row.fieldSavedAt))} /> },
        { id: 'fullName', label: 'Client / Visit', render: (row) => <TablePrimaryText primary={row.fullName || 'Client name not recorded'} secondary={`Visit #${row.id}${row.customerCode ? ` · Client ${row.customerCode}` : ''}`} /> },
        { id: 'enumeratorName', label: 'Enumerator', render: (row) => <TablePrimaryText primary={row.enumeratorName} secondary={`Staff ID ${row.enumeratorId}`} /> },
        { id: 'fieldStatus', label: 'Enum 1 · Field', render: (row) => <StatusBadge label={fieldLabels[row.fieldStatus]} /> },
        { id: 'reviewStatus', label: 'Enum 2 · Review', render: (row) => <Stack spacing={0.5}><StatusBadge label={reviewLabels[row.reviewStatus]} />
            {row.reviewerName && <Typography variant="caption">{row.reviewStatus === 'pending' ? 'Previous review: ' : ''}{row.reviewerName} · {formatDate(row.reviewedAt)}</Typography>}</Stack> },
        { id: 'evidence', label: 'Evidence', render: (row) => `${row.hasGps ? 'GPS saved' : 'No GPS'} · ${row.hasPhoto ? 'Photo saved' : 'No photo'}` },
        { id: 'actions', label: 'Actions', render: (row) => mode === 'report'
            ? <LdButton component={Link} to={`${appRoutes.management.admin.enumerationReview}?view=visit&visit=${row.id}`} variant="outlined" aria-label={`Review visit ${row.id}`}>Open Visit</LdButton>
            : <TableActionButton label={`Open visit ${row.id}`} icon={<Visibility />} onClick={() => onOpen(row)} /> }
    ];
    return <Stack spacing={2}>
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
            <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1.5} alignItems="center">
                <ReportDateRange from={filters.from} to={filters.to} onChange={change} invalid={Boolean(dateError)} />
                {mode !== 'mine' && filter('enumerator', 'Enumerator', (report?.enumerators || []).map(({ id, name }) => ({ value: String(id), label: `${name} · ID ${id}` })))}
                {filter('field', 'Enum 1', options(fieldLabels))}
                {filter('review', 'Enum 2', options(reviewLabels))}
                <TextField select label="Date Order" size="small" value={filters.sort} onChange={(event) => change({ sort: event.target.value })} SelectProps={{ native: true }}>
                    <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
                </TextField>
                {mode === 'report' && <LdButton variant="text" onClick={() => change({ from: '', to: '' })} disabled={!filters.from && !filters.to}>All Dates</LdButton>}
                <LdButton variant="text" onClick={() => change(initial(mode))}>Reset Filters</LdButton>
            </Stack>
        </Paper>
        {dateError ? <Alert severity="warning">{dateError}</Alert> : <>
            <AppTable columns={columns} rows={report?.rows || []} minWidth={880} ariaLabel="Enumeration visits" pagination={false} loading={loading} error={error} onRetry={refresh}
                emptyTitle="No enumeration visits found" emptyDescription="Try a different date range or status."
                toolbar={<TableToolbar title={mode === 'mine' ? 'My Visits' : 'Enumeration Visits'} count={loading || error ? undefined : report?.total}
                    actions={<Stack direction="row" spacing={1} alignItems="center">{!loading && !error && report && <Typography variant="body2">Total rows: {report.total}</Typography>}
                        <LdButton variant="outlined" loading={loading} onClick={refresh}>Refresh</LdButton></Stack>} />} />
            {!loading && !error && report?.total > 0 && <TablePagination component="div" count={report.total} page={report.page} rowsPerPage={report.limit} rowsPerPageOptions={[10, 25, 50, 100]}
                onPageChange={(_, page) => change({ page })} onRowsPerPageChange={(event) => change({ limit: Number(event.target.value) })} sx={{ '& .MuiTablePagination-toolbar': { flexWrap: 'wrap' } }} />}
        </>}
    </Stack>;
}
EnumerationTable.propTypes = { mode: PropTypes.oneOf(['mine', 'review', 'report']).isRequired, onOpen: PropTypes.func, revision: PropTypes.number };
