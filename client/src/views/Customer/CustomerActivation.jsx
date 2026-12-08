import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { Alert, Box, Paper, Stack, Typography } from '@mui/material';
import { PageHeader, FormActions } from 'ui-component/PageLayout';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { passwordRules } from 'utils/passwordPolicy';
import { LdButton } from 'utils/myButtons';
import useInlineNavigation from 'utils/useInlineNavigation';
import { requestActivationCode, verifyActivationCode, setCustomerPassword } from 'services/api/customerPortalService';
import { maxCustomerTagLength, validPublicCustomerTag } from 'constants/customerTags';

const sections = { code: { label: 'Verify Phone' }, password: { label: 'Set Password', parent: 'code' } };
export default function CustomerActivation() {
    const [customerId, setCustomerId] = useState('');
    const [challenge, setChallenge] = useState('');
    const [setupToken, setSetupToken] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [complete, setComplete] = useState(false);
    const [cooldown, setCooldown] = useState(0);
    const lock = useRef(false);
    const inline = useInlineNavigation({ sections, rootLabel: 'Activate Customer Account', blocked: busy });
    const { control, handleSubmit, getValues, setValue } = useForm({ shouldUnregister: true, defaultValues: { customerId: '', code: '', password: '', confirmPassword: '' } });
    useEffect(() => {
        if (!cooldown) return undefined;
        const timer = setTimeout(() => setCooldown((previous) => Math.max(0, previous - 1)), 1000);
        return () => clearTimeout(timer);
    }, [cooldown]);
    const send = async (id) => {
        const result = await requestActivationCode(id);
        setCustomerId(id); setChallenge(result.challenge); setSetupToken(''); setNotice(result.message); setCooldown(result.resendAfterSeconds); setValue('code', '');
    };
    const work = async (callback) => {
        if (lock.current) return;
        lock.current = true; setBusy(true); setError('');
        try { await callback(); } catch (err) { setError(err.response?.data?.message || err.message); }
        finally { lock.current = false; setBusy(false); }
    };
    const submit = (values) => work(async () => {
        if (!inline.view) { await send(values.customerId); inline.open('code'); }
        else if (inline.view === 'code') {
            const result = await verifyActivationCode(challenge, values.code);
            setSetupToken(result.setupToken); setNotice('Phone confirmed. Set your password to finish activating your account.'); inline.open('password');
        } else {
            const result = await setCustomerPassword({ setupToken, password: values.password, confirmPassword: values.confirmPassword });
            setSetupToken(''); setChallenge(''); setNotice(result.message); setComplete(true);
        }
    });
    const ready = !inline.view || (inline.view === 'code' ? challenge : setupToken);
    return <Box sx={{ p: { xs: 2, md: 4 }, maxWidth: 650, mx: 'auto', width: '100%' }}><Stack spacing={2}>
        <PageHeader title={complete ? 'Account Activated' : inline.view ? sections[inline.view].label : 'Activate Customer Account'} description="Set up your RytClean account by verifying your registered phone and choosing a password." inlineNavigation={!complete ? inline.navigation : undefined} />
        {error && <Alert severity="error">{error}</Alert>}
        {notice && <Alert severity={complete ? 'success' : 'info'}>{notice}</Alert>}
        {complete ? <LdButton component={Link} to="/login">Sign In with Customer ID</LdButton> : !ready ? <Alert severity="info">This verification step has expired or was refreshed. Use Back to start again. Codes and password-setup tokens are not stored in the browser.</Alert> : <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 }, borderRadius: 3 }}><Stack component="form" noValidate spacing={2} onSubmit={handleSubmit(submit)}>
            {inline.view && <Typography>Customer ID: {customerId}</Typography>}
            {!inline.view ? <>
                <RHFTextField name="customerId" label="Customer Tag ID" control={control} disabled={busy} required
                    transformValue={(value) => value.toUpperCase()} inputProps={{ maxLength: maxCustomerTagLength, autoCapitalize: 'characters' }}
                    helperText="Use your tag (e.g. TM4002) or existing five-digit ID."
                    rules={{ validate: (value) => validPublicCustomerTag(value) || 'Enter your customer tag ID.' }} />
                <Typography variant="body2">We will send a confirmation code to the phone number already registered with the office. Contact the office if that number has changed.</Typography>
            </> : inline.view === 'code' ? <>
                <RHFTextField name="code" label="Six-digit Confirmation Code" control={control} disabled={busy} required autoComplete="one-time-code" inputProps={{ inputMode: 'numeric', maxLength: 6 }} rules={{ required: 'Enter the code', pattern: { value: /^\d{6}$/, message: 'Enter the six-digit code from the SMS' } }} />
                <LdButton variant="outlined" loading={busy} disabled={cooldown > 0} onClick={() => work(() => send(customerId))}>{cooldown > 0 ? `Resend Code in ${cooldown}s` : 'Send a New Code'}</LdButton>
            </> : <>
                <RHFTextField name="password" label="New Password" type="password" control={control} disabled={busy} required autoComplete="new-password" helperText="Use at least 6 characters." rules={passwordRules} />
                <RHFTextField name="confirmPassword" label="Confirm Password" type="password" control={control} disabled={busy} required autoComplete="new-password" rules={{ required: 'Confirm your password', validate: (value) => value === getValues('password') || 'Passwords do not match' }} />
            </>}
            <FormActions loading={busy} submitLabel={!inline.view ? 'Send Confirmation Code' : inline.view === 'code' ? 'Verify Code' : 'Set Password'} onCancel={inline.view ? inline.back : undefined} />
        </Stack></Paper>}
        {!complete && <LdButton component={Link} to="/login" variant="text" disabled={busy}>Already Activated? Sign In</LdButton>}
    </Stack></Box>;
}
