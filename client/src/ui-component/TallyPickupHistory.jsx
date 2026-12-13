import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { DeleteOutline } from '@mui/icons-material';
import { Alert, Stack, TextField, Typography } from '@mui/material';
import { getCustomerTallyHistory } from 'services/api/billingService';
import { fleetGet, fleetPost } from 'services/api/fleetService';
import { AppTable, TableActionButton, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { MediumDialog } from 'utils/dialogs';
import { formatDate } from 'utils/formatters';
import { LdButton } from 'utils/myButtons';

const errorText = (error) => error.response?.data?.message || error.message;

export default function TallyPickupHistory({ customerId, fieldView = false, revision = 0, onRemovingChange }) {
    const [params, setParams] = useState({ page: 0, limit: 25 });
    const [history, setHistory] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [version, setVersion] = useState(0);
    const [removing, setRemoving] = useState(false);
    const [selected, setSelected] = useState(null);
    const [reason, setReason] = useState('');
    const [removeError, setRemoveError] = useState('');
    const [notice, setNotice] = useState('');
    const lock = useRef(false);
    const path = `/tally/customers/${encodeURIComponent(customerId)}`;
    const page = params.revision === revision ? params.page : 0;
    const limit = params.limit;

    const refresh = () => { setLoading(true); setVersion((value) => value + 1); };
    useEffect(() => {
        let current = true;
        setLoading(true); setError('');
        const fetch = async () => {
            try {
                const data = fieldView ? await fleetGet(`${path}/history?page=${page}&limit=${limit}`)
                    : await getCustomerTallyHistory(customerId, page, limit).then((response) => {
                        if (response.code !== 1) throw new Error(response.message || 'Unable to load Tally history.');
                        return response.data;
                    });
                if (current) setHistory(data);
            } catch (err) {
                if (current) setError(errorText(err));
            } finally {
                if (current) setLoading(false);
            }
        };
        fetch();
        return () => { current = false; };
    }, [customerId, fieldView, page, limit, path, revision, version]);

    const open = (entry) => { setSelected(entry); setReason(''); setRemoveError(''); setNotice(''); };
    const close = () => { if (!lock.current) setSelected(null); };
    const remove = async () => {
        if (lock.current || !selected?.canRemove || !reason.trim()) return;
        lock.current = true; setRemoving(true); onRemovingChange?.(true); setRemoveError('');
        try {
            await fleetPost(`${path}/pickups/${encodeURIComponent(selected.id)}/void`, { expectedBins: selected.bins, note: reason });
            setNotice('Pickup removed from the billable count and kept in history.');
            setSelected(null);
            refresh();
        } catch (err) { setRemoveError(errorText(err)); refresh(); }
        finally { lock.current = false; setRemoving(false); onRemovingChange?.(false); }
    };

    const columns = [
        { id: 'date', label: 'Collection Date', render: (row) => formatDate(row.date) },
        { id: 'bins', label: 'Bins Emptied', align: 'right' },
        { id: 'recordedBy', label: 'Recorded By', render: (row) => row.own ? 'You' : row.recordedBy || 'Not recorded' },
        { id: 'note', label: 'Pickup Note', render: (row) => <Typography variant="body2"
            sx={{ maxWidth: 320, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.note || '—'}</Typography> },
        { id: 'billingStatus', label: 'Billing Status', render: (row) => <TablePrimaryText primary={row.billingStatus} secondary={row.reference} /> }
    ];
    if (fieldView) columns.push({ id: 'actions', label: 'Actions', align: 'right', render: (row) => row.canRemove ?
        <TableActionButton label={`Remove your pickup of ${row.bins} bins on ${formatDate(row.date)}`} tooltip="Remove your unbilled pickup"
            icon={<DeleteOutline />} disabled={removing} onClick={() => open(row)} /> : '—' });

    return <Stack spacing={2}>
        {notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
        <AppTable ariaLabel="Customer Tally pickup history" columns={columns} rows={history?.rows || []} loading={loading} error={error} onRetry={refresh}
            minWidth={660} rowsPerPageOptions={[10, 25, 50, 100]}
            serverPage={{ total: history?.total ?? 0, page: history?.page ?? 0, limit: history?.limit ?? params.limit,
                onPage: (nextPage) => { setLoading(true); setParams({ page: nextPage, limit, revision }); },
                onLimit: (nextLimit) => { setLoading(true); setParams({ page: 0, limit: nextLimit, revision }); } }}
            toolbar={<TableToolbar title="Tally Pickup History" count={loading || error ? undefined : history?.total}
                actions={<LdButton variant="outlined" loading={loading} disabled={removing} onClick={refresh}>Refresh History</LdButton>} />}
            emptyTitle="No pickups recorded for this client" />
        {fieldView && <MediumDialog title="Remove Recorded Pickup" open={Boolean(selected)} onClose={close}>
            {selected && <Stack spacing={2} sx={{ p: 2 }}>
                {removeError && <Alert severity="error">{removeError}</Alert>}
                <Typography>Remove the pickup of {selected.bins} bins you recorded on {formatDate(selected.date)}?</Typography>
                <Typography variant="body2">The entry stays in history as voided and will not be billed. A route visit’s collection status is kept.</Typography>
                <TextField label="Reason for removal" required multiline value={reason} onChange={(event) => setReason(event.target.value)}
                    inputProps={{ maxLength: 500 }} disabled={removing} />
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                    <LdButton variant="outlined" disabled={removing} onClick={close}>Cancel</LdButton>
                    <LdButton color="error" loading={removing} disabled={!reason.trim()} onClick={remove}>Remove Pickup</LdButton>
                </Stack>
            </Stack>}
        </MediumDialog>}
    </Stack>;
}

TallyPickupHistory.propTypes = { customerId: PropTypes.string.isRequired, fieldView: PropTypes.bool, revision: PropTypes.number, onRemovingChange: PropTypes.func };
