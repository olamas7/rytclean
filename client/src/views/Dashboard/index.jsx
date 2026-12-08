import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, CircularProgress } from '@mui/material';
import { roleDefaultRoute } from 'constants/appRoutes';

export default function DashboardIndex() {
  const navigate = useNavigate();

  useEffect(() => {
    navigate(roleDefaultRoute(localStorage.getItem('admin_role')), { replace: true });
  }, [navigate]);

  return (
    <Box display="flex" justifyContent="center" alignItems="center" minHeight="400px">
      <CircularProgress />
    </Box>
  );
}
