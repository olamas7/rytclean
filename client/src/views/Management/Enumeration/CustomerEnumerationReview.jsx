import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Alert, Box, Grid, Paper, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { appRoutes } from 'constants/appRoutes';
import { reportNavigation } from 'constants/reportSections';
import { getCustomerEnumerationActivity, reviewCustomerEnumeration } from 'services/api/reportsService';
import { PageHeader } from 'ui-component/PageLayout';
import StatusBadge from 'ui-component/StatusBadge';
import { formatDate } from 'utils/formatters';
import { customerAddressText } from 'utils/customerAddress';
import { LdButton } from 'utils/myButtons';
import useInlineNavigation from 'utils/useInlineNavigation';
import { actorLabel, completenessLabels, CustomerEnumerationActivity, evidenceLabels, reviewLabels, typeLabel } from './CustomerEnumerationActivity';
import CustomerLocationPreviewMap from '../Admin/CustomerManagement/components/CustomerLocationPreviewMap';
import HousePhotoPreview from '../Admin/CustomerManagement/components/HousePhotoPreview';
import { managerRoles } from './EnumerationTable';

const sections = { client: { label: 'Review Client' } };
const message = (error) => error.response?.data?.message || error.message;
const card = { p: 2, borderRadius: 3 };

export default function CustomerEnumerationReview({ embedded = false }) {
    const allowed = managerRoles.includes(localStorage.getItem('admin_role'));
    const [record, setRecord] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState('');
    const [version, setVersion] = useState(0);
    const [mapOpen, setMapOpen] = useState(false);
    const busy = useRef(false);
    const inline = useInlineNavigation({ ...(embedded ? reportNavigation : { sections, rootLabel: 'Enumeration Review', contextKeys: ['activity'] }), blocked: Boolean(saving) });
    const detailView = embedded ? 'review-client' : 'client';
    const reviewingClient = inline.view === detailView;
    const id = reviewingClient ? inline.params.get('activity') : null;
    const active = record?.id === id ? record : null;
    useEffect(() => {
        if (!allowed || !id) return undefined;
        const controller = new AbortController();
        getCustomerEnumerationActivity(id, controller.signal)
            .then((data) => { if (!controller.signal.aborted) setRecord(data); })
            .catch((err) => { if (!controller.signal.aborted) { setRecord(null); setError(message(err)); } })
            .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [allowed, id, version]);

    const reload = () => { setLoading(true); setError(''); setVersion((value) => value + 1); };
    const open = (activity) => {
        setRecord(null); setNote(''); setNotice(''); setError(''); setLoading(true); setMapOpen(false);
        inline.open(detailView, { activity });
    };
    const decide = async (decision) => {
        if (busy.current) return;
        busy.current = true; setSaving(decision); setError('');
        try {
            await reviewCustomerEnumeration(id, decision, note);
            setNote('');
            setNotice(decision === 'confirmed' ? 'Client information confirmed.' : 'Client marked for follow-up.');
            reload();
        } catch (err) {
            setError(message(err));
        } finally { busy.current = false; setSaving(''); }
    };

    if (!allowed) return <Alert severity="info">Manager or administrator access is required.</Alert>;
    const canReview = active?.isLatest && active.current && active.reviewStatus === 'pending';
    const customer = active?.current;
    const address = customerAddressText(customer);
    const hasMap = customer?.latitude != null && customer?.longitude != null;
    return <Box sx={embedded ? undefined : { p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        {(!embedded || reviewingClient) && <PageHeader title={reviewingClient ? 'Review Client' : 'Enumeration Review'}
            description="Check the latest information saved in Customer Management." inlineNavigation={inline.navigation} />}
        <Box hidden={reviewingClient}><CustomerEnumerationActivity queue onOpen={open} version={version} /></Box>
        {reviewingClient && <>
            {error && <Alert severity="error" action={<LdButton variant="outlined" onClick={reload} disabled={Boolean(saving)}>Refresh Review</LdButton>}>{error}</Alert>}
            {notice && <Alert severity="success">{notice}</Alert>}
            {!id ? <Alert severity="warning">Select a client activity to review.</Alert>
                : loading ? <Skeleton height={280} aria-label="Loading client review" />
                : active && <Grid container spacing={2}>
                    <Grid item xs={12} md={6}><Paper variant="outlined" sx={card}><Stack spacing={1.5}>
                        <Typography variant="h3">{active.customerName || 'Customer record unavailable'}</Typography>
                        <Typography>Customer ID: {active.customerId}</Typography>
                        <Typography>{typeLabel(active.activity)} by {actorLabel(active.enumeratorName, active.enumeratorId)} · {formatDate(active.recordedAt)}</Typography>
                        <Typography variant="body2">Subscription bins at this save: <strong>{active.subscriptionBins?.toLocaleString('en-GH') ?? 'Not recorded'}</strong></Typography>
                        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                            <StatusBadge label={completenessLabels[active.completeness]} />
                            <StatusBadge label={reviewLabels[active.reviewStatus]} />
                        </Stack>
                        {Object.entries(evidenceLabels).map(([key, label]) => <Typography variant="body2" key={key}>{label}: {active.evidence[key] == null ? 'Not recorded' : active.evidence[key] ? 'On file' : 'Missing'}</Typography>)}
                        {active.usesCurrent && <Typography variant="caption">This older activity did not record all checks. Status uses the current client record.</Typography>}
                        {!active.isLatest && <Alert severity="info">This is not the latest client activity. Review the latest save from the queue.</Alert>}
                        {active.reviewerId != null && <Typography>Reviewed by {actorLabel(active.reviewerName, active.reviewerId)} · {formatDate(active.reviewedAt)}</Typography>}
                        {active.reviewNote && <Alert severity="info">{active.reviewNote}</Alert>}
                        {canReview && <>
                            {active.completeness !== 'complete' && <Alert severity="info">This record is partial. Send it back with a note about what is missing.</Alert>}
                            <TextField label="Review Note (required for follow-up)" value={note} onChange={(event) => setNote(event.target.value)}
                                inputProps={{ maxLength: 500 }} disabled={Boolean(saving)} multiline minRows={2} />
                            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                                <LdButton loading={saving === 'confirmed'} disabled={Boolean(saving) || active.completeness !== 'complete'} onClick={() => decide('confirmed')}>Confirm Client</LdButton>
                                <LdButton variant="outlined" loading={saving === 'follow_up'} disabled={Boolean(saving) || !note.trim()} onClick={() => decide('follow_up')}>Send for Follow-up</LdButton>
                            </Stack>
                        </>}
                    </Stack></Paper></Grid>
                    {customer && <Grid item xs={12} md={6}><Paper variant="outlined" sx={card}><Stack spacing={1.5}>
                        <Typography variant="h4" component="h2">Current Customer Details</Typography>
                        <Typography>Phone: {customer.phone || 'Not recorded'}</Typography>
                         <Typography sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{customer.locationAddress || address || (hasMap ? `${customer.latitude}, ${customer.longitude}` : 'No location saved.')}</Typography>
                         {customer.locationAddress && address && address !== customer.locationAddress && <Typography sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{address}</Typography>}
                        {hasMap && <>
                            <LdButton variant="outlined" aria-expanded={mapOpen} aria-controls="review-customer-map" onClick={() => setMapOpen((value) => !value)}>{mapOpen ? 'Hide Map' : 'Show Map'}</LdButton>
                            <Box id="review-customer-map">{mapOpen && <CustomerLocationPreviewMap latitude={customer.latitude} longitude={customer.longitude} label={active.customerName} />}</Box>
                        </>}
                        <Typography variant="subtitle2">House / Frontage Photo</Typography>
                        <HousePhotoPreview customerId={active.customerId} hasPhoto={customer.hasPhoto} name={active.customerName} version={active.id} />
                        <Typography variant="subtitle2">Bin Photo</Typography>
                        <HousePhotoPreview type="bin" customerId={active.customerId} hasPhoto={customer.hasBinPhoto} name={active.customerName} version={active.id} />
                        <LdButton component={Link} variant="outlined" to={`${appRoutes.management.admin.customers}?view=details&customer=${encodeURIComponent(active.customerId)}`}>Open Customer Profile</LdButton>
                    </Stack></Paper></Grid>}
                </Grid>}
        </>}
    </Stack></Box>;
}
CustomerEnumerationReview.propTypes = { embedded: PropTypes.bool };
