import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Controller, useForm } from 'react-hook-form';
import { Alert, Box, Grid, MenuItem, Paper, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { getVisit, getVisitPhoto, reviewVisit, saveVisit } from 'services/api/enumerationService';
import { newRequestKey } from 'services/api/billingService';
import { FormActions, PageHeader } from 'ui-component/PageLayout';
import StatusBadge from 'ui-component/StatusBadge';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { formatDate } from 'utils/formatters';
import { LdButton } from 'utils/myButtons';
import useInlineNavigation from 'utils/useInlineNavigation';
import CustomerLocationMapField from '../Admin/CustomerManagement/components/CustomerLocationMapField';
import CustomerLocationPreviewMap from '../Admin/CustomerManagement/components/CustomerLocationPreviewMap';
import HousePhotoField from '../Admin/CustomerManagement/components/HousePhotoField';
import EnumerationTable, { enumerationRoles, fieldLabels, managerRoles, reviewLabels } from './EnumerationTable';

const sections = { new: { label: 'New Visit' }, visit: { label: 'Visit Details', contextKeys: ['visit'] }, edit: { label: 'Update Visit', parent: 'visit' } };
const errorMessage = (error) => error.response?.data?.message || error.message;
const yesLocation = (record) => record?.latitude != null && record?.longitude != null && record.latitude !== '' && record.longitude !== '';

function VisitPhoto({ id, version }) {
    const [image, setImage] = useState('');
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        let url;
        getVisitPhoto(id, controller.signal).then((blob) => {
            if (!controller.signal.aborted) { url = URL.createObjectURL(blob); setImage(url); }
        }).catch(() => { if (!controller.signal.aborted) setError('Unable to load the visit photo.'); });
        return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
    }, [id, version, retry]);
    if (error) return <Alert severity="warning" action={<LdButton variant="outlined" onClick={() => { setError(''); setRetry((value) => value + 1); }}>Retry</LdButton>}>{error}</Alert>;
    if (!image) return <Skeleton height={200} aria-label="Loading enumeration photo" />;
    return <Box component="img" src={image} alt={`House frontage for visit ${id}`} onError={() => setError('Unable to display the visit photo.')}
        sx={{ width: '100%', height: 260, objectFit: 'contain', borderRadius: 2, bgcolor: 'grey.50' }} />;
}
VisitPhoto.propTypes = { id: PropTypes.oneOfType([PropTypes.number, PropTypes.string]).isRequired, version: PropTypes.number };

function VisitForm({ record, onSave, onCancel, saving }) {
    const [locationOpen, setLocationOpen] = useState(false);
    const [gpsBusy, setGpsBusy] = useState(false);
    const [photoBusy, setPhotoBusy] = useState(false);
    const request = useRef(null);
    if (!request.current) request.current = newRequestKey();
    const { control, handleSubmit, watch } = useForm({ defaultValues: {
        outcome: record?.fieldStatus === 'unavailable' ? 'unavailable' : 'collect',
        fullName: record?.fullName || '', phone: record?.phone || '', customerCode: record?.customerCode || '', notes: record?.notes || '',
        location: { latitude: record?.latitude ?? '', longitude: record?.longitude ?? '', locationAddress: record?.locationAddress || '' },
        housePhoto: { file: null, remove: false }
    } });
    const outcome = watch('outcome'), location = watch('location');
    const submit = ({ location: point, ...values }) => onSave({
        ...values, ...(values.outcome === 'unavailable' && { fullName: '', phone: '', housePhoto: null }),
        ...point, requestKey: request.current, version: record?.version
    });
    return <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 3, maxWidth: 1000 }}>
        <Stack component="form" noValidate spacing={2} onSubmit={handleSubmit(submit)}>
            {record?.reviewNote && <Alert severity="info">Last reviewer note: {record.reviewNote}</Alert>}
            <Box component="fieldset" disabled={saving} sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
                <Grid container spacing={1.5}>
                    <Grid item xs={12} sm={6}><RHFTextField name="outcome" control={control} label="Visit Outcome" select disabled={saving || Boolean(record && record.fieldStatus !== 'unavailable')}>
                        <MenuItem value="collect">Information collected</MenuItem>
                        <MenuItem value="unavailable">Client Not Available</MenuItem>
                    </RHFTextField></Grid>
                    <Grid item xs={12} sm={6}><RHFTextField name="customerCode" control={control} label="Existing Customer ID (optional)" inputProps={{ maxLength: 40 }} /></Grid>
                    {outcome === 'collect' && <>
                        <Grid item xs={12} sm={6}><RHFTextField name="fullName" control={control} label="Customer Name (if known)" transformValue={(value) => value.toUpperCase()} inputProps={{ maxLength: 150 }} /></Grid>
                        <Grid item xs={12} sm={6}><RHFTextField name="phone" control={control} label="Phone (if known)" type="tel" transformValue={(value) => value.replace(/\D/g, '').slice(0, 10)}
                            inputProps={{ inputMode: 'numeric', maxLength: 10 }} rules={{ validate: (value) => !value || /^\d{10}$/.test(value) || 'Enter ten digits or leave it blank' }} /></Grid>
                    </>}
                    {outcome === 'unavailable' && <Grid item xs={12}><Typography variant="body2">Only the visit, linked customer ID, and any notes or location you provide will be recorded.</Typography></Grid>}
                    <Grid item xs={12}><RHFTextField name="notes" control={control} label="Visit Notes (optional)" multiline minRows={2} inputProps={{ maxLength: 500 }} /></Grid>
                    <Grid item xs={12}>
                        <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center">
                            <LdButton variant="outlined" aria-expanded={locationOpen} aria-controls="enumeration-location" onClick={() => setLocationOpen((value) => !value)}>{locationOpen ? 'Hide Location' : yesLocation(location) ? 'Change Location' : 'Add GPS / Location'}</LdButton>
                            <Typography variant="caption">{yesLocation(location) ? 'Coordinates entered' : 'No coordinates entered'}</Typography>
                        </Stack>
                        <Box id="enumeration-location" sx={{ mt: locationOpen ? 1.5 : 0 }}>
                            <Controller name="location" control={control} render={({ field }) => locationOpen ? <CustomerLocationMapField value={field.value} onChange={field.onChange} onLocatingChange={setGpsBusy} /> : null} />
                        </Box>
                    </Grid>
                    {outcome === 'collect' && <Grid item xs={12}><Controller name="housePhoto" control={control} render={({ field }) => <HousePhotoField value={field.value} onChange={field.onChange}
                        customer={{ id: String(record?.id || ''), hasHousePhoto: Boolean(record?.hasPhoto) }}
                        savedPhoto={record?.hasPhoto ? <VisitPhoto id={record.id} version={record.version} /> : undefined} disabled={saving} onBusyChange={setPhotoBusy} />} /></Grid>}
                </Grid>
            </Box>
            <Typography variant="caption">A name, valid phone, location and photo are needed for Completed. Otherwise, save the information you have for follow-up.</Typography>
            <FormActions onCancel={onCancel} loading={saving} disabled={gpsBusy || photoBusy} submitLabel="Save Visit" />
        </Stack>
    </Paper>;
}
VisitForm.propTypes = { record: PropTypes.object, onSave: PropTypes.func.isRequired, onCancel: PropTypes.func.isRequired, saving: PropTypes.bool };

function VisitDetails({ record, review, onReview, saving }) {
    const [showMap, setShowMap] = useState(false);
    const [note, setNote] = useState('');
    const [decision, setDecision] = useState('');
    const canConfirm = record.fieldStatus === 'completed';
    const decide = (value) => { setDecision(value); onReview(value, note); };
    return <Grid container spacing={2}>
        <Grid item xs={12} md={6}><Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}><Stack spacing={1}>
            <Typography variant="h3">{record.fullName || 'Client name not recorded'}</Typography>
            <Typography>Phone: {record.phone || 'Not recorded'}</Typography>
            <Typography>Linked customer: {record.customerCode || 'Not linked'}</Typography>
            <Typography>Enumerator: {record.enumeratorName} · Staff ID {record.enumeratorId}</Typography>
            <Typography>Last field save: {formatDate(record.fieldSavedAt)}</Typography>
            <Typography>Visit notes: {record.notes || 'No notes'}</Typography>
            <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}><StatusBadge label={fieldLabels[record.fieldStatus]} /><StatusBadge label={reviewLabels[record.reviewStatus]} /></Stack>
            {record.reviewerName && <Typography>Latest review: {record.reviewerName} · Staff ID {record.reviewedBy} · {formatDate(record.reviewedAt)}</Typography>}
            {record.reviewNote && <Alert severity="info">{record.reviewNote}</Alert>}
            {review && record.reviewStatus === 'pending' && <>
                {!canConfirm && <Alert severity="info">Only completed visits can be confirmed. Send this visit for follow-up if details are still missing.</Alert>}
                <TextField label="Review Note (required for follow-up)" value={note} onChange={(event) => setNote(event.target.value)} disabled={saving} inputProps={{ maxLength: 500 }} multiline minRows={2} />
                <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
                    <LdButton loading={saving && decision === 'confirmed'} disabled={!canConfirm || saving} onClick={() => decide('confirmed')}>Confirm Visit</LdButton>
                    <LdButton variant="outlined" loading={saving && decision === 'follow_up'} disabled={!note.trim() || saving} tooltip={!note.trim() ? 'Enter a follow-up note first' : undefined} onClick={() => decide('follow_up')}>Send for Follow-up</LdButton>
                </Stack>
            </>}
        </Stack></Paper></Grid>
        <Grid item xs={12} md={6}><Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}><Stack spacing={1}>
            <Typography variant="h4" component="h2">Location and Photo</Typography>
            {yesLocation(record) ? <>
                <Typography>{record.locationAddress || `${record.latitude}, ${record.longitude}`}</Typography>
                <LdButton variant="outlined" aria-expanded={showMap} aria-controls="enumeration-review-map" onClick={() => setShowMap((value) => !value)}>{showMap ? 'Hide Map' : 'Show Map'}</LdButton>
                <Box id="enumeration-review-map">{showMap && <CustomerLocationPreviewMap latitude={record.latitude} longitude={record.longitude} label={record.locationAddress || record.fullName} />}</Box>
            </> : <Typography color="text.secondary">No location saved.</Typography>}
            {record.hasPhoto ? <VisitPhoto id={record.id} version={record.version} /> : <Typography color="text.secondary">No photo saved.</Typography>}
        </Stack></Paper></Grid>
    </Grid>;
}
VisitDetails.propTypes = { record: PropTypes.object.isRequired, review: PropTypes.bool, onReview: PropTypes.func.isRequired, saving: PropTypes.bool };

export default function EnumerationWorkspace({ mode = 'mine' }) {
    const review = mode === 'review';
    const allowed = (review ? managerRoles : enumerationRoles).includes(localStorage.getItem('admin_role'));
    const rootLabel = review ? 'Enumeration Review' : 'Enumeration Visits';
    const [record, setRecord] = useState(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [revision, setRevision] = useState(0);
    const lock = useRef(false);
    const inline = useInlineNavigation({ sections, rootLabel, contextKeys: ['visit'], blocked: saving });
    const id = inline.params.get('visit');
    const needsRecord = ['visit', 'edit'].includes(inline.view);
    useEffect(() => {
        if (!allowed || !id || !needsRecord) return undefined;
        const controller = new AbortController();
        getVisit(id, controller.signal).then((data) => { if (!controller.signal.aborted) { setRecord(data); setError(''); } })
            .catch((err) => { if (!controller.signal.aborted) { setRecord(null); setError(errorMessage(err)); } })
            .finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [allowed, id, needsRecord, revision]);

    const open = (view, visit) => { setError(''); setNotice(''); inline.open(view, visit ? { visit } : {}); };
    const mutate = async (action, message, after) => {
        if (lock.current) return;
        lock.current = true; setSaving(true); setError('');
        try { const result = await action(); setNotice(typeof message === 'function' ? message(result) : message); setRevision((value) => value + 1); after?.(result); }
        catch (err) { setError(errorMessage(err)); }
        finally { lock.current = false; setSaving(false); }
    };
    const retry = () => { setError(''); setLoading(true); setRevision((value) => value + 1); };
    const active = String(record?.id) === id ? record : null;
    const canEdit = !review && active && String(active.enumeratorId) === localStorage.getItem('userMID') && active.reviewStatus !== 'confirmed';
    if (!allowed) return <Alert severity="info">{review ? 'Manager or administrator access is required.' : 'Enumeration staff access is required.'}</Alert>;
    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        <PageHeader title={inline.view ? sections[inline.view].label : rootLabel} description={review ? 'Review the field record, then confirm it or request follow-up.' : 'Record field visits without creating incomplete customer accounts.'}
            inlineNavigation={inline.navigation} actions={!review && (!inline.view ? <LdButton onClick={() => open('new')}>New Visit</LdButton>
                : inline.view === 'visit' && canEdit && <LdButton onClick={() => open('edit', id)}>Update Visit</LdButton>)} />
        {error && <Alert severity="error" action={needsRecord && !active && <LdButton variant="outlined" loading={loading} onClick={retry}>Retry</LdButton>}>{error}</Alert>}
        {notice && <Alert severity="success">{notice}</Alert>}
        {!inline.view ? <EnumerationTable mode={mode} revision={revision} onOpen={(visit) => open('visit', visit.id)} />
            : inline.view === 'new' && !review ? <VisitForm saving={saving} onCancel={inline.back}
                onSave={(values) => mutate(() => saveVisit(null, values), (result) => `Visit #${result.id} saved · ${fieldLabels[result.fieldStatus]}.`, inline.close)} />
            : !needsRecord || !id ? <Alert severity="warning">Choose a valid visit.</Alert>
            : !active ? !error && <Skeleton height={320} aria-label="Loading enumeration visit" />
            : inline.view === 'edit' ? !canEdit ? <Alert severity="info">Only the original enumerator can update an unconfirmed visit.</Alert>
                : <VisitForm key={`${id}:${active.version}`} record={active} saving={saving} onCancel={inline.back}
                    onSave={(values) => mutate(() => saveVisit(id, values), (result) => `Visit updated · ${fieldLabels[result.fieldStatus]}.`, inline.close)} />
            : <VisitDetails key={`${id}:${active.version}`} record={active} review={review} saving={saving}
                onReview={(decision, note) => mutate(() => reviewVisit(id, { decision, note, version: active.version }),
                    decision === 'confirmed' ? 'Visit confirmed.' : 'Visit sent for follow-up.')} />}
    </Stack></Box>;
}
EnumerationWorkspace.propTypes = { mode: PropTypes.oneOf(['mine', 'review']) };
