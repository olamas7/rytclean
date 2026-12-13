import { useCallback, useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Controller, useForm } from 'react-hook-form';
import { Alert, FormControlLabel, MenuItem, Paper, Skeleton, Stack, Switch, Typography } from '@mui/material';
import { getBillingSettings, updateBillingSettings } from 'services/api/billingSettingsService';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { LdButton } from 'utils/myButtons';

const BillingSettings = ({ onPendingChange }) => {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const [feedback, setFeedback] = useState('');
    const lock = useRef(false);
    const { control, reset, handleSubmit, watch } = useForm({ defaultValues: { firstMonthPolicy: 'full_month', automaticBilling: false, billingLive: false } });
    const billingLive = watch('billingLive');
    const canManage = ['Admin', 'Super Admin'].includes(localStorage.getItem('admin_role'));
    const load = useCallback(async () => {
        setLoading(true);
        setReady(false);
        setError('');
        try {
            const response = await getBillingSettings();
            if (response.code !== 1) throw new Error(response.message || 'Unable to load billing settings.');
            reset({ ...response.data, automaticBilling: Boolean(response.data.automaticBilling), billingLive: Boolean(response.data.billingLive) });
            setReady(true);
        } catch (err) { setError(err.response?.data?.message || err.message); }
        finally { setLoading(false); }
    }, [reset]);
    useEffect(() => { load(); }, [load]);

    const save = async (values) => {
        if (lock.current || !canManage || !ready || loading) return;
        lock.current = true;
        setSaving(true);
        onPendingChange?.(true);
        setError('');
        setFeedback('');
        try {
            const response = await updateBillingSettings(values);
            if (response.code !== 1) throw new Error(response.message || 'Unable to save billing settings.');
            reset(response.data);
            setFeedback(response.message);
        } catch (err) { setError(err.response?.data?.message || err.message); }
        finally { lock.current = false; setSaving(false); onPendingChange?.(false); }
    };

    return <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 }, borderRadius: 2, maxWidth: 800 }}>
        <Stack component="form" noValidate onSubmit={handleSubmit(save)} spacing={2}>
            <Typography component="h2" variant="h4">Subscription Billing</Typography>
            {error && <Alert severity="error">{error}</Alert>}
            {feedback && <Alert severity="success">{feedback}</Alert>}
            {loading ? <Skeleton height={100} /> : ready ? <>
                <Controller name="billingLive" control={control} render={({ field }) => <FormControlLabel
                    label="Allow customer billing"
                    control={<Switch checked={field.value} onChange={(_, checked) => field.onChange(checked)} disabled={!canManage || saving} />}
                />} />
                <Alert severity={billingLive ? 'info' : 'warning'}>{billingLive
                    ? 'After saving, new eligible registrations issue an upfront bill. Activate each verified existing account from Client Billing; its first bill starts at an upcoming registration anniversary. Prior balances are reviewed separately.'
                    : 'Verification mode: customer details can be saved, but registration, billing activation and billing runs cannot create a bill.'}</Alert>
                <RHFTextField name="firstMonthPolicy" label="First month (legacy calendar billing)" control={control} select disabled={!canManage || saving} rules={{ required: 'Choose a first-month billing rule' }}>
                    <MenuItem value="full_month">Charge the full month</MenuItem>
                    <MenuItem value="prorated">Charge only remaining days</MenuItem>
                </RHFTextField>
                <Typography variant="body2" color="text.secondary">Remaining-days billing includes the joined date and uses the actual number of days in that month. Example: GH₵120 × 15 remaining days ÷ 30 days = GH₵60.</Typography>
                <Typography variant="body2" color="text.secondary">New Standard billing uses full months paid upfront from the service start date. The remaining-days rule applies only to legacy calendar billing.</Typography>
                <Controller
                    name="automaticBilling"
                    control={control}
                    render={({ field }) => (
                        <FormControlLabel
                            label="Automatically generate due monthly bills"
                            control={<Switch checked={billingLive && Boolean(field.value)} onChange={(_, checked) => field.onChange(checked)} disabled={!billingLive || !canManage || saving} />}
                        />
                    )}
                />
                <Typography variant="body2" color="text.secondary">With automatic billing off, staff use Generate Due Bills for scheduled anniversaries.</Typography>
                <Stack direction="row" spacing={1}>
                    <LdButton type="submit" loading={saving} disabled={!canManage} tooltip={!canManage ? 'Administrator access is required' : ''}>Save Billing Settings</LdButton>
                    <LdButton variant="outlined" onClick={load} disabled={saving}>Reload</LdButton>
                </Stack>
            </> : <LdButton variant="outlined" onClick={load}>Retry Billing Settings</LdButton>}
        </Stack>
    </Paper>;
};

BillingSettings.propTypes = { onPendingChange: PropTypes.func };
export default BillingSettings;
