import React from 'react';
import { Box, Typography, Grid, Stack, Paper } from '@mui/material';
import { motion } from 'framer-motion';

import { LocalShipping, Payments, Route } from '@mui/icons-material';
import brandMark from 'assets/images/rytcleanfav.png';
import SimpleLogin from './SimpleLogin';
import { APP_DESCRIPTION, APP_MOTTO, APP_NAME } from 'constants/branding';
import { Link } from 'react-router-dom';
import { LdButton } from 'utils/myButtons';
import AuthFooter from 'ui-component/cards/AuthFooter';

export default function LoginPage() {
  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', bgcolor: 'background.paper' }}>
      <Grid container>
        {/* Left Side: Brand Panel */}
        <Grid
          item
          xs={false}
          md={6}
          sx={{
            bgcolor: 'primary.main',
            display: { xs: 'none', md: 'flex' },
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            color: 'white',
            position: 'relative',
            overflow: 'hidden',
            p: 6
          }}
        >
          {/* Background decoration */}
          <Box
            sx={{
              position: 'absolute',
              top: -100,
              left: -100,
              width: 400,
              height: 400,
              borderRadius: '50%',
              bgcolor: 'rgba(255,255,255,0.05)'
            }}
          />
          <Box
            sx={{
              position: 'absolute',
              bottom: -50,
              right: -50,
              width: 300,
              height: 300,
              borderRadius: '50%',
              bgcolor: 'rgba(255,255,255,0.05)'
            }}
          />

          <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8 }}>
            <Stack spacing={4} alignItems="center" sx={{ textAlign: 'center', zIndex: 1 }}>
              <Box
                sx={{
                  bgcolor: 'white',
                  p: 2,
                  borderRadius: 4,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: 10
                }}
              >
                <Box component="img" src={brandMark} alt="" width={80} height={80} />
              </Box>

              <Box>
                <Typography variant="h1" sx={{ color: 'white', fontWeight: 900, fontSize: '4rem', mb: 1, letterSpacing: -1 }}>
                  {APP_NAME}
                </Typography>
                <Typography
                  variant="h4"
                  sx={{ color: 'rgba(255,255,255,0.9)', fontWeight: 500, letterSpacing: 2, textTransform: 'uppercase' }}
                >
                  {APP_MOTTO}
                </Typography>
              </Box>

              <Stack direction="row" spacing={4} sx={{ mt: 4 }}>
                <Stack alignItems="center" spacing={1}>
                  <LocalShipping />
                  <Typography variant="caption">Waste Collection</Typography>
                </Stack>
                <Stack alignItems="center" spacing={1}>
                  <Payments />
                  <Typography variant="caption">Billing &amp; Payments</Typography>
                </Stack>
                <Stack alignItems="center" spacing={1}>
                  <Route />
                  <Typography variant="caption">Routes &amp; Fleet</Typography>
                </Stack>
              </Stack>

              <Typography variant="body1" sx={{ maxWidth: 450, color: 'rgba(255,255,255,0.7)', lineHeight: 1.8, mt: 4 }}>
                {APP_DESCRIPTION}
              </Typography>
            </Stack>
          </motion.div>
        </Grid>

        {/* Right Side: Login Form */}
        <Grid
          item
          xs={12}
          md={6}
          sx={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            p: { xs: 3, md: 8 },
            bgcolor: 'background.default'
          }}
        >
          <Box sx={{ width: '100%', maxWidth: 450 }}>
            {/* Mobile Branding */}
            <Box sx={{ display: { xs: 'flex', md: 'none' }, flexDirection: 'column', alignItems: 'center', mb: 6 }}>
              <Box component="img" src={brandMark} alt="" width={50} height={50} sx={{ mb: 1 }} />
              <Typography variant="h2" sx={{ fontWeight: 900, color: 'primary.main' }}>
                {APP_NAME}
              </Typography>
            </Box>

            <motion.div initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.6, delay: 0.2 }}>
              <Paper elevation={0} sx={{ p: { xs: 0, sm: 4 }, bgcolor: 'transparent' }}>
                <SimpleLogin />
                <Stack spacing={1} sx={{ mt: 3 }}>
                  <LdButton component={Link} to="/pay" variant="outlined">Pay with Customer ID</LdButton>
                  <LdButton component={Link} to="/customer/activate" variant="text">First Time? Activate Customer Account</LdButton>
                  <Typography variant="body2" textAlign="center">Or dial <strong>*412*99#</strong> to pay by USSD.</Typography>
                </Stack>
              </Paper>

              <Box sx={{ mt: 8, textAlign: 'center' }}>
                 <AuthFooter />
              </Box>
            </motion.div>
          </Box>
        </Grid>
      </Grid>
    </Box>
  );
}
