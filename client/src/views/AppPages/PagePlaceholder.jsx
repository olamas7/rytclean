import PropTypes from 'prop-types';
import { Alert, Box } from '@mui/material';
import { APP_NAME } from 'constants/branding';
import { PageHeader } from 'ui-component/PageLayout';

export default function PagePlaceholder({ title, section }) {
  return <Box sx={{ p: { xs: 1, md: 2 } }}>
    <PageHeader title={title} description={`${APP_NAME} · ${section}`} />
    <Alert severity="info">This page is not available yet. Use the menu to open another section.</Alert>
  </Box>;
}

PagePlaceholder.propTypes = {
  title: PropTypes.string.isRequired,
  section: PropTypes.string.isRequired
};
