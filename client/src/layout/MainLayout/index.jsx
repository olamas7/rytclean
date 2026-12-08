import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';

// material-ui
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Toolbar from '@mui/material/Toolbar';
import useMediaQuery from '@mui/material/useMediaQuery';

// project imports
import { Alert, CssBaseline, Typography, styled, useTheme } from '@mui/material';
import { roleDefaultRoute } from 'constants/appRoutes';
import { visibleStaffMenus } from 'constants/menuAccess';
import { useMainContext } from 'utils/context/MainContextMenu';
import { LdButton } from 'utils/myButtons';
import Header from './Header';
import Sidebar from './Sidebar';
import { SET_MENU } from 'store/actions';
import { drawerWidth } from 'store/constant';

const Main = styled('main', { shouldForwardProp: (prop) => prop !== 'open' && prop !== 'theme' })(({ theme, open }) => ({
  ...theme.typography.mainContent,
  borderBottomLeftRadius: 0,
  borderBottomRightRadius: 0,
  transition: theme.transitions.create(
    'margin',
    open
      ? {
          easing: theme.transitions.easing.easeOut,
          duration: theme.transitions.duration.enteringScreen
        }
      : {
          easing: theme.transitions.easing.sharp,
          duration: theme.transitions.duration.leavingScreen
        }
  ),
  [theme.breakpoints.up('md')]: {
    marginLeft: open ? 0 : -(drawerWidth - 20),
    width: `calc(100% - ${drawerWidth}px)`
  },
  [theme.breakpoints.down('md')]: {
    marginLeft: '20px',
    width: `calc(100% - ${drawerWidth}px)`,
    padding: '16px',
    marginRight: '20px'
  },
  [theme.breakpoints.down('sm')]: {
    marginLeft: '10px',
    width: `calc(100% - ${drawerWidth}px)`,
    padding: '16px',
    marginRight: '10px'
  }
}));

// ==============================|| MAIN LAYOUT ||============================== //

const MainLayout = () => {
  const access = useMainContext();
  const location = useLocation();
  const theme = useTheme();
  const matchDownMd = useMediaQuery(theme.breakpoints.down('md'));

  // Handle left drawer
  const leftDrawerOpened = useSelector((state) => state.customization.opened);
  const dispatch = useDispatch();
  const handleLeftDrawerToggle = () => {
    dispatch({ type: SET_MENU, opened: !leftDrawerOpened });
  };
  const menus = access?.role && access.role !== 'Customer' ? visibleStaffMenus(access.role, access.menuAccess) : null;
  const defaultPath = roleDefaultRoute(access?.role);
  const firstMenu = menus?.length && !location.search && location.pathname === defaultPath && !menus.some(({ path }) => path === defaultPath)
    ? menus[0].path : null;

  return (
    <Box sx={{ display: 'flex' }}>
      <CssBaseline />
      {/* header */}
      <AppBar
        enableColorOnDark
        position="fixed"
        color="inherit"
        elevation={0}
        sx={{
          bgcolor: theme.palette.background.default,
          transition: leftDrawerOpened ? theme.transitions.create('width') : 'none'
        }}
      >
        <Toolbar>
          <Header handleLeftDrawerToggle={handleLeftDrawerToggle} />
        </Toolbar>
      </AppBar>

      <Sidebar drawerOpen={!matchDownMd ? leftDrawerOpened : !leftDrawerOpened} drawerToggle={handleLeftDrawerToggle} />

      {/* main content */}
      <Main theme={theme} open={leftDrawerOpened}>
        {access?.loading ? <Typography role="status" sx={{ p: 2 }}>Loading your menus…</Typography>
          : access?.error ? <Alert severity="error" action={<LdButton onClick={access.refresh}>Retry</LdButton>}>{access.error}</Alert>
            : firstMenu ? <Navigate replace to={firstMenu} /> : <Outlet />}
      </Main>
    </Box>
  );
};

export default MainLayout;
