import { useCallback, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { Alert, Box, Grid, Paper, Stack, Typography } from '@mui/material';
import { Print } from '@mui/icons-material';
import { PageHeader, FormActions } from 'ui-component/PageLayout';
import { AppTable, TableActionButton, TablePrimaryText, TableToolbar } from 'utils/controls/Tables';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { LdButton } from 'utils/myButtons';
import useInlineNavigation from 'utils/useInlineNavigation';
import { formatCurrency, formatDate } from 'utils/formatters';
import { paymentMethodLabel, paymentSourceLabel } from 'utils/paymentMethods';
import { printPaymentReceipt } from 'utils/accountPrinting';
import { getMyCustomerAccount, requestCustomerPlan } from 'services/api/customerPortalService';
import { newRequestKey } from 'services/api/billingService';
import StatusBadge from 'ui-component/StatusBadge';

const money = (value) => value == null ? 'Needs review' : formatCurrency(Number(value) / 100);
const titles = { dashboard: 'Customer Dashboard', subscription: 'My Subscription', payments: 'My Payments & Balance', profile: 'My Profile' };
const descriptions = {
    dashboard: 'Your waste collection plan, balance and recent payments.',
    subscription: 'Review your collection plan and request changes for approval.',
    payments: 'View your waste collection balance, invoices and payment receipts.',
    profile: 'Your registered contact details for waste collection services.'
};
const sections = { change: { label: 'Request Plan Change' } };
export default function CustomerAccountOverview({ mode = 'dashboard' }) {
    const [account, setAccount] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [feedback, setFeedback] = useState('');
    const [saving, setSaving] = useState(false);
    const lock = useRef(false);
    const key = useRef(newRequestKey());
    const inline = useInlineNavigation({ sections, rootLabel: titles[mode], contextKeys: ['plan'], blocked: saving });
    const { control, handleSubmit, reset } = useForm({ defaultValues: { reason: '' } });
    const customerLogin = localStorage.getItem('admin_role') === 'Customer';
    const selectedPlanId = inline.params.get('plan');
    const load = useCallback(async () => {
        setLoading(true); setError('');
        try { setAccount(await getMyCustomerAccount()); } catch (err) { setError(err.response?.data?.message || err.message); }
        finally { setLoading(false); }
    }, []);
    useEffect(() => { if (customerLogin) load(); else setLoading(false); }, [customerLogin, load]);
    useEffect(() => { key.current = newRequestKey(); reset({ reason: '' }); }, [inline.view, selectedPlanId, reset]);
    const selected = account?.plans.find((plan) => plan.id === selectedPlanId);
    const submit = (values) => {
        if (lock.current || !selected) return;
        lock.current = true; setSaving(true); setError('');
        requestCustomerPlan({ planId: selected.id, reason: values.reason, requestKey: key.current, expectedAmountCents: selected.amountCents, expectedEffectiveDate: selected.effectiveDate })
            .then(() => { inline.close(); setFeedback('Plan-change request submitted for manager approval. Your current plan has not changed.'); return load(); })
            .catch((err) => setError(err.response?.data?.message || err.message))
            .finally(() => { lock.current = false; setSaving(false); });
    };
    const print = (entry) => { try { printPaymentReceipt(account.customer, entry); } catch (err) { setError(err.message); } };
    const tallyStart = account?.subscription.tallyStartsOn;
    const tallyActive = tallyStart && tallyStart <= new Date().toISOString().slice(0, 10);
    if (!customerLogin) return <Box sx={{ p: 2 }}><PageHeader title={titles[mode]} /><Alert severity="info">Use your verified customer login to view your personal account. Staff can review customer accounts in Client Billing.</Alert></Box>;
    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        <PageHeader title={inline.view ? 'Request Plan Change' : titles[mode]} description={account ? `${account.customer.fullName} · ${account.customer.id}` : descriptions[mode]} inlineNavigation={inline.navigation} actions={!inline.view && <><LdButton variant="outlined" loading={loading} onClick={load}>Refresh</LdButton><LdButton component={Link} to="/pay">Make Payment</LdButton></>} />
        {error && <Alert severity="error" action={<LdButton loading={loading} onClick={load}>Retry</LdButton>}>{error}</Alert>}
        {feedback && <Alert severity="success">{feedback}</Alert>}
        {loading ? <Typography role="status">Loading your account…</Typography> : account && (inline.view ? !selected ? <Alert severity="warning">Select an available plan from your subscription page.</Alert> : <Paper variant="outlined" sx={{ p: 2, borderRadius: 3, maxWidth: 800 }}><Stack component="form" spacing={2} noValidate onSubmit={handleSubmit(submit)}>
            <Typography variant="h3">{selected.name} · {money(selected.amountCents)} / month</Typography>
            <Typography>{selected.pickupFrequency} pickup(s) per week · Earliest effective date: {formatDate(selected.effectiveDate)}</Typography>
            <Alert severity="info">This is a request, not an immediate plan change. A manager must approve it. Approved changes start the month after approval; the price/date will be reviewed at approval. Existing bills stay unchanged.</Alert>
            {account.changeBlockedReason && <Alert severity="warning">{account.changeBlockedReason}</Alert>}
            <RHFTextField name="reason" label="Reason / Notes (Optional)" control={control} multiline minRows={2} disabled={saving} rules={{ maxLength: { value: 500, message: 'Use at most 500 characters' } }} inputProps={{ maxLength: 500 }} />
            <FormActions onCancel={inline.back} loading={saving} disabled={Boolean(account.changeBlockedReason)} submitLabel="Submit for Approval" />
        </Stack></Paper> : <>
            {mode === 'profile' ? <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}><Stack spacing={1}>
                <Typography variant="h3">{account.customer.fullName}</Typography><Typography>Customer ID: {account.customer.id}</Typography>
                <Typography>Phone: {account.customer.phone}</Typography><Typography>Email: {account.customer.email || 'Not provided'}</Typography>
                <Typography>Address: {account.customer.address || 'Not recorded'}</Typography><Typography>Joined: {formatDate(account.customer.joinedDate)}</Typography>
                <Typography variant="body2">Contact the office to update registered details. A phone change requires verification before portal access can continue.</Typography>
            </Stack></Paper> : <>
                <Grid container spacing={2}>{[['Amount Owing', account.balance.owingCents], ['Available Credit', account.balance.creditCents], ['Overdue', account.balance.overdueCents], ['Total Paid', account.balance.totalPaidCents]].map(([label, value]) => <Grid key={label} item xs={12} sm={6} lg={3}><Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}><Typography variant="body2">{label}</Typography><Typography variant="h3">{money(value)}</Typography></Paper></Grid>)}</Grid>
                <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}><Stack spacing={1}>
                     <Typography variant="h3">{tallyActive ? 'Tally Billing' : account.plan?.name || 'Plan needs office review'}</Typography>
                     {tallyStart && <Typography>Tally starts {formatDate(tallyStart)}. Each bill uses GH₵30 per bin emptied, or your agreed monthly amount if no pickups were recorded.</Typography>}
                     {!tallyActive && account.plan && <Typography>{money(account.plan.amountCents)} / {account.plan.billingCycle}{account.plan.customRate ? ' · Agreed rate' : ''} · {account.plan.pickupFrequency} pickup(s) per week</Typography>}
                    <Typography>Billing: {account.subscription.status.replaceAll('_', ' ')}</Typography>
                     {account.subscription.nextBillEligible && <Typography>{account.subscription.prepaid && !tallyActive ? 'Next renewal' : 'Next bill eligible'}: {formatDate(account.subscription.nextBillEligible)}</Typography>}
                    {account.subscription.serviceStatus === 'awaiting_payment' && <Alert severity="info">Pay the outstanding service bill before collection can begin or resume.</Alert>}
                    {account.subscription.serviceStatus === 'scheduled' && <Alert severity="info">Collection starts on the scheduled date if the first bill is settled.</Alert>}
                     {!tallyActive && account.subscription.cycleAmountCents != null && <Typography>Unbilled cycle from {formatDate(account.subscription.cycleStart)} · Frozen rate: {money(account.subscription.cycleAmountCents)}</Typography>}
                    {account.subscription.holdReason && <Alert severity="warning">{account.subscription.holdReason}</Alert>}
                    {account.subscription.status !== 'active' && <Typography variant="body2">The office must review/activate billing. No historical debt is inferred from the plan price.</Typography>}
                    {account.pendingPlan && <Alert severity="info">Approved plan: {account.pendingPlan.name} from {formatDate(account.pendingPlan.effectiveDate)}.</Alert>}
                </Stack></Paper>
                <AppTable ariaLabel="Latest five customer payments" rows={account.payments} pagination={false} emptyTitle="No payments recorded yet" columns={[
                    { id: 'id', label: 'Receipt / Date', render: (entry) => <TablePrimaryText primary={`RCPT-${entry.id}`} secondary={formatDate(entry.date)} /> },
                    { id: 'creditCents', label: 'Amount', render: (entry) => money(entry.creditCents) },
                    { id: 'method', label: 'Method / Reference', render: (entry) => <TablePrimaryText primary={paymentMethodLabel(entry.method)} secondary={entry.reference} /> },
                    { id: 'source', label: 'Paid Via', render: paymentSourceLabel },
                    { id: 'status', label: 'Status', render: (entry) => <StatusBadge label={entry.reversed ? 'reversed' : 'paid'} /> },
                    { id: 'actions', label: 'Receipt', render: (entry) => <TableActionButton label={`Print receipt ${entry.id}`} icon={<Print />} onClick={() => print(entry)} /> }
                ]} toolbar={<TableToolbar title="Latest 5 Payments" count={account.payments.length} />} />
                <AppTable ariaLabel="Customer outstanding invoices" rows={account.invoices} pagination={false} emptyTitle="No outstanding invoices" columns={[
                     { id: 'reference', label: 'Invoice', render: (invoice) => <TablePrimaryText primary={invoice.reference} secondary={
                         `${formatDate(invoice.periodStart)} – ${formatDate(invoice.periodEnd)}${invoice.tallyBins === 0 ? ' · Agreed monthly charge (no pickups)' :
                             invoice.tallyBins != null ? ` · ${invoice.tallyBins} bins × ${money(invoice.tallyRateCents)}` : ''}`} /> },
                    { id: 'outstandingCents', label: 'Outstanding', render: (invoice) => money(invoice.outstandingCents) },
                    { id: 'dueOn', label: 'Due Date', render: (invoice) => formatDate(invoice.dueOn) }
                ]} toolbar={<TableToolbar title="Oldest 5 Outstanding Invoices" count={account.invoices.length} />} />
                <Typography variant="caption">Balances include all posted charges, adjustments and reversals. Reversed payments stay visible for history but are excluded from Total Paid. USSD alternative: *412*99#.</Typography>
                {mode === 'subscription' && <>
                    <Typography variant="h3">Available Monthly Plans</Typography>
                    {account.changeBlockedReason && <Alert severity="info">{account.changeBlockedReason}</Alert>}
                    {!account.plans.length && <Alert severity="info">No monthly plans with a recorded price are available. Contact the office.</Alert>}
                    <Grid container spacing={2}>{account.plans.map((plan) => <Grid key={plan.id} item xs={12} sm={6} lg={4}><Paper variant="outlined" sx={{ p: 2, borderRadius: 3, height: '100%' }}><Stack spacing={1}>
                        <Typography variant="h3">{plan.name}</Typography><Typography>{money(plan.amountCents)} / month</Typography><Typography>{plan.pickupFrequency} pickup(s) per week</Typography>
                        <Typography variant="body2">Next-cycle price from {formatDate(plan.effectiveDate)}</Typography>
                        <LdButton disabled={Boolean(account.changeBlockedReason) || plan.id === account.plan?.id} tooltip={plan.id === account.plan?.id ? 'This is your current plan' : account.changeBlockedReason} onClick={() => inline.open('change', { plan: plan.id })}>{plan.id === account.plan?.id ? 'Current Plan' : 'Request Plan Change'}</LdButton>
                    </Stack></Paper></Grid>)}</Grid>
                    <AppTable ariaLabel="Customer plan change requests" rows={account.requests} emptyTitle="No plan-change requests" columns={[
                        { id: 'planName', label: 'Requested Plan', render: (row) => <TablePrimaryText primary={row.planName} secondary={row.fromPlanName} /> },
                        { id: 'status', label: 'Status', render: (row) => <StatusBadge label={row.status} /> },
                        { id: 'effectiveDate', label: 'Approved Start', render: (row) => row.effectiveDate ? formatDate(row.effectiveDate) : 'Awaiting approval / not scheduled' },
                        { id: 'reviewNote', label: 'Manager Response', render: (row) => row.reviewNote || 'Not reviewed' }
                    ]} toolbar={<TableToolbar title="Latest 10 Plan Requests" count={account.requests.length} />} />
                </>}
            </>}
        </>)}
    </Stack></Box>;
}
CustomerAccountOverview.propTypes = { mode: PropTypes.oneOf(['dashboard', 'subscription', 'payments', 'profile']) };
