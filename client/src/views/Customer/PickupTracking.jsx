import { Alert, Box } from '@mui/material';
import { PageHeader } from 'ui-component/PageLayout';
export default function PickupTracking() {
    return <Box sx={{ p: 2 }}><PageHeader title="Pickup Tracking" /><Alert severity="info">Customer pickup tracking and collection history are not connected yet. Contact the office for your collection schedule. No demo driver or pickup status is shown.</Alert></Box>;
}
