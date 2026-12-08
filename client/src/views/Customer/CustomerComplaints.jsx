import { Alert, Box } from '@mui/material';
import { PageHeader } from 'ui-component/PageLayout';

export default function CustomerComplaints() {
    return <Box sx={{ p: { xs: 1, md: 2 } }}>
        <PageHeader title="Complaints / Support" description="Customer collection issues and pickup evidence." />
        <Alert severity="info">Online customer complaint submission/history is not connected yet. Contact support with your customer ID. Staff can record the complaint in Complaints Overview; it will flag your assigned collection stop and require photo evidence. No complaint has been submitted from this page.</Alert>
    </Box>;
}
