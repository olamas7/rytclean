import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { correctTallyPickup, getTallyPickups, getTallyRequest, getTallyRequests, reviewTallyRequest } from 'services/api/billingService';
import { PageHeader } from 'ui-component/PageLayout';
import StatusBadge from 'ui-component/StatusBadge';
import { AppTable, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { formatDate } from 'utils/formatters';
import { LdButton } from 'utils/myButtons';
import useInlineNavigation from 'utils/useInlineNavigation';

const navigation = { sections: { review: { label: 'Review Tally Request' }, correct: { label: 'Correct Pickup Count' } },
    rootLabel: 'Tally Billing', contextKeys: ['request', 'pickup'] };
const customerColumn = { id: 'name', label: 'Customer', render: (row) => <TablePrimaryText primary={row.name} secondary={row.customerId} /> };
const message = (error) => error.response?.data?.message || error.message;

export default function TallyBilling() {
    const [tab, setTab] = useState('requests');
    const [requests, setRequests] = useState([]);
    const [pickups, setPickups] = useState([]);
    const [detail, setDetail] = useState(null);
    const [search, setSearch] = useState('');
    const [term, setTerm] = useState('');
    const [note, setNote] = useState('');
    const [quantity, setQuantity] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const lock = useRef(false);
    const sequence = useRef(0);
    const inline = useInlineNavigation({ ...navigation, blocked: Boolean(saving) });
    const requestId = inline.view === 'review' ? inline.params.get('request') : null;
    const pickupId = inline.view === 'correct' ? inline.params.get('pickup') : null;
    const load = useCallback(async () => {
        const current = ++sequence.current;
        setLoading(true); setError('');
        try {
            const response = requestId ? await getTallyRequest(requestId) : tab === 'requests' ? await getTallyRequests() : await getTallyPickups(term);
            if (response.code !== 1) throw new Error(response.message || 'Unable to load Tally records.');
            if (current !== sequence.current) return;
            if (requestId) setDetail(response.data);
            else if (tab === 'requests') setRequests(response.data);
            else setPickups(response.data);
        } catch (err) {
            if (current === sequence.current) setError(message(err));
        } finally {
            if (current === sequence.current) setLoading(false);
        }
    }, [requestId, tab, term]);
    useEffect(() => { load(); return () => { sequence.current += 1; }; }, [load]);
    const pickup = pickupId ? pickups.find((row) => row.id === pickupId) : null;
    const request = detail?.id === requestId ? detail : null;
    const submit = async (decision) => {
        if (lock.current || !note.trim()) return;
        lock.current = true; setSaving(decision); setError('');
        try {
            const response = decision === 'correct'
                ? await correctTallyPickup(pickupId, { bins: Number(quantity), expectedBins: pickup.bins, note })
                : await reviewTallyRequest(requestId, { decision, note, expectedStart: request.effectiveFrom });
            if (response.code !== 1) throw new Error(response.message || 'Unable to save this change.');
            if (decision === 'correct') {
                setNotice('Pickup correction saved.');
                load();
            } else setNotice(response.data.effectiveFrom ? `Tally Billing starts ${formatDate(response.data.effectiveFrom)}.` : 'Tally switch rejected.');
            inline.close();
        } catch (err) { setError(message(err)); }
        finally { lock.current = false; setSaving(''); }
    };
    const begin = (view, key, id) => {
        setNote(''); setError(''); setNotice('');
        inline.open(view, { [key]: id });
    };
    const searchPickups = (event) => {
        event.preventDefault();
        if (search.trim() !== term) setTerm(search.trim());
        else load();
    };
    const notes = <TextField label="Reason / Review Note" value={note} onChange={(event) => setNote(event.target.value)}
        inputProps={{ maxLength: 500 }} multiline required disabled={Boolean(saving)} />;
    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        <PageHeader title={navigation.sections[inline.view]?.label || 'Tally Billing'} inlineNavigation={inline.navigation}
            description="Bill GH₵30 per recorded bin on the usual billing date, or the agreed monthly amount if no pickups were recorded."
            actions={<LdButton variant="outlined" onClick={load} loading={loading} disabled={Boolean(saving)}>Refresh</LdButton>} />
        {notice && !inline.view && <Alert severity="success">{notice}</Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        {inline.view === 'review' ? loading ? <Typography role="status">Loading request…</Typography> : request && <Stack spacing={2} sx={{ maxWidth: 680 }}>
            <Typography variant="h4">{request.name} · {request.customerId}</Typography>
            <Typography>Requested by {request.requestedBy || 'Field staff'} on {formatDate(request.requestedOn)}</Typography>
            {request.status === 'pending' ? <>
                <Alert severity={request.blocked ? 'warning' : 'info'}>{request.blocked || `Tally starts ${formatDate(request.effectiveFrom)}. Unbilled pickups in the period closing on that date can count on the first bill. Earlier billed service is not charged again.`}</Alert>
                {notes}
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                    <LdButton variant="outlined" disabled={!note.trim() || Boolean(saving)} loading={saving === 'rejected'} onClick={() => submit('rejected')}>Reject Switch</LdButton>
                    <LdButton disabled={!note.trim() || Boolean(saving) || !request.effectiveFrom} loading={saving === 'approved'} onClick={() => submit('approved')}>Approve Tally Switch</LdButton>
                </Stack>
            </> : <><StatusBadge label={request.status} /><Typography>{request.note}</Typography>
                {request.effectiveFrom && <Typography>Effective {formatDate(request.effectiveFrom)}</Typography>}</>}
        </Stack> : inline.view === 'correct' ? !pickup ? <Alert severity="warning">Return to Recorded Pickups and select an unbilled entry.</Alert>
            : <Stack spacing={2} sx={{ maxWidth: 680 }}>
                <Typography variant="h4">{pickup.name} · {pickup.customerId}</Typography>
                <Typography>Recorded {pickup.bins} bins on {formatDate(pickup.date)}.</Typography>
                <TextField label="Corrected Bin Count (0 to void)" value={quantity} onChange={(event) => setQuantity(event.target.value)}
                    inputProps={{ inputMode: 'numeric', maxLength: 4 }} disabled={Boolean(saving)} />
                {notes}
                <LdButton loading={saving === 'correct'} disabled={!/^(0|[1-9]\d{0,3})$/.test(quantity) || Number(quantity) === pickup.bins || !note.trim()}
                    onClick={() => submit('correct')}>Save Correction</LdButton>
            </Stack> : <>
            <Tabs value={tab} onChange={(_, next) => { setTab(next); setNotice(''); }} aria-label="Tally Billing sections">
                <Tab value="requests" label="Switch Requests" /><Tab value="pickups" label="Recorded Pickups" />
            </Tabs>
            {tab === 'requests' ? <AppTable rows={requests} loading={loading} ariaLabel="Tally switch requests" minWidth={630}
                toolbar={<TableToolbar title="Latest Tally Requests" count={requests.length} />} columns={[
                    customerColumn,
                    { id: 'requestedOn', label: 'Requested', render: (row) => <TablePrimaryText primary={formatDate(row.requestedOn)} secondary={row.requestedBy} /> },
                    { id: 'status', label: 'Status', render: (row) => <StatusBadge label={row.status} /> },
                    { id: 'effectiveFrom', label: 'Tally Start', render: (row) => formatDate(row.effectiveFrom) },
                    { id: 'actions', label: 'Action', render: (row) => <LdButton variant="outlined" onClick={() => begin('review', 'request', row.id)}>Open Request</LdButton> }
                ]} emptyTitle="No Tally switch requests" /> : <>
                <Stack component="form" onSubmit={searchPickups} direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <TextField label="Search customer name or tag" value={search} onChange={(event) => setSearch(event.target.value)} inputProps={{ maxLength: 100 }} size="small" />
                    <LdButton type="submit" loading={loading}>Search</LdButton>
                </Stack>
                <AppTable rows={pickups} loading={loading} ariaLabel="Recorded Tally pickups" minWidth={730}
                    toolbar={<TableToolbar title="Latest Recorded Pickups" count={pickups.length} />} columns={[
                        customerColumn,
                        { id: 'date', label: 'Collection Date', render: (row) => <TablePrimaryText primary={formatDate(row.date)} secondary={row.recordedBy} /> },
                        { id: 'bins', label: 'Bins Emptied' },
                        { id: 'billingStatus', label: 'Billing', render: (row) => <TablePrimaryText primary={row.billingStatus} secondary={row.reference} /> },
                        { id: 'actions', label: 'Action', render: (row) => !row.reference && !row.voided ?
                            <LdButton variant="outlined" onClick={() => { setQuantity(String(row.bins)); begin('correct', 'pickup', row.id); }}>Correct Count</LdButton>
                            : '—' }
                    ]} emptyTitle="No recorded Tally pickups" />
            </>}
        </>}
    </Stack></Box>;
}
