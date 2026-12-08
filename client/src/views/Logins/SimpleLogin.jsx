import { useRef, useState } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { 
    Typography, 
    Box, 
    InputAdornment, 
    Divider, 
    IconButton,
    Stack
} from '@mui/material';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { SnackError, SnackSuccess } from 'utils/Snackbars';
import Axios from 'axios';
import { LdButton } from 'utils/myButtons';
import { APP_NAME } from 'constants/branding';
import { roleDefaultRoute } from 'constants/appRoutes';
import RequiredPasswordChange from './RequiredPasswordChange';
import { 
    PersonOutline, 
    LockOutlined, 
    Visibility,
    VisibilityOff,
    Login
} from '@mui/icons-material';

export default function SimpleLogin() {
  const methods = useForm();
  const { handleSubmit, control, reset } = methods;
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [changeToken, setChangeToken] = useState('');
  const submitting = useRef(false);
  
  // Snackbars
  const [snackMessage, setSnackMessage] = useState('');
  const [openError, setOpenError] = useState(false);
  const [openSuccess, setOpenSuccess] = useState(false);

  const reportError = (message) => {
    setSnackMessage(message);
    setOpenError(true);
  };
  const finishSignIn = ({ token, user }) => {
    localStorage.setItem('token', token);
    localStorage.setItem('userMID', user.id);
    localStorage.setItem('admin_user', user.username);
    localStorage.setItem('userMName', user.fullname);
    localStorage.setItem('admin_role', user.role);
    setChangeToken('');
    setSnackMessage('Login successful. Redirecting...');
    setOpenSuccess(true);
    window.location.replace(roleDefaultRoute(user.role));
  };
  const submit = async (work, apply) => {
    if (submitting.current) return;
    submitting.current = true; setLoading(true); setOpenError(false);
    try {
      const { data } = await work();
      if (data.code === 1) apply(data);
      else reportError(data.message || 'Unable to sign in.');
    } catch (err) {
      if (err.response?.status === 401) setChangeToken('');
      reportError(err.response?.data?.message || 'Unable to complete the request. Please try again.');
    } finally {
      submitting.current = false; setLoading(false);
    }
  };
  const onSubmit = (data) => submit(() => Axios.post('/api/login', { username: data.username, password: data.password }), (result) => {
    if (!result.passwordChangeRequired) { finishSignIn(result); return; }
    ['token', 'userMID', 'admin_user', 'userMName', 'admin_role'].forEach((key) => localStorage.removeItem(key));
    reset({ username: data.username, password: '' });
    setShowPassword(false);
    setChangeToken(result.changeToken);
  });
  const changePassword = (values) => submit(() => Axios.post('/api/login/change-required-password', values, {
    headers: { 'x-access-token': changeToken }
  }), finishSignIn);

  return (
    <Box>
      <SnackError message={snackMessage} open={openError} setOpen={setOpenError} />
      <SnackSuccess message={snackMessage} open={openSuccess} setOpen={setOpenSuccess} />

      {changeToken ? <RequiredPasswordChange onSubmit={changePassword} loading={loading} onCancel={() => { setChangeToken(''); setOpenError(false); }} /> : <FormProvider {...methods}>
        <Box sx={{ mb: 4 }}>
          <Typography variant="h2" sx={{ fontWeight: 800, mb: 1, color: 'primary.main' }}>
            Sign in to {APP_NAME}
          </Typography>
          <Typography variant="body1" color="text.secondary">
            Access your waste collection account or staff workspace.
          </Typography>
        </Box>

        <form onSubmit={handleSubmit(onSubmit)}>
          <Stack spacing={3}>
            <RHFTextField
              name="username"
              label="Username / Customer ID"
              autoComplete="username"
              placeholder="Enter your username or customer ID"
              fullWidth
              control={control}
              rules={{ required: 'Username is required' }}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <PersonOutline color="primary" />
                  </InputAdornment>
                )
              }}
            />
            <RHFTextField
              name="password"
              label="Password"
              autoComplete="current-password"
              placeholder="Enter your password"
              fullWidth
              type={showPassword ? 'text' : 'password'}
              control={control}
              rules={{ required: 'Password is required' }}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <LockOutlined color="primary" />
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end">
                  <IconButton onClick={() => setShowPassword(!showPassword)} edge="end" aria-label={showPassword ? 'Hide password' : 'Show password'}>
                      {showPassword ? <VisibilityOff color="primary" /> : <Visibility color="primary" />}
                    </IconButton>
                  </InputAdornment>
                )
              }}
            />

            <Box sx={{ mt: 1 }}>
              <LdButton
                fullWidth
                variant="contained"
                size="large"
                type="submit"
                color="primary"
                sx={{
                  py: 1.5,
                  fontSize: '1.1rem',
                  fontWeight: 'bold',
                  borderRadius: 2,
                  boxShadow: '0 4px 12px rgba(222, 81, 4, 0.3)'
                }}
                loading={loading}
                startIcon={<Login />}
              >
                Sign In
              </LdButton>
            </Box>

            <Divider sx={{ my: 1 }}>
              <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 1.5 }}>
                Secure Access
              </Typography>
            </Divider>
          </Stack>
        </form>
      </FormProvider>}
    </Box>
  );
}
