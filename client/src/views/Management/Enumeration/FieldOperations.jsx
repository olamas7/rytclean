import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Stack, Typography } from '@mui/material';
import { fieldWork } from 'services/api/fieldWorkService';
import { toMapPoint } from 'services/googleMaps';
import GoogleMap, { MapFitBounds } from 'ui-component/maps/GoogleMap';
import { MapMarker } from 'ui-component/maps/MapOverlays';
import { PageHeader } from 'ui-component/PageLayout';
import StatusBadge from 'ui-component/StatusBadge';
import { AppTable, TableToolbar } from 'utils/controls/Tables';
import { LdButton } from 'utils/myButtons';
import { fieldTime } from './FieldWorkspace';
import { fieldMessage } from './useFieldShift';

const labels = { recent: 'Recent GPS', stale: 'Stale GPS', stopped: 'Sharing Stopped' };
const columns = [
    { id: 'name', label: 'Enumerator', sortable: true },
    { id: 'status', label: 'Location Status', render: (row) => <StatusBadge label={labels[row.status]} /> },
    { id: 'capturedMs', label: 'Last Report (Ghana)', render: (row) => fieldTime(Number(row.capturedMs)) },
    { id: 'accuracy', label: 'Device Accuracy', render: (row) => `${Math.round(Number(row.accuracy))} m` }
];

export default function FieldOperations() {
    const allowed = ['Admin', 'Super Admin', 'Manager'].includes(localStorage.getItem('admin_role'));
    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const [showStopped, setShowStopped] = useState(false);
    useEffect(() => {
        if (!allowed) return undefined;
        const controller = new AbortController();
        let inFlight = false;
        const load = async () => {
            if (inFlight || document.visibilityState !== 'visible') return;
            inFlight = true;
            try {
                const data = await fieldWork('operations', { signal: controller.signal });
                if (!controller.signal.aborted) { setRows(data); setError(''); }
            } catch (err) { if (!controller.signal.aborted) setError(fieldMessage(err)); }
            finally { inFlight = false; if (!controller.signal.aborted) setLoading(false); }
        };
        load();
        const timer = setInterval(load, 30000);
        document.addEventListener('visibilitychange', load);
        return () => { clearInterval(timer); controller.abort(); document.removeEventListener('visibilitychange', load); };
    }, [allowed, revision]);
    const refresh = () => { setLoading(true); setRevision((value) => value + 1); };
    const mapped = useMemo(() => rows.filter((row) => showStopped || row.status !== 'stopped')
        .map((row) => ({ ...row, point: toMapPoint(row.latitude, row.longitude) })).filter((row) => row.point), [rows, showStopped]);
    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        <PageHeader title="Operations: Field Tracking" description="Monitor the last locations shared by enumerators." actions={allowed &&
            <LdButton variant="outlined" onClick={refresh} loading={loading}>Refresh</LdButton>} />
        {!allowed ? <Alert severity="info">Manager or administrator access is required.</Alert> : <>
            <Alert severity="info">These are last known device locations, not vehicle tracker positions. GPS becomes stale after three minutes without an update.</Alert>
            {!error && rows.length > 0 && <>
                <LdButton variant="outlined" onClick={() => setShowStopped((value) => !value)} sx={{ alignSelf: 'flex-start' }}>{showStopped ? 'Hide Ended Shifts on Map' : 'Show Ended Shifts on Map'}</LdButton>
                {mapped.length ? <GoogleMap label="Enumerator last known locations" height={440}>
                    <MapFitBounds points={mapped.map((row) => row.point)} />
                    {mapped.map((row) => <MapMarker key={row.id} position={row.point} title={row.name}
                        popup={`${row.name}\n${labels[row.status]}\nLast report: ${fieldTime(Number(row.capturedMs))}`} />)}
                </GoogleMap> : <Typography color="text.secondary">No open field shifts to show on the map.</Typography>}
            </>}
            <AppTable columns={columns} rows={rows} loading={loading} error={error} onRetry={refresh}
                ariaLabel="Field tracking" emptyTitle="No locations reported" emptyDescription="An enumerator must start a shift and share GPS before appearing here."
                toolbar={<TableToolbar title="Enumerator Locations" count={!loading && !error ? rows.length : undefined} />} />
        </>}
    </Stack></Box>;
}
