import Typography from '@mui/material/Typography';
import { APP_MOTTO, APP_NAME } from 'constants/branding';

const AuthFooter = () => (
  <Typography variant="caption" color="text.secondary">
    © {new Date().getFullYear()} {APP_NAME}. <br />
    {APP_MOTTO}
  </Typography>
);

export default AuthFooter;
