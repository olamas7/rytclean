import { Alert, Box, Grid } from '@mui/material';
import { Navigate, useLocation } from 'react-router-dom';
import PropTypes from 'prop-types';
import { legacyWorkspaceDestination, movedAccountantPanels, workspaceMenus } from 'constants/workspaceMenus';
import { allowedMenuCards, allowedStaffCardIds } from 'constants/menuAccess';
import useInlineNavigation from 'utils/useInlineNavigation';
import { useMainContext } from 'utils/context/MainContextMenu';
import InlineMenuCard from './InlineMenuCard';
import { PageHeader, WorkspaceNavigationContext } from './PageLayout';

// Each panel continues to own its existing forms and their query parameters.
const panelContextKeys = ['view', 'section', 'action', 'fleetView', 'tab', 'customer', 'activity', 'observedCustomer',
    'payment', 'entry', 'invoice', 'pickup', 'plan', 'request', 'category', 'user', 'driver', 'zone', 'route', 'run', 'stop', 'vehicle', 'operation'];
export const workspaceNavigation = (workspace) => ({
    sections: Object.fromEntries(workspace.cards.map((card) => [card.id, { label: card.label }])),
    rootLabel: workspace.title, parameter: 'panel', contextKeys: panelContextKeys
});
const accountantWorkspace = workspaceMenus.find(({ key }) => key === 'accountant');
const movedPanels = new Set(Object.values(movedAccountantPanels));

export default function WorkspaceMenu({ workspace, panels }) {
    const location = useLocation();
    const inline = useInlineNavigation(workspaceNavigation(workspace));
    const access = useMainContext();
    const role = access ? access.role : localStorage.getItem('admin_role');
    const oldPanel = inline.params.get('panel');
    if (workspace.key === 'manager' && movedPanels.has(oldPanel)) {
        return <Navigate replace to={legacyWorkspaceDestination(location, accountantWorkspace, { id: oldPanel })} />;
    }
    const allowed = Boolean(role) && (workspace.key === 'customer' ? role === 'Customer' : role !== 'Customer');
    const cards = allowedMenuCards(workspace, role, workspace.key === 'customer' || !access ? null : access.menuAccess);
    const card = allowed ? cards.find(({ id }) => id === inline.view) : null;
    if (card) return <WorkspaceNavigationContext.Provider value={inline.navigation}>{panels[card.id]}</WorkspaceNavigationContext.Provider>;
    if (allowed && inline.view) return <Box sx={{ p: { xs: 1, md: 2 } }}>
        <PageHeader title={workspace.title} inlineNavigation={cards.length ? inline.navigation : undefined} />
        <Alert severity="info">This page is not assigned to your account.</Alert>
    </Box>;
    return <Box sx={{ p: { xs: 1, md: 2 } }}>
        <PageHeader title={workspace.title} description={allowed && cards.length ? 'Choose a section to open.' : undefined} />
        {allowed && cards.length ? <Grid container spacing={2}>{cards.map(({ id, label, description, Icon, tone }) => (
            <Grid key={id} item xs={12} sm={6} lg={4}>
                <InlineMenuCard label={label} description={description} icon={<Icon />} tone={tone} onOpen={() => inline.open(id)} />
            </Grid>
        ))}</Grid> : <Alert severity="info">{allowed ? 'No menu cards are assigned here. Contact your administrator if you need access.'
            : workspace.key === 'customer' ? 'Use your customer login to open this workspace.' : 'Staff access is required.'}</Alert>}
    </Box>;
}

export function LegacyWorkspacePage({ workspace, card }) {
    const location = useLocation();
    return <Navigate replace to={legacyWorkspaceDestination(location, workspace, card)} />;
}

export function LegacyStaffPage({ cardId, children }) {
    const access = useMainContext();
    if (access && (access.role === 'Customer' || !allowedStaffCardIds(access.role, access.menuAccess).has(cardId))) {
        return <Alert severity="info">This page is not assigned to your account.</Alert>;
    }
    return children;
}

WorkspaceMenu.propTypes = { workspace: PropTypes.object.isRequired, panels: PropTypes.object.isRequired };
LegacyWorkspacePage.propTypes = { workspace: PropTypes.object.isRequired, card: PropTypes.object.isRequired };
LegacyStaffPage.propTypes = { cardId: PropTypes.string.isRequired, children: PropTypes.node.isRequired };
