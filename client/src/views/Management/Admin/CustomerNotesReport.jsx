import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Stack, Typography } from '@mui/material';
import { appRoutes } from 'constants/appRoutes';
import { getCustomerNotesReport } from 'services/api/reportsService';
import { AppTable, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { LdButton } from 'utils/myButtons';

const columns = [
    { id: 'name', label: 'Customer', render: (row) => <TablePrimaryText fontSize={14} secondary={row.id} primary={
        <LdButton component={Link} variant="text" to={`${appRoutes.management.admin.customers}?view=details&customer=${encodeURIComponent(row.id)}`}
            sx={{ p: 0, minWidth: 0, font: 'inherit', textAlign: 'left', textTransform: 'none' }}>{row.name || 'Name not recorded'}</LdButton>} /> },
    { id: 'zoneName', label: 'Zone', render: (row) => row.zoneName || 'Not assigned' },
    { id: 'note', label: 'Bin, Rate or Other Observed Notes', render: (row) => <Typography variant="body2"
        sx={{ minWidth: 200, maxWidth: 600, overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{row.note}</Typography> }
];

export default function CustomerNotesReport() {
    const [options, setOptions] = useState({ search: '', page: 0, limit: 25 });
    const [result, setResult] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [version, setVersion] = useState(0);
    const update = (changes) => { setLoading(true); setError(''); setOptions((current) => ({ ...current, page: 0, ...changes })); };
    const refresh = () => { setLoading(true); setError(''); setVersion((current) => current + 1); };

    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
            getCustomerNotesReport(options, controller.signal).then((data) => {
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
        <Typography variant="body2" color="text.secondary">Shows the current notes saved in Customer Management. Select a name to open the customer record.</Typography>
        <AppTable columns={columns} rows={result?.rows || []} ariaLabel="Customer notes report" minWidth={520}
            loading={loading} error={error} onRetry={refresh} rowsPerPageOptions={[10, 25, 50, 100]}
            serverPage={{ total: result?.total ?? 0, page: result?.page ?? 0, limit: result?.limit ?? options.limit,
                onPage: (page) => update({ page }), onLimit: (limit) => update({ limit }) }}
            emptyTitle={options.search.trim() ? 'No matching customer notes' : 'No customer notes recorded'}
            emptyDescription={options.search.trim() ? 'Try another name, tag, zone or note keyword.' : 'Add a note in Customer Management to include it here.'}
            toolbar={<TableToolbar title="Customers with Notes" count={!loading && !error ? result?.total : undefined}
                searchLabel="Search name, tag, zone or note" searchValue={options.search} onSearchChange={(search) => update({ search: search.slice(0, 150) })}
                actions={<LdButton variant="outlined" onClick={refresh} loading={loading}>Refresh</LdButton>} />} />
    </Stack>;
}
