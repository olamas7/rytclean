import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Alert, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material';
import { useForm } from 'react-hook-form';
import { getPaymentCorrectionContext } from 'services/api/billingService';
import { FormActions } from 'ui-component/PageLayout';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { formatCurrency } from 'utils/formatters';

export default function PaymentCorrectionForm({ payment, accounts, onSave, onCancel, saving, error }) {
    const { control, watch, handleSubmit } = useForm({ defaultValues: { destinationCode: '', note: '' } });
    const [phone, setPhone] = useState('');
    const [contextError, setContextError] = useState('');
    const [confirmedByPhone, setConfirmed] = useState(false);
    const code = watch('destinationCode').trim().toUpperCase();
    const destination = accounts.find((account) => account.id.toUpperCase() === code);
    const validDestination = destination?.customerStatus === 'active' && destination.id !== payment.customerId;
    useEffect(() => {
        let active = true;
        getPaymentCorrectionContext(payment.id).then((response) => {
            if (response.code !== 1) throw new Error(response.message);
            if (active) setPhone(response.data.payerPhone);
        }).catch((err) => { if (active) setContextError(err.response?.data?.message || err.message); });
        return () => { active = false; };
    }, [payment.id]);
    return <Stack spacing={2} component="form" noValidate onSubmit={handleSubmit(({ note }) => {
        if (validDestination && phone && confirmedByPhone) onSave({ destinationCode: destination.id, note: note.trim(), confirmedByPhone });
    })}>
        <Typography>{formatCurrency(payment.amountCents / 100)} · {payment.receipt} · {payment.reference}</Typography>
        <Typography>Credited to <strong>{payment.fullName}</strong> ({payment.customerId})</Typography>
        {contextError ? <Alert severity="error">{contextError}</Alert> : <Alert severity="info">
            {phone ? <>Call the payer at <strong>{phone}</strong> to confirm the intended customer.</> : 'Loading the payment wallet number…'}
        </Alert>}
        {error && <Alert severity="error">{error}</Alert>}
        <RHFTextField name="destinationCode" label="Intended Customer Tag ID" control={control} required disabled={saving}
            transformValue={(value) => { setConfirmed(false); return value.toUpperCase(); }} inputProps={{ maxLength: 60 }}
            rules={{ validate: () => validDestination || 'Enter the tag of a different, active customer.' }}
            helperText={destination ? `${destination.fullName} (${destination.id})${validDestination ? '' : ' — not eligible'}` : code ? 'No matching customer tag.' : 'Enter the exact tag and confirm the customer name.'} />
        <RHFTextField name="note" label="Phone Confirmation Note" control={control} required multiline minRows={2} disabled={saving}
            inputProps={{ maxLength: 500 }} rules={{ validate: (value) => Boolean(value.trim()) || 'Enter a short note about the confirmation.' }}
            helperText="Record what the payer confirmed. Do not enter PINs or verification codes." />
        <FormControlLabel label="I called the payer and confirmed the intended customer."
            control={<Checkbox checked={confirmedByPhone} disabled={!phone || !validDestination || saving} onChange={(_, checked) => setConfirmed(checked)} />}
        />
        <FormActions onCancel={onCancel} loading={saving} disabled={!phone || !validDestination || !confirmedByPhone} submitLabel="Submit for Approval" />
    </Stack>;
}

PaymentCorrectionForm.propTypes = {
    payment: PropTypes.object.isRequired, accounts: PropTypes.array.isRequired,
    onSave: PropTypes.func.isRequired, onCancel: PropTypes.func.isRequired, saving: PropTypes.bool, error: PropTypes.string
};
