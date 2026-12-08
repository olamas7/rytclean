import PropTypes from 'prop-types';
import { Box, Stack, Typography } from '@mui/material';
import { useForm } from 'react-hook-form';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { LdButton } from 'utils/myButtons';
import { passwordRules } from 'utils/passwordPolicy';

export default function RequiredPasswordChange({ onSubmit, onCancel, loading }) {
    const { control, handleSubmit, getValues } = useForm({ defaultValues: { password: '', confirmPassword: '' } });
    return <Stack component="form" spacing={2} noValidate onSubmit={handleSubmit(onSubmit)}>
        <Box>
            <Typography variant="h2" component="h1" sx={{ mb: 1 }}>Change your password</Typography>
            <Typography color="text.secondary">Choose a different password with at least 6 characters. No specific mix of characters is required.</Typography>
        </Box>
        <RHFTextField name="password" label="New password" type="password" autoComplete="new-password" autoFocus required control={control}
            disabled={loading} rules={passwordRules} />
        <RHFTextField name="confirmPassword" label="Confirm new password" type="password" autoComplete="new-password" required control={control}
            disabled={loading} rules={{ required: 'Confirm your new password', validate: (value) => value === getValues('password') || 'Passwords do not match' }} />
        <LdButton fullWidth type="submit" size="large" loading={loading}>Change Password and Sign In</LdButton>
        <LdButton variant="text" disabled={loading} onClick={onCancel}>Back to Sign In</LdButton>
    </Stack>;
}
RequiredPasswordChange.propTypes = { onSubmit: PropTypes.func.isRequired, onCancel: PropTypes.func.isRequired, loading: PropTypes.bool };
