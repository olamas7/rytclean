import { workspaceRoutes } from './appRoutes';
import { supportSections } from './supportSections';
import { workspaceMenus } from './workspaceMenus';

const fieldRoles = ['Admin', 'Super Admin', 'Manager', 'Staff', 'Support'];
export const staffMenuGroups = [...workspaceMenus.filter(({ key }) => key !== 'customer' && key !== 'admin'), {
    key: 'support', title: 'Support', path: workspaceRoutes.support,
    cards: Object.entries(supportSections).filter(([, section]) => !section.parent).map(([key, section]) => ({
        id: `support-${key}`, label: section.label, ...(key === 'field' && { roles: fieldRoles })
    }))
}, workspaceMenus.find(({ key }) => key === 'admin')];

const eligibleCards = (group, role) => group.cards.filter(({ roles }) => !roles || roles.includes(role));
export const allowedMenuCards = (group, role, menuAccess) => eligibleCards(group, role).filter(({ id, defaultRoles }) =>
    menuAccess == null ? !defaultRoles || defaultRoles.includes(role) : menuAccess.includes(id));
export const eligibleStaffCardIds = (role) => new Set(staffMenuGroups.flatMap((group) => eligibleCards(group, role).map(({ id }) => id)));
export const visibleStaffMenus = (role, menuAccess) => staffMenuGroups.filter((group) => allowedMenuCards(group, role, menuAccess).length > 0);
export const allowedStaffCardIds = (role, menuAccess) => new Set(staffMenuGroups.flatMap((group) =>
    allowedMenuCards(group, role, menuAccess).map(({ id }) => id)));

const defaultWorkspaceByRole = {
    Admin: 'admin', Manager: 'manager', Driver: 'driver', Supervisor: 'driver', Accountant: 'accountant', Support: 'support'
};
export const defaultMenuAccessForRole = (role) => {
    if (role === 'Super Admin') return [...allowedStaffCardIds(role, null)];
    if (role === 'Staff') return ['support-field'];
    const group = staffMenuGroups.find(({ key }) => key === defaultWorkspaceByRole[role]);
    return group ? allowedMenuCards(group, role, null).map(({ id }) => id) : [];
};

export const setMenuGroupAccess = (selected, groupIds, checked, required = []) => checked
    ? [...new Set([...selected, ...groupIds])]
    : selected.filter((id) => !groupIds.includes(id) || required.includes(id));
