import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Controller, FormProvider, useForm } from 'react-hook-form';
import { Box, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { readGeoJson } from 'services/googleMaps';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { LdButton } from 'utils/myButtons';
import { zoneAbbreviationPattern } from 'constants/customerTags';
import ZoneBoundaryMapField from './ZoneBoundaryMapField';

const defaultValues = {
    name: '',
    city: '',
    abbreviation: '',
    coverageArea: '',
    status: 'active',
    boundaryGeoJson: null
};
const initialForm = (zone) => zone ? { name: zone.name, city: zone.city, abbreviation: zone.abbreviation || '',
    coverageArea: zone.coverage_area || '', status: zone.status, boundaryGeoJson: readGeoJson(zone.boundary_geojson) ?? null } : defaultValues;

const ZoneForm = ({ onSubmit, loading, onCancel, open, initialValues }) => {
    const methods = useForm({ defaultValues: initialForm(initialValues) });
    const { handleSubmit, reset, control, formState: { dirtyFields } } = methods;
    const [mapOpen, setMapOpen] = useState(false);

    useEffect(() => {
        if (open) {
            reset(initialForm(initialValues));
            setMapOpen(false);
        }
    }, [open, reset, initialValues]);

    return (
        <FormProvider {...methods}>
            <Stack component="form" noValidate spacing={1.25} onSubmit={handleSubmit(({ boundaryGeoJson, ...fields }) =>
                onSubmit(initialValues && !dirtyFields.boundaryGeoJson ? fields : { ...fields, boundaryGeoJson }))}>
                <TextField size="small" label="Zone Code" value={initialValues?.zone_code || 'Assigned on save'} InputProps={{ readOnly: true }} />
                <RHFTextField name="abbreviation" label="Tag Abbreviation" control={control} required disabled={loading}
                    InputProps={{ readOnly: Boolean(initialValues?.abbreviation) }}
                    inputProps={{ maxLength: 8, autoCapitalize: 'characters' }} transformValue={(value) => value.toUpperCase()}
                    helperText={initialValues?.abbreviation ? 'This abbreviation is locked.' : 'Examples: PP or TM4. This prefixes new tags and cannot change after saving.'}
                    rules={{ validate: (value) => zoneAbbreviationPattern.test(value) || 'Use 1–8 letters or digits, starting with a letter.' }} />
                <RHFTextField name="name" label="Zone Name" control={control} disabled={loading} rules={{ required: 'Zone name is required', validate: (value) => Boolean(value.trim()) || 'Zone name is required', maxLength: { value: 150, message: 'Use at most 150 characters' } }} />
                <RHFTextField name="city" label="City" control={control} disabled={loading} rules={{ required: 'City is required', validate: (value) => Boolean(value.trim()) || 'City is required', maxLength: { value: 120, message: 'Use at most 120 characters' } }} />
                <RHFTextField name="coverageArea" label="Coverage Area (optional)" control={control} disabled={loading} rules={{ maxLength: { value: 255, message: 'Use at most 255 characters' } }} />
                <RHFTextField name="status" label="Status" control={control} select disabled={loading}>
                    <MenuItem value="active">Active</MenuItem>
                    <MenuItem value="inactive">Inactive</MenuItem>
                </RHFTextField>
                <Controller
                    name="boundaryGeoJson"
                    control={control}
                    rules={{
                        validate: (value) => {
                            if (!value || (initialValues && !dirtyFields.boundaryGeoJson)) return true;
                            return (value.coordinates?.length > 0 && value.coordinates.every((ring) =>
                                ring.length >= 4 && new Set(ring.slice(0, -1).map((point) => JSON.stringify(point))).size >= 3))
                                || 'Add at least three distinct points or clear the boundary to save without a map.';
                        }
                    }}
                    render={({ field, fieldState }) => (
                        <>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                                <LdButton variant="outlined" aria-expanded={mapOpen} aria-controls="zone-boundary-editor" disabled={loading}
                                    onClick={() => setMapOpen((previous) => !previous)}>{mapOpen ? 'Hide Boundary Editor' : field.value ? 'Edit Boundary' : 'Add Boundary'}</LdButton>
                                <Typography variant="caption" color="text.secondary">Zone boundaries are optional.</Typography>
                            </Stack>
                            <Box id="zone-boundary-editor">{mapOpen && <ZoneBoundaryMapField value={field.value} onChange={field.onChange} disabled={loading} />}</Box>
                            {fieldState.error && (
                                <Typography variant="caption" color="error.main" sx={{ mt: -0.5 }}>
                                    {fieldState.error.message}
                                </Typography>
                            )}
                        </>
                    )}
                />
                <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 0.5 }}>
                    <LdButton variant="outlined" color="secondary" onClick={onCancel} disabled={loading}>
                        Cancel
                    </LdButton>
                    <LdButton type="submit" loading={loading}>
                        Save Zone
                    </LdButton>
                </Stack>
            </Stack>
        </FormProvider>
    );
};

ZoneForm.propTypes = {
    onSubmit: PropTypes.func.isRequired,
    loading: PropTypes.bool,
    onCancel: PropTypes.func.isRequired,
    open: PropTypes.bool,
    initialValues: PropTypes.object
};

export default ZoneForm;
