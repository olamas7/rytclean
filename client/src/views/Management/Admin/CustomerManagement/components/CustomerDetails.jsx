import { useState } from 'react';
import PropTypes from 'prop-types';
import { Alert, Box, Grid, Paper, Stack, Typography } from '@mui/material';
import { AccountBalanceWallet, Edit, Place } from '@mui/icons-material';
import RecordAttribution from 'ui-component/RecordAttribution';
import StatusBadge from 'ui-component/StatusBadge';
import { PageHeader } from 'ui-component/PageLayout';
import { formatCurrency, formatDate } from 'utils/formatters';
import { customerAddressText } from 'utils/customerAddress';
import { STANDARD_PLAN_CODE, standardBinLabel } from 'constants/standardBins';
import { LdButton } from 'utils/myButtons';
import CustomerLocationPreviewMap from './CustomerLocationPreviewMap';
import HousePhotoPreview from './HousePhotoPreview';

const cardStyle = { p: 2, borderRadius: 3, height: '100%' };
const CustomerDetails = ({ customer, navigation, hasLocation, canViewBilling, onEdit, onAccount, feedback }) => {
    const [mapOpen, setMapOpen] = useState(false);
    const address = customerAddressText(customer);
    const fields = [
        ['Phone', customer.phone],
        ['Email', customer.email],
        ['Client category', customer.categoryName || 'Not assigned'],
        ['Zone', customer.zoneName || customer.zoneId || 'Not assigned'],
        ['Joined', formatDate(customer.joinedDate)],
        ['Status', customer.status]
    ];
    return <Stack spacing={2}>
        <PageHeader title={customer.fullName?.toUpperCase()} description={`Customer ID: ${customer.id}`} inlineNavigation={navigation} actions={<>
            <LdButton variant="outlined" startIcon={<AccountBalanceWallet />} disabled={!canViewBilling} tooltip={canViewBilling ? undefined : 'Financial account access is required'} onClick={onAccount}>Billing &amp; Payments</LdButton>
            <LdButton startIcon={<Edit />} onClick={onEdit}>Edit Customer</LdButton>
        </>} />
        {feedback}
        {customer.enumerationReviewStatus === 'follow_up' && <Alert severity="info">Enumeration follow-up: {customer.enumerationReviewNote}</Alert>}
        <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
                <Paper variant="outlined" sx={cardStyle}>
                    <Typography variant="h4" component="h2">Customer Information</Typography>
                    <Grid component="dl" container spacing={1.5} sx={{ mb: 0, mt: 0.5 }}>
                        {fields.map(([label, value]) => <Grid item component="div" xs={12} sm={6} key={label}>
                            <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
                            <Box component="dd" sx={{ m: 0, typography: 'body2', overflowWrap: 'anywhere' }}>{label === 'Status' && value ? <StatusBadge label={value} /> : value || 'Not recorded'}</Box>
                        </Grid>)}
                    </Grid>
                </Paper>
            </Grid>
            <Grid item xs={12} md={6}>
                <Paper variant="outlined" sx={cardStyle}>
                    <Stack spacing={1}>
                        <Typography variant="h4" component="h2">Subscription</Typography>
                        <Typography variant="body2">{standardBinLabel(customer)}</Typography>
                        {customer.planId && customer.planId !== STANDARD_PLAN_CODE && <Typography variant="body2" color="text.secondary">Billing terms on file: {customer.planName || customer.planId}</Typography>}
                        {customer.customRateCents != null && <Typography variant="body2">Agreed monthly rate: {formatCurrency(Number(customer.customRateCents) / 100)}</Typography>}
                        {customer.customRateCents == null && customer.planId !== STANDARD_PLAN_CODE && customer.currentPlanAmount != null &&
                            <Typography variant="body2">Amount on file: {formatCurrency(customer.currentPlanAmount)} ({customer.billingCycle})</Typography>}
                        {customer.pickupFrequency != null && <Typography variant="body2">Pickups per week: {customer.pickupFrequency}</Typography>}
                        {customer.pendingPlanId && <Typography variant="body2">Next plan: {customer.pendingPlanName || customer.pendingPlanId} · {formatDate(customer.pendingPlanDate)}</Typography>}
                        <Typography variant="body2">Billing: {(customer.billingStatus || 'needs review').replaceAll('_', ' ')}</Typography>
                        <Typography variant="h4" component="h2">Staff Activity</Typography>
                        <RecordAttribution {...customer} createdLabel="Registered" />
                    </Stack>
                </Paper>
            </Grid>
            <Grid item xs={12} md={6}>
                <Paper variant="outlined" sx={cardStyle}>
                    <Stack spacing={1} alignItems="flex-start">
                        <Typography variant="h4" component="h2">Pickup Location</Typography>
                        {address && <Typography variant="body2" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>Address / location description: {address}</Typography>}
                        <Typography variant="body2">Bins observed: {customer.binCount ?? 'Not recorded'}</Typography>
                        {customer.binRateNote && <Typography variant="body2" sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>Bin or rate notes / other observed notes: {customer.binRateNote}</Typography>}
                        {customer.locationAddress && customer.locationAddress !== address && <Typography variant="body2">Map address: {customer.locationAddress}</Typography>}
                        <Typography variant="body2">Next pickup: {customer.nextPickupDate ? formatDate(customer.nextPickupDate) : 'Not scheduled'}</Typography>
                        {hasLocation ? <>
                            <Typography variant="caption" color="text.secondary">{customer.latitude}, {customer.longitude}</Typography>
                            <LdButton variant="outlined" startIcon={<Place />} aria-expanded={mapOpen} aria-controls="customer-detail-map" onClick={() => setMapOpen((open) => !open)}>{mapOpen ? 'Hide Map' : 'Show Map'}</LdButton>
                            <Box id="customer-detail-map" sx={{ width: '100%' }}>{mapOpen && <CustomerLocationPreviewMap latitude={customer.latitude} longitude={customer.longitude} label={customer.locationAddress || customer.fullName} />}</Box>
                        </> : <Typography color="text.secondary" variant="body2">No map location saved.</Typography>}
                    </Stack>
                </Paper>
            </Grid>
            <Grid item xs={12} md={6}>
                <Paper variant="outlined" sx={cardStyle}>
                    <Stack spacing={1}>
                        <Typography variant="h4" component="h2">House / Frontage Photo</Typography>
                        <HousePhotoPreview customerId={customer.id} hasPhoto={Boolean(customer.hasHousePhoto)} name={customer.fullName} version={customer.updated_at} />
                    </Stack>
                </Paper>
            </Grid>
            <Grid item xs={12} md={6}>
                <Paper variant="outlined" sx={cardStyle}>
                    <Stack spacing={1}>
                        <Typography variant="h4" component="h2">Bin Photo</Typography>
                        <HousePhotoPreview type="bin" customerId={customer.id} hasPhoto={Boolean(customer.hasBinPhoto)} name={customer.fullName} version={customer.updated_at} />
                    </Stack>
                </Paper>
            </Grid>
        </Grid>
    </Stack>;
};

CustomerDetails.propTypes = {
    customer: PropTypes.object.isRequired,
    navigation: PropTypes.object.isRequired,
    hasLocation: PropTypes.bool,
    canViewBilling: PropTypes.bool,
    onEdit: PropTypes.func.isRequired,
    onAccount: PropTypes.func.isRequired,
    feedback: PropTypes.node
};

export default CustomerDetails;
