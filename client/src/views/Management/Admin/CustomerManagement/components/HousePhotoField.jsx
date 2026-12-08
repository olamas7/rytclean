import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import imageCompression from 'browser-image-compression';
import { Alert, Box, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import { AddAPhoto, DeleteOutline, UploadFile } from '@mui/icons-material';
import { LdButton } from 'utils/myButtons';
import { discardCustomerPhoto, uploadCustomerPhoto } from 'services/api/customersService';
import HousePhotoPreview from './HousePhotoPreview';

const discard = (uploadId) => { if (uploadId) discardCustomerPhoto(uploadId).catch(() => { /* Expiration also cleans up unused uploads. */ }); };
const HousePhotoField = ({ value, onChange, customer, disabled = false, onBusyChange, savedPhoto, type = 'house', stageUpload = false, unavailableUploadId }) => {
    const isBin = type === 'bin';
    const label = isBin ? 'Bin' : 'House / Frontage';
    const actionLabel = isBin ? 'Bin Photo' : 'House Photo';
    const hasSaved = Boolean(isBin ? customer?.hasBinPhoto : customer?.hasHousePhoto);
    const gallery = useRef(null);
    const camera = useRef(null);
    const [preview, setPreview] = useState('');
    const [error, setError] = useState('');
    const [processing, setProcessing] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [progress, setProgress] = useState(null);
    const request = useRef(0);
    const activeUpload = useRef(null);
    const current = useRef({ onChange, onBusyChange, value });
    current.current = { onChange, onBusyChange, value };
    useEffect(() => () => {
        request.current += 1;
        activeUpload.current?.abort();
        current.current.onBusyChange?.(false);
    }, []);
    useEffect(() => { onBusyChange?.(processing || uploading); }, [processing, uploading, onBusyChange]);
    useEffect(() => {
        if (!value?.file) { setPreview(''); return; }
        const url = URL.createObjectURL(value.file);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [value?.file]);

    const upload = async (file, version) => {
        const controller = new AbortController();
        activeUpload.current = controller;
        setUploading(true);
        setProgress(null);
        try {
            const uploadId = await uploadCustomerPhoto({ type, customerId: customer?.id, file, signal: controller.signal,
                onUploadProgress: ({ loaded, total }) => {
                    if (version === request.current && total) setProgress(Math.min(100, Math.floor(100 * loaded / total)));
                } });
            if (version !== request.current) { discard(uploadId); return; }
            current.current.onChange({ file, remove: false, uploadId });
        } catch (err) {
            if (version === request.current) setError(err.response?.data?.message || 'Photo upload failed. Check your connection and retry.');
        } finally {
            if (version === request.current) {
                activeUpload.current = null;
                setUploading(false);
            }
        }
    };
    const clearSelection = (remove) => {
        request.current += 1;
        activeUpload.current?.abort();
        activeUpload.current = null;
        discard(value?.uploadId);
        setError('');
        setProgress(null);
        setUploading(false);
        onChange({ file: null, remove });
    };
    const retryUpload = () => {
        if (!value?.file || uploading) return;
        const version = ++request.current;
        discard(value.uploadId);
        setError('');
        onChange({ file: value.file, remove: false });
        upload(value.file, version);
    };
    const selectPhoto = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        const version = ++request.current;
        setError('');
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setError('Choose a JPG, PNG or WebP photo. If your phone uses HEIC, select its JPEG/Most Compatible camera setting.'); return; }
        if (file.size > 15 * 1024 * 1024) { setError('Choose a photo smaller than 15 MB.'); return; }
        setProcessing(true);
        try {
            // Resize for field uploads and re-encode without retaining EXIF/GPS metadata.
            const compressed = await imageCompression(file, { maxSizeMB: 1, maxWidthOrHeight: 1800, useWebWorker: true, fileType: 'image/jpeg', preserveExif: false });
            if (version !== request.current) return;
            if (compressed.size > 5 * 1024 * 1024) throw new Error('Photo too large.');
            const photo = new File([compressed], isBin ? 'bin.jpg' : 'house-frontage.jpg', { type: 'image/jpeg' });
            if (stageUpload) discard(current.current.value?.uploadId);
            current.current.onChange({ file: photo, remove: false });
            if (stageUpload) upload(photo, version);
        } catch {
            if (version === request.current) setError('Unable to process this photo. Please choose a different image.');
        } finally {
            if (version === request.current) setProcessing(false);
        }
    };
    const hasPhoto = Boolean(value?.file || (hasSaved && !value?.remove));
    const uploadUnavailable = Boolean(value?.uploadId && value.uploadId === unavailableUploadId);
    const canRetry = stageUpload && value?.file && !uploading && (!value.uploadId || uploadUnavailable);
    const busy = processing || uploading;

    return <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
        <Stack spacing={1.5}>
            <Typography variant="h4" component="h2">{label} Photo (optional)</Typography>
            <Typography variant="body2" color="text.secondary">{isBin ? 'Show the customer’s bin or bins clearly.' : 'Show the front of the property or its entrance, not just the bin.'}</Typography>
            <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" onChange={selectPhoto} disabled={disabled || busy} aria-label={`Choose ${actionLabel}`} style={{ display: 'none' }} />
            <input ref={camera} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={selectPhoto} disabled={disabled || busy} aria-label={`Take ${actionLabel}`} style={{ display: 'none' }} />
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                <LdButton variant="outlined" startIcon={<AddAPhoto />} loading={processing} disabled={disabled || uploading} onClick={() => camera.current?.click()}>Take {actionLabel}</LdButton>
                <LdButton variant="outlined" startIcon={<UploadFile />} disabled={disabled || busy} onClick={() => gallery.current?.click()}>{hasPhoto ? 'Replace' : 'Choose'} {actionLabel}</LdButton>
                {hasPhoto && !uploading && <LdButton variant="outlined" color="error" startIcon={<DeleteOutline />} disabled={disabled || processing} onClick={() => clearSelection(hasSaved)}>Remove {actionLabel}</LdButton>}
                {hasSaved && Boolean(value?.file || value?.remove) && <LdButton variant="text" disabled={disabled || processing} onClick={() => clearSelection(false)}>Keep Saved {actionLabel}</LdButton>}
                {uploading && !hasSaved && <LdButton variant="text" disabled={disabled} onClick={() => clearSelection(false)}>Cancel Upload</LdButton>}
                {canRetry && <LdButton variant="outlined" disabled={disabled || processing} onClick={retryUpload}>Retry Upload</LdButton>}
            </Stack>
            {(error || uploadUnavailable) && <Alert severity="warning">{error || 'This upload is no longer available. Retry the upload or remove the selected photo.'}</Alert>}
            {processing && <Typography role="status" variant="caption" color="text.secondary">Preparing photo for upload…</Typography>}
            {(preview || uploading) && <Box sx={{ position: 'relative', borderRadius: 2, overflow: 'hidden' }}>
                {preview && <Box component="img" src={preview} alt={`Selected ${label} photo preview`}
                    sx={{ display: 'block', width: '100%', maxHeight: 280, objectFit: 'contain', bgcolor: 'grey.50' }} />}
                {uploading && <Stack spacing={0.5} sx={preview ? { position: 'absolute', inset: 'auto 0 0', p: 1.25, bgcolor: 'background.paper' } : undefined}>
                    <Typography role="status" variant="caption" color="text.secondary">
                        {progress === 100 ? 'Finishing upload…' : `Uploading ${actionLabel.toLowerCase()}…${progress == null ? '' : ` ${progress}%`}`}
                    </Typography>
                    <LinearProgress variant={progress == null ? 'indeterminate' : 'determinate'} value={progress ?? 0} aria-label={`${actionLabel} upload progress`} />
                </Stack>}
            </Box>}
            {value?.uploadId && !uploadUnavailable && <Typography role="status" variant="caption" color="success.main">Uploaded. Ready to save.</Typography>}
            {!value?.file && !value?.remove && hasSaved && (savedPhoto || <HousePhotoPreview customerId={customer.id} hasPhoto={hasSaved} name={customer.fullName} version={customer.updated_at} type={type} />)}
            {value?.remove && <Typography variant="caption" color="text.secondary">Photo marked for removal.</Typography>}
        </Stack>
    </Paper>;
};

HousePhotoField.propTypes = { value: PropTypes.shape({ file: PropTypes.object, remove: PropTypes.bool, uploadId: PropTypes.string }), onChange: PropTypes.func.isRequired, customer: PropTypes.object, disabled: PropTypes.bool, onBusyChange: PropTypes.func, savedPhoto: PropTypes.node, type: PropTypes.oneOf(['house', 'bin']), stageUpload: PropTypes.bool, unavailableUploadId: PropTypes.string };
export default HousePhotoField;
