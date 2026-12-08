import { AssessmentOutlined, ConfirmationNumberOutlined, GroupsOutlined, SpeakerNotesOutlined } from '@mui/icons-material';
import { Alert, Box, Grid, Stack, Tab, Tabs } from '@mui/material';
import { Navigate, useLocation } from 'react-router-dom';
import PropTypes from 'prop-types';
import { isRemovedSupportUserView, legacySupportDestination, supportNavigation, supportSections } from 'constants/supportSections';
import { allowedMenuCards, staffMenuGroups } from 'constants/menuAccess';
import { PageHeader } from 'ui-component/PageLayout';
import InlineMenuCard from 'ui-component/InlineMenuCard';
import useInlineNavigation from 'utils/useInlineNavigation';
import { useMainContext } from 'utils/context/MainContextMenu';
import CustomerManagement from '../Admin/CustomerManagement';
import { CustomerEnumerationActivity } from '../Enumeration/CustomerEnumerationActivity';
import { fieldRoles } from '../Enumeration/useFieldShift';
import TicketManagement from './TicketManagement';
import CustomerIssueDetail from './CustomerIssueDetail';
const supportGroup = staffMenuGroups.find(({ key }) => key === 'support');

const supportIcons = {
    field: { icon: <GroupsOutlined />, tone: 'primary' },
    tickets: { icon: <ConfirmationNumberOutlined />, tone: 'info' },
    'issue-detail': { icon: <SpeakerNotesOutlined />, tone: 'warning' },
    reports: { icon: <AssessmentOutlined />, tone: 'info' }
};

export default function SupportWorkspace({ legacy }) {
    const location = useLocation();
    const inline = useInlineNavigation(supportNavigation);
    const access = useMainContext();
    const role = access ? access.role : localStorage.getItem('admin_role');
    if (legacy || isRemovedSupportUserView(inline.params.get('view'))) return <Navigate replace to={legacySupportDestination(location, legacy)} />;
    if (role === 'Customer') return <Alert severity="info">Staff access is required.</Alert>;
    const section = supportSections[inline.view];
    const rootView = section?.parent || inline.view;
    const visibleCards = access ? new Set(allowedMenuCards(supportGroup, role, access.menuAccess).map(({ id }) => id)) : null;
    if (rootView && visibleCards && !visibleCards.has(`support-${rootView}`)) return <Box sx={{ p: { xs: 1, md: 2 } }}>
        <PageHeader title="Support" inlineNavigation={visibleCards.size ? inline.navigation : undefined} />
        <Alert severity="info">This page is not assigned to your account.</Alert>
    </Box>;
    if (rootView === 'field') return <CustomerManagement inSupport />;
    if (rootView === 'tickets') return <TicketManagement inSupport />;

    return <Box sx={{ p: { xs: 1, md: 2 } }}><Stack spacing={2}>
        <PageHeader title={section?.label || 'Support'}
            description={section?.description || 'Choose a support workspace.'} inlineNavigation={inline.navigation} />
        {rootView === 'issue-detail' ? <CustomerIssueDetail /> : visibleCards?.size === 0
            ? <Alert severity="info">No menu cards are assigned here. Contact your administrator if you need access.</Alert>
            : rootView === 'reports' ? <>
                <Tabs value="enumeration" aria-label="Support report sections">
                    <Tab value="enumeration" label="Enumeration Review" id="support-enumeration-tab" aria-controls="support-enumeration-panel" />
                </Tabs>
                <Box role="tabpanel" id="support-enumeration-panel" aria-labelledby="support-enumeration-tab">
                    <CustomerEnumerationActivity queue personal />
                </Box>
            </>
            : <Grid container spacing={2}>
                {Object.entries(supportSections).filter(([key, view]) => !view.parent && (!visibleCards || visibleCards.has(`support-${key}`))).map(([key, view]) => {
                    const disabled = key === 'field' && !fieldRoles.includes(role);
                    return <Grid key={key} item xs={12} sm={6} lg={4}>
                        <InlineMenuCard label={view.label} description={view.description} {...supportIcons[key]} onOpen={() => inline.open(key)}
                            disabled={disabled} disabledReason="Field staff or manager access is required." />
                    </Grid>;
                })}
            </Grid>}
    </Stack></Box>;
}

SupportWorkspace.propTypes = { legacy: PropTypes.oneOf(['tickets', 'issue-detail', 'users']) };
