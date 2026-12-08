import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Edit } from '@mui/icons-material';
import { Alert, Paper, Stack, Typography } from '@mui/material';
import { allowedStaffCardIds } from 'constants/menuAccess';
import { observedBinsNavigation, reportSections } from 'constants/reportSections';
import { getObservedBinsReport } from 'services/api/reportsService';
import { PageHeader } from 'ui-component/PageLayout';
import { useMainContext } from 'utils/context/MainContextMenu';
import { AppTable, TableActionButton, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { LdButton } from 'utils/myButtons';
import useInlineNavigation from 'utils/useInlineNavigation';
import CustomerManagement from './CustomerManagement';

const number = new Intl.NumberFormat('en-GH');
const columns = [
    { id: 'zoneName', label: 'Zone', render: (row) => row.zoneName || 'Not assigned' },
    { id: 'observedBins', label: 'Bins Observed', align: 'right', render: (row) => number.format(row.observedBins) },
    { id: 'binRateNote', label: 'Bin, Rate or Other Observed Notes', render: (row) => row.binRateNote
        ? <Typography variant="body2" sx={{ minWidth: 130, maxWidth: 260, overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{row.binRateNote}</Typography> : 'Not recorded' }
];

export default function ObservedBinsReport({ navigation }) {
    const inline = useInlineNavigation(observedBinsNavigation);
    const access = useMainContext();
    const canManageCustomers = !access || allowedStaffCardIds(access.role, access.menuAccess).has('admin-customers');
    const customerOpen = Boolean(inline.view);
    const [options, setOptions] = useState({ search: '', page: 0, limit: 25 });
    const [result, setResult] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [version, setVersion] = useState(0);
    const update = (changes) => { setLoading(true); setError(''); setOptions((current) => ({ ...current, page: 0, ...changes })); };
    const refresh = () => { setLoading(true); setError(''); setVersion((current) => current + 1); };
    const tableColumns = [
        { id: 'name', label: 'Customer', render: (row) => {
            const name = row.name || 'Name not recorded';
            return <TablePrimaryText fontSize={14} secondary={row.id} primary={canManageCustomers
                ? <LdButton variant="text" onClick={() => inline.open('details', { customer: row.id })}
                    sx={{ p: 0, minWidth: 0, font: 'inherit', textAlign: 'left', textTransform: 'none' }}>{name}</LdButton>
                : name} />;
        } },
        ...columns, { id: 'actions', label: 'Actions', align: 'right', render: (row) => <TableActionButton
            label={`Edit observed bins for ${row.name || row.id}`} tooltip={canManageCustomers ? 'Edit customer' : 'Customer Management menu access is required'}
            icon={<Edit />} disabled={!canManageCustomers} onClick={() => inline.open('edit', { customer: row.id })} /> }
    ];

    useEffect(() => {
        if (customerOpen) return undefined;
        const controller = new AbortController();
        setLoading(true);
        setError('');
        const timer = setTimeout(() => {
            getObservedBinsReport(options, controller.signal).then((data) => {
                if (!controller.signal.aborted) setResult(data);
            }).catch((err) => {
                if (!controller.signal.aborted) setError(err.response?.data?.message || err.message);
            }).finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        }, options.search ? 250 : 0);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [options, version, customerOpen]);

    if (customerOpen) return canManageCustomers ? <CustomerManagement inObservedBins /> : <Stack spacing={2}>
        <PageHeader title="Observed Bins" inlineNavigation={inline.navigation} />
        <Alert severity="info">Customer Management menu access is required to open this customer.</Alert>
    </Stack>;

    return <Stack spacing={2}>
        <PageHeader title="Observed Bins" description={reportSections['observed-bins'].description} inlineNavigation={navigation} />
        <Typography variant="body2" color="text.secondary">Shows the current Bins Observed value for each customer. Blank entries are excluded; zero counts are included.</Typography>
        {!loading && !error && result && <Paper variant="outlined" sx={{ px: 2, py: 1.25, borderRadius: 3 }}>
            <Typography variant="body2">Total Observed Bins: <strong>{number.format(result.totalBins)}</strong></Typography>
            <Typography variant="caption" color="text.secondary">Across all matching customers.</Typography>
        </Paper>}
        <AppTable columns={tableColumns} rows={result?.rows || []} ariaLabel="Observed bins report" minWidth={650}
            loading={loading} error={error} onRetry={refresh} rowsPerPageOptions={[10, 25, 50, 100]}
            serverPage={{ total: result?.total ?? 0, page: result?.page ?? 0, limit: result?.limit ?? options.limit,
                onPage: (page) => update({ page }), onLimit: (limit) => update({ limit }) }}
            emptyTitle={options.search.trim() ? 'No matching customers' : 'No observed bins recorded'}
            emptyDescription={options.search.trim() ? 'Try another name, customer tag or zone.' : 'Enter Bins Observed on a customer record to include it here.'}
            toolbar={<TableToolbar title="Customers with Observed Bins" count={!loading && !error ? result?.total : undefined}
                searchLabel="Search name, tag or zone" searchValue={options.search} onSearchChange={(search) => update({ search: search.slice(0, 150) })}
                actions={<LdButton variant="outlined" onClick={refresh} loading={loading}>Refresh</LdButton>} />} />
    </Stack>;
}

ObservedBinsReport.propTypes = { navigation: PropTypes.object.isRequired };
