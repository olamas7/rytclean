import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Box, Paper, Stack, TextField, Typography } from '@mui/material';
import { appRoutes } from 'constants/appRoutes';
import { fleetGet, fleetPost, fleetRequestKey } from 'services/api/fleetService';
import { PageHeader } from 'ui-component/PageLayout';
import TallyPickupHistory from 'ui-component/TallyPickupHistory';
import { formatDate } from 'utils/formatters';
import { AppTable, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { LdButton } from 'utils/myButtons';
import useInlineNavigation from 'utils/useInlineNavigation';

const navigation = { sections: { record: { label: 'Record Pickup' } }, rootLabel: 'Record Bin Pickup', contextKeys: ['customer'] };
const message = (error) => error.response?.data?.message || error.message;
const searchCustomers = (search) => fleetGet(`/tally/customers?search=${encodeURIComponent(search)}`);

export default function RecordBinPickup() {
    const [text, setText] = useState('');
    const [matches, setMatches] = useState([]);
    const [searched, setSearched] = useState(false);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [feedback, setFeedback] = useState('');
    const [selected, setSelected] = useState(null);
    const [loadingCustomer, setLoadingCustomer] = useState(false);
    const [bins, setBins] = useState('');
    const [note, setNote] = useState('');
    const [reload, setReload] = useState(0);
    const [historyRevision, setHistoryRevision] = useState(0);
    const [removing, setRemoving] = useState(false);
    const key = useRef('');
    const lock = useRef(false);
    const inline = useInlineNavigation({ ...navigation, blocked: saving || removing });
    const id = inline.view ? inline.params.get('customer') : null;
    const driver = ['Driver', 'Supervisor'].includes(localStorage.getItem('admin_role'));

    useEffect(() => {
        if (!id) return undefined;
        let current = true;
        key.current = fleetRequestKey();
        setBins(''); setNote(''); setError(''); setFeedback(''); setLoadingCustomer(true);
        fleetGet(`/tally/customers/${encodeURIComponent(id)}`).then((customer) => {
            if (current) setSelected(customer);
        }).catch((err) => { if (current) setError(message(err)); })
            .finally(() => { if (current) setLoadingCustomer(false); });
        return () => { current = false; };
    }, [id, reload]);

    const search = async (event) => {
        event.preventDefault();
        if (loading || text.trim().length < 2) return;
        setLoading(true); setError(''); setFeedback(''); setSearched(true);
        try { setMatches(await searchCustomers(text.trim())); }
        catch (err) { setMatches([]); setError(message(err)); }
        finally { setLoading(false); }
    };
    const submit = async (event) => {
        event.preventDefault();
        if (lock.current || removing || !selected || selected.id !== id || selected.useRoute || !/^[1-9]\d{0,3}$/.test(bins)) return;
        lock.current = true; setSaving(true); setError('');
        try {
            const result = await fleetPost('/tally/pickups', { customerId: id, bins: Number(bins), note, requestKey: key.current });
            setFeedback(result.repeated ? 'This pickup was already recorded.' : `${result.bins} bins recorded for ${selected.name}.${result.requested ? ' The Tally switch is awaiting billing review.' : ''}`);
            key.current = fleetRequestKey();
            setBins(''); setNote(''); setHistoryRevision((value) => value + 1);
        } catch (err) { setError(message(err)); }
        finally { lock.current = false; setSaving(false); }
    };
    const customer = selected?.id === id ? selected : null;
    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        <PageHeader title={inline.view ? 'Record Pickup' : 'Record Bin Pickup'} inlineNavigation={inline.navigation}
            description="Record bins actually emptied today. Assigned pickups must be recorded while confirming the visit." />
        {feedback && <Alert severity="success">{feedback}</Alert>}
        {error && <Alert severity="error" action={inline.view && !customer && id ?
            <LdButton onClick={() => setReload((value) => value + 1)} loading={loadingCustomer}>Retry</LdButton> : undefined}>{error}</Alert>}
        {inline.view ? loadingCustomer ? <Typography role="status">Loading customer…</Typography>
            : !customer ? !error && <Alert severity="warning">Select a customer from the search results.</Alert>
                : <>
                    <Typography variant="h4">{customer.name} · {customer.id}</Typography>
                    {customer.tallyStart && <Typography variant="body2">Tally Billing from {formatDate(customer.tallyStart)}</Typography>}
                    {customer.useRoute ? <Alert severity="info" action={driver ? <LdButton component={Link} to={appRoutes.management.driver.assignedPickups}>Assigned Pickups</LdButton> : undefined}>
                        The assigned driver must record new bins while confirming the visit.
                    </Alert>
                        : <Paper component="form" variant="outlined" onSubmit={submit} sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 3 }}>
                            <Stack spacing={1.5}>
                                {!customer.tallyStart && <Alert severity="info">Saving records this pickup and requests Tally Billing approval. It does not change the client’s billing method on its own.</Alert>}
                                <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', md: 'flex-start' }}>
                                    <TextField label="Bins Actually Emptied" value={bins} onChange={(event) => setBins(event.target.value.replace(/\D/g, ''))}
                                        inputProps={{ inputMode: 'numeric', maxLength: 4 }} size="small" required disabled={saving || removing}
                                        sx={{ width: { md: 210 } }} />
                                    <TextField label="Pickup Note (optional)" value={note} onChange={(event) => setNote(event.target.value)}
                                        inputProps={{ maxLength: 500 }} size="small" disabled={saving || removing} multiline maxRows={3} sx={{ flex: 1 }} />
                                    <Stack direction="row" spacing={1} justifyContent="flex-end">
                                        <LdButton variant="outlined" color="secondary" onClick={inline.back} disabled={saving || removing}>Cancel</LdButton>
                                        <LdButton type="submit" loading={saving} disabled={removing || !/^[1-9]\d{0,3}$/.test(bins)}>Save Pickup</LdButton>
                                    </Stack>
                                </Stack>
                            </Stack>
                        </Paper>}
                    <TallyPickupHistory key={customer.id} customerId={customer.id} fieldView revision={historyRevision} onRemovingChange={setRemoving} />
                </>
            : <>
                <Stack component="form" onSubmit={search} direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <TextField label="Search customer name or tag" value={text} onChange={(event) => setText(event.target.value)}
                        inputProps={{ maxLength: 100 }} size="small" disabled={loading} />
                    <LdButton type="submit" disabled={text.trim().length < 2} loading={loading}>Search</LdButton>
                </Stack>
                <AppTable rows={matches} loading={loading} ariaLabel="Customers eligible for tally pickup"
                    toolbar={<TableToolbar title="Customers" count={matches.length} />}
                    emptyTitle={searched ? 'No matching customers' : 'Search for a customer'}
                    emptyDescription={driver ? 'Enter at least two characters. Results are limited to eligible customers in your zone or assignments.' : 'Enter at least two characters to search active customers.'}
                    columns={[
                        { id: 'name', label: 'Customer', render: (row) => <TablePrimaryText primary={row.name} secondary={row.id} /> },
                        { id: 'zone', label: 'Zone' },
                        { id: 'actions', label: 'Action', render: (row) => <LdButton variant="outlined" onClick={() => {
                            setSelected(row);
                            inline.open('record', { customer: row.id });
                        }}>{row.useRoute ? 'View Pickup History' : 'Record / View Pickups'}</LdButton> }
                    ]} />
            </>}
    </Stack></Box>;
}
