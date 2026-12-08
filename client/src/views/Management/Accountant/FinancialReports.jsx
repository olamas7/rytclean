import { useEffect, useState } from 'react';
import { Alert, Box, Grid, Paper, Typography } from '@mui/material';
import { getRevenueSummary } from 'services/mockApi';
import { PageHeader } from 'ui-component/PageLayout';

const FinancialReports = () => {
    const [summary, setSummary] = useState(null);

    useEffect(() => {
        const loadSummary = async () => {
            const response = await getRevenueSummary();
            if (response.code === 1) {
                setSummary(response.data);
            }
        };

        loadSummary();
    }, []);

    return (
        <Box sx={{ p: { xs: 1, md: 2 } }}>
            <PageHeader title="Financial Reports" description="Preview reporting for waste collection billing and payments." />

            <Alert severity="info" sx={{ mb: 2 }}>Sample figures only. Use Client Billing for actual invoices, balances and payments.</Alert>
            <Grid container spacing={2.5}>
                <Grid item xs={12} sm={6} md={3}>
                    <Paper sx={{ p: 2.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="body2" color="text.secondary">
                            Total Revenue
                        </Typography>
                        <Typography variant="h4">GHS {summary?.totalRevenue || 0}</Typography>
                    </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={3}>
                    <Paper sx={{ p: 2.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="body2" color="text.secondary">
                            Pending Payments
                        </Typography>
                        <Typography variant="h4">GHS {summary?.pendingPayments || 0}</Typography>
                    </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={3}>
                    <Paper sx={{ p: 2.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="body2" color="text.secondary">
                            Paid Invoices
                        </Typography>
                        <Typography variant="h4">{summary?.paidInvoices || 0}</Typography>
                    </Paper>
                </Grid>
                <Grid item xs={12} sm={6} md={3}>
                    <Paper sx={{ p: 2.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="body2" color="text.secondary">
                             Waste Pickup Completion
                        </Typography>
                        <Typography variant="h4">{summary?.pickupCompletionRate || 0}%</Typography>
                    </Paper>
                </Grid>

                <Grid item xs={12}>
                    <Paper sx={{ p: 2.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="h4" sx={{ mb: 1.5 }}>
                            Payment Trends
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                            Monthly payment trends and report downloads are not available yet.
                        </Typography>
                    </Paper>
                </Grid>
            </Grid>
        </Box>
    );
};

export default FinancialReports;
