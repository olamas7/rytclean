import { AssignmentOutlined, FactCheckOutlined, HistoryOutlined, PriceCheckOutlined, RestoreFromTrashOutlined } from '@mui/icons-material';
import { Alert, Box, Grid, Stack } from '@mui/material';
import { Navigate, useLocation } from 'react-router-dom';
import { legacyReportSearch, reportNavigation, reportSections } from 'constants/reportSections';
import { PageHeader } from 'ui-component/PageLayout';
import InlineMenuCard from 'ui-component/InlineMenuCard';
import useInlineNavigation from 'utils/useInlineNavigation';
import { CustomerEnumerationActivity } from '../Enumeration/CustomerEnumerationActivity';
import CustomerEnumerationReview from '../Enumeration/CustomerEnumerationReview';
import { managerRoles } from '../Enumeration/EnumerationTable';
import ObservedBinsReport from './ObservedBinsReport';
import BinRateReport from './BinRateReport';
import CustomerNotesReport from './CustomerNotesReport';
const reportPanels = {
    'enumeration-review': <CustomerEnumerationReview embedded />,
    'enumeration-activity': <CustomerEnumerationActivity />,
    'bin-rate-review': <BinRateReport />,
    'customer-notes': <CustomerNotesReport />
};
const reportIcons = {
    'enumeration-review': { icon: <FactCheckOutlined />, tone: 'primary' },
    'enumeration-activity': { icon: <HistoryOutlined />, tone: 'info' },
    'observed-bins': { icon: <RestoreFromTrashOutlined />, tone: 'success' },
    'bin-rate-review': { icon: <PriceCheckOutlined />, tone: 'warning' },
    'customer-notes': { icon: <AssignmentOutlined />, tone: 'secondary' }
};

export default function ReportsOverview() {
    const allowed = managerRoles.includes(localStorage.getItem('admin_role'));
    const location = useLocation();
    const inline = useInlineNavigation(reportNavigation);
    const oldSearch = legacyReportSearch(location.search);
    if (allowed && oldSearch) return <Navigate replace to={{ pathname: location.pathname, search: oldSearch, hash: location.hash }} />;
    const section = allowed && inline.view ? reportSections[inline.view] : null;
    const observedBins = inline.view === 'observed-bins' && Boolean(section);
    const panel = observedBins ? <ObservedBinsReport navigation={inline.navigation} /> : section && reportPanels[section.parent || inline.view];
    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        {!observedBins && (!section || !section.parent) && <PageHeader title={section?.label || 'Reports'}
            description={section?.description || 'Choose a report to review customer and field activity.'}
            inlineNavigation={section ? inline.navigation : undefined} />}
        {!allowed ? <Alert severity="info">Manager or administrator access is required to view reports.</Alert>
            : panel || <Grid container spacing={2}>
                {Object.entries(reportSections).filter(([, report]) => !report.parent).map(([view, report]) => (
                    <Grid key={view} item xs={12} sm={6} lg={4}>
                        <InlineMenuCard label={report.label} description={report.description} {...reportIcons[view]} onOpen={() => inline.open(view)} />
                    </Grid>
                ))}
            </Grid>}
    </Stack></Box>;
}
