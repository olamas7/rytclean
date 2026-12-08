import React from 'react';
import { Box, Typography, Container } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { LocalShipping, Home } from '@mui/icons-material';
import { APP_NAME } from 'constants/branding';
import { LdButton } from 'utils/myButtons';

const Page404 = () => {
    const navigate = useNavigate();

    return (
        <Box
            sx={{
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                minHeight: '100vh',
                textAlign: 'center',
                bgcolor: 'background.paper'
            }}
        >
            <Container maxWidth="md">
                <LocalShipping sx={{ fontSize: 100, color: 'primary.light', mb: 2, opacity: 0.5 }} />
                <Typography variant="h1" sx={{ fontSize: '6rem', fontWeight: 900, color: 'primary.main', mb: 1 }}>
                    404
                </Typography>
                <Typography variant="h2" sx={{ mb: 3, fontWeight: 700 }}>
                    Page Not Found
                </Typography>
                <Typography variant="body1" color="text.secondary" sx={{ mb: 4, maxWidth: 500, mx: 'auto' }}>
                    We couldn&apos;t find that page in the {APP_NAME} waste management portal.
                </Typography>
                <LdButton
                    variant="contained" 
                    size="large" 
                    startIcon={<Home />} 
                    onClick={() => navigate('/')}
                    sx={{ px: 4, py: 1.5, borderRadius: 2 }}
                >
                    Back to Dashboard
                </LdButton>
            </Container>
        </Box>
    );
};

export default Page404;
