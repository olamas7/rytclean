import { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert, Box, MenuItem, Paper, Stack, Typography } from '@mui/material';
import { Visibility } from '@mui/icons-material';
import { getPlanRequests, getPlanRequest, reviewPlanRequest } from 'services/api/customerPortalService';
import { PageHeader, FormActions } from 'ui-component/PageLayout';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { AppTable, TableActionButton, TableFilter, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { LdButton } from 'utils/myButtons';
import useInlineNavigation from 'utils/useInlineNavigation';
import { formatCurrency, formatDate } from 'utils/formatters';
import StatusBadge from 'ui-component/StatusBadge';

const sections = { review: { label: 'Review Plan Request' } };
const money = (value) => formatCurrency(Number(value) / 100);
export default function PlanChangeRequests() {
    const role = localStorage.getItem('admin_role');
    const canDecide = ['Admin', 'Super Admin', 'Manager'].includes(role);
    const allowed = canDecide || role === 'Accountant';
    const [rows, setRows] = useState([]);
    const [detail, setDetail] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [feedback, setFeedback] = useState('');
    const [saving, setSaving] = useState(false);
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('pending');
    const lock = useRef(false);
    const inline = useInlineNavigation({ sections, rootLabel: 'Plan Change Requests', contextKeys: ['request'], blocked: saving });
    const requestId = inline.params.get('request');
    const { control, handleSubmit, watch, reset } = useForm({ defaultValues: { decision: 'approve', note: '' } });
    const decision = watch('decision');
    const load = useCallback(async () => {
        setLoading(true); setError('');
        try {
            if (requestId && inline.view) setDetail(await getPlanRequest(requestId));
            else setRows(await getPlanRequests());
        } catch (err) { setError(err.response?.data?.message || err.message); }
        finally { setLoading(false); }
    }, [requestId, inline.view]);
    useEffect(() => { if (allowed) { setDetail(null); reset({ decision: 'approve', note: '' }); load(); } }, [allowed, load, reset]);
    const submit = (values) => {
        if (!canDecide || lock.current || !detail) return;
        lock.current = true; setSaving(true); setError('');
        reviewPlanRequest(requestId, { ...values, expectedAmountCents: detail.approvalQuote.amountCents, expectedEffectiveDate: detail.approvalQuote.effectiveDate })
            .then((result) => { inline.close(); setFeedback(result.repeated ? 'This review was already saved.' : values.decision === 'approve' ? `Plan approved for ${formatDate(result.effectiveDate)}. Existing bills remain unchanged.` : 'Plan-change request rejected. Current plan unchanged.'); })
            .catch((err) => setError(err.response?.data?.message || err.message))
            .finally(() => { lock.current = false; setSaving(false); });
    };
    if (!allowed) return <Alert severity="info">Financial staff access is required to view plan requests.</Alert>;
    const filtered = rows.filter((row) => (status === 'all' || row.status === status) && `${row.fullName} ${row.customerId} ${row.planName}`.toLowerCase().includes(search.toLowerCase()));
    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        <PageHeader title={inline.view ? 'Review Plan Request' : 'Plan Change Requests'} description="Review customer requests before scheduling a change for the next billing cycle." inlineNavigation={inline.navigation} actions={<LdButton loading={loading} disabled={saving} onClick={load} variant="outlined">Refresh</LdButton>} />
        {!canDecide && <Alert severity="info">A manager or administrator must approve or reject requests.</Alert>}
        {feedback && <Alert severity="success">{feedback}</Alert>}
        {error && <Alert severity="error" action={<LdButton onClick={load} loading={loading}>Retry</LdButton>}>{error}</Alert>}
        {inline.view ? loading ? <Typography role="status">Loading request…</Typography> : detail ? <Paper variant="outlined" sx={{ p: 2, borderRadius: 3, maxWidth: 950 }}><Stack spacing={2}>
            <Typography variant="h3">{detail.fullName} · {detail.customerId}</Typography>
            <Typography>{detail.fromPlanName} → {detail.planName}</Typography>
            <Typography>Customer quote: {money(detail.quotedAmountCents)} / month · Requested start: {formatDate(detail.quotedEffectiveDate)}</Typography>
            <Typography>Reason: {detail.reason || 'Not provided'}</Typography><StatusBadge label={detail.status} />
            {detail.status === 'pending' && canDecide && <Stack component="form" noValidate spacing={2} onSubmit={handleSubmit(submit)}>
                {detail.approvalQuote.blocked ? <Alert severity="warning">{detail.approvalQuote.blocked} You can reject this request with an explanation.</Alert> : <Alert severity="info">Approve at {money(detail.approvalQuote.amountCents)} / month, effective {formatDate(detail.approvalQuote.effectiveDate)}. This is the current approval quote, which may differ from the original request. Existing charges will not be recalculated.</Alert>}
                <RHFTextField name="decision" label="Decision" control={control} select disabled={saving}><MenuItem value="approve" disabled={Boolean(detail.approvalQuote.blocked)}>Approve</MenuItem><MenuItem value="reject">Reject</MenuItem></RHFTextField>
                <RHFTextField name="note" label="Review Note (Visible to Customer)" control={control} required multiline minRows={2} disabled={saving} inputProps={{ maxLength: 500 }} rules={{ required: 'Enter a review note', validate: (value) => Boolean(value.trim()) || 'Enter a review note', maxLength: { value: 500, message: 'Use at most 500 characters' } }} />
                <FormActions onCancel={inline.back} loading={saving} disabled={decision === 'approve' && Boolean(detail.approvalQuote.blocked)} submitLabel={decision === 'approve' ? 'Approve Plan Change' : 'Reject Request'} />
            </Stack>}
            {detail.status !== 'pending' && <><Typography>{detail.reviewNote}</Typography><Typography>Reviewed by: {detail.reviewedBy || 'Office'}{detail.effectiveDate ? ` · Effective ${formatDate(detail.effectiveDate)}` : ''}</Typography></>}
        </Stack></Paper> : !error && <Alert severity="warning">Choose a valid request.</Alert> : <AppTable ariaLabel="Customer plan change approval requests" rows={filtered} loading={loading} error={error} onRetry={load} emptyTitle="No matching plan-change requests" columns={[
            { id: 'fullName', label: 'Customer', render: (row) => <TablePrimaryText primary={row.fullName} secondary={row.customerId} /> },
            { id: 'planName', label: 'Requested / Current Plan', render: (row) => <TablePrimaryText primary={row.planName} secondary={row.fromPlanName} /> },
            { id: 'quotedAmountCents', label: 'Quoted Monthly Rate', render: (row) => money(row.quotedAmountCents) },
            { id: 'createdAt', label: 'Requested', render: (row) => formatDate(row.createdAt) },
            { id: 'status', label: 'Status', render: (row) => <StatusBadge label={row.status} /> },
            { id: 'actions', label: 'Actions', render: (row) => <TableActionButton label={`Review request for ${row.fullName}`} icon={<Visibility />} onClick={() => { setError(''); setFeedback(''); inline.open('review', { request: row.id }); }} /> }
        ]} toolbar={<TableToolbar title="Latest 500 Plan Requests" count={filtered.length} searchValue={search} onSearchChange={setSearch} searchLabel="Search customer or plan" filters={<TableFilter label="Status" value={status} onChange={setStatus} options={['pending', 'approved', 'rejected'].map((value) => ({ value, label: value }))} />} />} />}
    </Stack></Box>;
}
