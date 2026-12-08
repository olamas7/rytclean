import NavGroup from './NavGroup';
import menuItem from 'menu-items';
import { visibleStaffMenus } from 'constants/menuAccess';
import { useMainContext } from 'utils/context/MainContextMenu';

const MenuList = () => {
    const access = useMainContext();
    const role = access ? access.role : localStorage.getItem('admin_role');
    const customer = role === 'Customer';
    const visible = new Set(role && !customer ? visibleStaffMenus(role, access ? access.menuAccess : null).map(({ path }) => path) : []);
    const navItems = menuItem.items.filter((item) => customer ? item.id === 'customer-portal-group' : item.id !== 'customer-portal-group')
        .map((item) => customer ? item : { ...item, children: item.children.filter(({ url }) => visible.has(url)) })
        .filter((item) => item.children.length)
        .map((item) => <NavGroup key={item.id} item={item} />);

    return <>{navItems}</>;
};

export default MenuList;
