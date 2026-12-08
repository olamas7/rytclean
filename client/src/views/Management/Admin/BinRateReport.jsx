import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Edit } from '@mui/icons-material';
import { Stack, Typography } from '@mui/material';
import { appRoutes } from 'constants/appRoutes';
import { getBinRateReview } from 'services/api/reportsService';
import { AppTable, TableActionButton, TableFilter, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { formatCurrency, formatDate } from 'utils/formatters';
import { LdButton } from 'utils/myButtons';

const money = (cents) => formatCurrency(cents / 100);
const quantity = new Intl.NumberFormat('en-GH', { maximumFractionDigits: 2 });
const differences = [{ value: 'below', label: 'Below estimate' }, { value: 'above', label: 'Above estimate' }];
const customerUrl = (id, view) => `${appRoutes.management.admin.customers}?view=${view}&customer=${encodeURIComponent(id)}`;
const columns = [
    { id: 'name', label: 'Customer', render: (row) => <TablePrimaryText fontSize={14}
        primary={<LdButton component={Link} variant="text" to={customerUrl(row.id, 'details')}
            sx={{ p: 0, minWidth: 0, font: 'inherit', textAlign: 'left', textTransform: 'none' }}>{row.name || 'Name not recorded'}</LdButton>}
        secondary={`${row.id}${row.status === 'inactive' ? ' · Inactive' : ''}`} /> },
    { id: 'zoneName', label: 'Zone', render: (row) => row.zoneName || 'Not assigned' },
    { id: 'subscribedBins', label: 'Subscribed Bins', align: 'right', render: (row) => <TablePrimaryText
        primary={quantity.format(row.subscribedBins)} secondary={row.pickupsPerWeek != null ? `${row.pickupsPerWeek} ${Number(row.pickupsPerWeek) === 1 ? 'pickup' : 'pickups'}/week` : undefined} /> },
    { id: 'expectedCents', label: 'Standard Estimate / Month', align: 'right', render: (row) => money(row.expectedCents) },
    { id: 'actualCents', label: 'Amount on File / Month', align: 'right', render: (row) => money(row.actualCents) },
    { id: 'differenceCents', label: 'Difference', align: 'right', render: (row) => <TablePrimaryText primary={money(Math.abs(row.differenceCents))}
        secondary={row.differenceCents < 0 ? 'Below estimate' : 'Above estimate'} /> },
    { id: 'binRateNote', label: 'Reason / Notes', render: (row) => row.binRateNote
        ? <Typography variant="body2" sx={{ minWidth: 130, maxWidth: 260, overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{row.binRateNote}</Typography> : 'Not recorded' }
];

export default function BinRateReport() {
    const navigate = useNavigate();
    const [options, setOptions] = useState({ search: '', direction: 'all', page: 0, limit: 25 });
    const [result, setResult] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [version, setVersion] = useState(0);
    const update = (changes) => { setLoading(true); setError(''); setOptions((current) => ({ ...current, page: 0, ...changes })); };
    const refresh = () => { setLoading(true); setError(''); setVersion((current) => current + 1); };
    const tableColumns = [...columns, { id: 'actions', label: 'Actions', align: 'right', render: (row) => <TableActionButton
        label={`Edit customer ${row.name || row.id}`} tooltip="Edit customer" icon={<Edit />}
        onClick={() => navigate(customerUrl(row.id, 'edit'))} /> }];

    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
            getBinRateReview(options, controller.signal).then((data) => {
                if (!controller.signal.aborted) setResult(data);
            }).catch((err) => {
                if (!controller.signal.aborted) setError(err.response?.data?.message || err.message);
            }).finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        }, options.search ? 250 : 0);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [options, version]);

    return <Stack spacing={2}>
        <Typography variant="body2" color="text.secondary">Compares known monthly amounts on file with the Standard estimate for subscribed bins at one pickup per week. Differences need review; they are not automatically discounts or errors.</Typography>
        {!loading && !error && result && <Typography variant="body2">
            As of {formatDate(result.asOf)} (Ghana): <strong>{money(result.rateCents)} per bin/month</strong>
        </Typography>}
        <AppTable columns={tableColumns} rows={result?.rows || []} ariaLabel="Bin rate differences" minWidth={1040}
            loading={loading} error={error} onRetry={refresh} rowsPerPageOptions={[10, 25, 50, 100]}
            serverPage={{ total: result?.total ?? 0, page: result?.page ?? 0, limit: result?.limit ?? options.limit,
                onPage: (page) => update({ page }), onLimit: (limit) => update({ limit }) }}
            emptyTitle="No matching rate differences"
            emptyDescription="Only customers with a recorded monthly amount and known subscribed bin quantity can be compared."
            toolbar={<TableToolbar title="Bin Rate Differences" count={!loading && !error ? result?.total : undefined}
                searchLabel="Search name, tag or zone" searchValue={options.search} onSearchChange={(search) => update({ search: search.slice(0, 150) })}
                filters={<TableFilter label="Difference" allLabel="All differences" options={differences} value={options.direction} onChange={(direction) => update({ direction })} />}
                actions={<LdButton variant="outlined" onClick={refresh} loading={loading}>Refresh</LdButton>} />} />
    </Stack>;
}
