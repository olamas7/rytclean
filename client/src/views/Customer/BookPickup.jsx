import { Alert, Box } from '@mui/material';
import { PageHeader } from 'ui-component/PageLayout';
export default function BookPickup() {
    return <Box sx={{ p: 2 }}><PageHeader title="Book Pickup" /><Alert severity="info">Online special-pickup booking is not connected yet. Contact the office with your customer ID to arrange a pickup. No booking is submitted from this page.</Alert></Box>;
}
