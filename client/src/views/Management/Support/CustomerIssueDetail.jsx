import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Grid, Paper, Stack, Typography } from '@mui/material';
import Timeline from '@mui/lab/Timeline';
import TimelineItem from '@mui/lab/TimelineItem';
import TimelineSeparator from '@mui/lab/TimelineSeparator';
import TimelineDot from '@mui/lab/TimelineDot';
import TimelineConnector from '@mui/lab/TimelineConnector';
import TimelineContent from '@mui/lab/TimelineContent';
import { getComplaints, getCustomers, getTickets } from 'services/mockApi';

const ISSUE_TICKET_ID = 'TKT-5001';

const CustomerIssueDetail = () => {
    const [ticket, setTicket] = useState(null);
    const [complaint, setComplaint] = useState(null);
    const [customer, setCustomer] = useState(null);
    const resolutionStatus = ticket?.status || 'Not recorded';

    useEffect(() => {
        const loadData = async () => {
            const [ticketsRes, complaintsRes, customersRes] = await Promise.all([getTickets(), getComplaints(), getCustomers()]);

            if (ticketsRes.code !== 1 || complaintsRes.code !== 1 || customersRes.code !== 1) {
                return;
            }

            const selectedTicket = ticketsRes.data.find((item) => item.id === ISSUE_TICKET_ID) || ticketsRes.data[0] || null;
            const selectedComplaint = complaintsRes.data.find((item) => item.id === selectedTicket?.complaintId) || null;
            const selectedCustomer = customersRes.data.find((item) => item.id === selectedTicket?.customerId) || null;

            setTicket(selectedTicket);
            setComplaint(selectedComplaint);
            setCustomer(selectedCustomer);
        };

        loadData();
    }, []);

    const timelineItems = useMemo(
        () => [
            { title: 'Ticket Created', text: ticket?.updatedAt ? ticket.updatedAt.slice(0, 10) : '-' },
            { title: 'Complaint Logged', text: complaint?.createdAt ? complaint.createdAt.slice(0, 10) : '-' },
            { title: 'Latest Status', text: resolutionStatus }
        ],
        [complaint?.createdAt, resolutionStatus, ticket?.updatedAt]
    );

    return (
        <Box>
            <Alert severity="info" sx={{ mb: 2 }}>Sample complaint only. Use Ticket Management to review and resolve actual collection issues.</Alert>
            <Grid container spacing={2.5}>
                <Grid item xs={12} md={7}>
                    <Paper sx={{ p: 2.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                        <Stack spacing={1}>
                            <Typography variant="h4">Ticket Information</Typography>
                            <Typography variant="body2">Ticket ID: {ticket?.id || '-'}</Typography>
                            <Typography variant="body2">Customer: {customer?.fullName || '-'}</Typography>
                            <Typography variant="body2">Contact: {customer?.phone || '-'}</Typography>
                            <Typography variant="body2">Issue Type: {complaint?.category || '-'}</Typography>
                            <Typography variant="body2">Issue Details: {complaint?.message || '-'}</Typography>
                            <Typography variant="body2">Assigned To: {ticket?.assignedTo || '-'}</Typography>
                        </Stack>
                    </Paper>

                </Grid>

                <Grid item xs={12} md={5}>
                    <Paper sx={{ p: 2.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', mb: 2.5 }}>
                        <Typography variant="h4" sx={{ mb: 1.5 }}>
                            Resolution Status
                        </Typography>
                        <Typography variant="body2" sx={{ textTransform: 'capitalize' }}>{resolutionStatus}</Typography>
                    </Paper>

                    <Paper sx={{ p: 2.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="h4" sx={{ mb: 1.5 }}>
                            Issue Timeline
                        </Typography>
                        <Timeline sx={{ p: 0 }}>
                            {timelineItems.map((item, index) => (
                                <TimelineItem key={item.title}>
                                    <TimelineSeparator>
                                        <TimelineDot />
                                        {index < timelineItems.length - 1 ? <TimelineConnector /> : null}
                                    </TimelineSeparator>
                                    <TimelineContent>
                                        <Typography variant="subtitle2">{item.title}</Typography>
                                        <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize' }}>
                                            {item.text}
                                        </Typography>
                                    </TimelineContent>
                                </TimelineItem>
                            ))}
                        </Timeline>
                    </Paper>
                </Grid>
            </Grid>
        </Box>
    );
};

export default CustomerIssueDetail;
