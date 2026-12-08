import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Alert, Box, Skeleton, Stack, Typography } from '@mui/material';
import { getCustomerPhoto } from 'services/api/customersService';
import { FullscreenDialog } from 'utils/dialogs';
import { LdButton } from 'utils/myButtons';

export function CustomerPhotoViewer({ src, alt, title, height, onError }) {
    const [open, setOpen] = useState(false);
    return <>
        <LdButton variant="text" fullWidth aria-label={`View ${alt} full screen`} aria-haspopup="dialog" onClick={() => setOpen(true)}
            sx={{ display: 'block', p: 0, cursor: 'zoom-in', border: '1px solid', borderColor: 'divider', borderRadius: 2, overflow: 'hidden',
                '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
            <Box component="img" src={src} alt={alt} onError={onError}
                sx={{ display: 'block', width: '100%', height, objectFit: 'contain', bgcolor: 'grey.50' }} />
        </LdButton>
        <FullscreenDialog open={open} onClose={() => setOpen(false)} title={title}>
            <Box component="img" src={src} alt={alt} onError={onError}
                sx={{ display: 'block', width: '100%', height: 'calc(100dvh - 100px)', objectFit: 'contain' }} />
        </FullscreenDialog>
    </>;
}
CustomerPhotoViewer.propTypes = { src: PropTypes.string.isRequired, alt: PropTypes.string.isRequired, title: PropTypes.string.isRequired,
    height: PropTypes.number.isRequired, onError: PropTypes.func.isRequired };

const HousePhotoPreview = ({ customerId, hasPhoto, name = 'Customer', height = 280, version, type = 'house' }) => {
    const label = type === 'bin' ? 'bin' : 'house / frontage';
    const [photo, setPhoto] = useState('');
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let disposed = false;
        let url;
        const controller = new AbortController();
        setPhoto('');
        setError('');
        if (customerId && hasPhoto) {
            getCustomerPhoto(customerId, controller.signal, type).then((blob) => {
                if (disposed) return;
                url = URL.createObjectURL(blob);
                setPhoto(url);
            }).catch(() => { if (!disposed) setError(`Unable to load the ${label} photo.`); });
        }
        return () => { disposed = true; controller.abort(); if (url) URL.revokeObjectURL(url); };
    }, [customerId, hasPhoto, version, attempt, type, label]);

    if (!hasPhoto) return <Typography variant="body2" color="text.secondary">No {label} photo attached.</Typography>;
    if (error) return <Stack spacing={1} alignItems="flex-start"><Alert severity="warning">{error}</Alert><LdButton variant="outlined" onClick={() => setAttempt((prev) => prev + 1)}>Retry Photo</LdButton></Stack>;
    if (!photo) return <Skeleton variant="rounded" height={height} aria-label={`Loading ${label} photo`} />;
    const title = type === 'bin' ? 'Bin Photo' : 'House / Frontage Photo';
    return <CustomerPhotoViewer key={photo} src={photo} alt={`${label} photo for ${name}`} title={title} height={height}
        onError={() => setError(`This ${label} photo could not be displayed. Please replace it with another image.`)} />;
};

HousePhotoPreview.propTypes = { customerId: PropTypes.string, hasPhoto: PropTypes.oneOfType([PropTypes.bool, PropTypes.number]), name: PropTypes.string, height: PropTypes.oneOfType([PropTypes.string, PropTypes.number]), version: PropTypes.oneOfType([PropTypes.string, PropTypes.number]), type: PropTypes.oneOf(['house', 'bin']) };
export default HousePhotoPreview;
