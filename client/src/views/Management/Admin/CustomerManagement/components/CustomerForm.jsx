import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Controller, FormProvider, useForm } from 'react-hook-form';
import { AddLocationAlt, EditLocationAlt } from '@mui/icons-material';
import { Alert, Autocomplete, Box, createFilterOptions, Grid, InputAdornment, LinearProgress, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { LdButton } from 'utils/myButtons';
import { FormActions } from 'ui-component/PageLayout';
import { formatCurrency } from 'utils/formatters';
import { customerAddressText } from 'utils/customerAddress';
import { findCustomerTag } from 'services/api/customersService';
import { customerBinQuantity } from 'constants/standardBins';
import CustomerLocationMapField from './CustomerLocationMapField';
import HousePhotoField from './HousePhotoField';

const filterZones = createFilterOptions({ stringify: (zone) => `${zone.label} ${zone.abbreviation || ''} ${zone.value}` });

const today = () => new Date().toISOString().slice(0, 10);
export const standardPlanAmount = (plan, rateDate) =>
    plan?.nextEffectiveDate && rateDate >= plan.nextEffectiveDate ? plan.nextAmount : plan?.amount;

const amountOnFile = (customer) => {
    const cents = customer?.nextCustomRateCents ?? customer?.customRateCents;
    return cents == null ? String(customer?.currentPlanAmount ?? '') : (Number(cents) / 100).toFixed(2);
};
const validBinQuantity = (value) => /^\d{1,4}(?:\.\d{1,2})?$/.test(String(value)) && Number(value) >= 1 && Number(value) <= 9999;
const initialForm = (customer) => ({
    existingTagId: '',
    fullName: (customer?.fullName || '').toUpperCase(),
    email: customer?.email || '',
    phone: customer?.phone || '',
    address: customerAddressText(customer),
    zoneId: customer?.zoneId || '',
    standardBinCount: customer ? String(customerBinQuantity(customer) ?? '') : '1',
    planAmount: amountOnFile(customer),
    categoryId: customer?.categoryId ? String(customer.categoryId) : '',
    joinedDate: customer?.joinedDate || today(),
    housePhoto: { file: null, remove: false },
    binPhoto: { file: null, remove: false },
    binCount: customer?.binCount == null ? '' : String(customer.binCount),
    binRateNote: customer?.binRateNote || '',
    location: {
        latitude: customer?.latitude ?? '',
        longitude: customer?.longitude ?? '',
        locationAddress: customer?.locationAddress || ''
    },
    status: customer?.status || 'active'
});
const hasCoordinate = (value) => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value));
const tagPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const tagError = 'Use up to 40 letters, numbers, hyphens or underscores. Start with a letter or number.';
const requiredText = (label, max) => ({
    required: `${label} is required`,
    validate: (value) => Boolean(value.trim()) || `${label} is required`,
    maxLength: { value: max, message: `Use at most ${max} characters` }
});

export const photoNeedsUpload = (photo, unavailableId) => Boolean(photo?.file && (!photo.uploadId || photo.uploadId === unavailableId));
const CustomerForm = ({ open, onSubmit, onCancel, loading, unavailablePhoto, zoneOptions = [], standardPlan, categoryOptions = [], initialValues = null, mode = 'create', error, onDeviceLocation, tagConflict, onOpenExisting }) => {
    const [locationOpen, setLocationOpen] = useState(false);
    const [gpsPending, setGpsPending] = useState(false);
    const [housePhotoPending, setHousePhotoPending] = useState(false);
    const [binPhotoPending, setBinPhotoPending] = useState(false);
    const [tagLookup, setTagLookup] = useState(null);
    const photoPending = housePhotoPending || binPhotoPending;
    const methods = useForm({ defaultValues: initialForm(initialValues) });
    const { handleSubmit, reset, control, formState: { errors, dirtyFields }, watch, setValue } = methods;
    const selectedLocation = watch('location');
    const quantity = watch('standardBinCount');
    const joinedDate = watch('joinedDate');
    const typedTag = (watch('existingTagId') || '').trim();
    const selectedZoneId = watch('zoneId');
    const selectedZone = zoneOptions.find((option) => option.value === selectedZoneId);
    const missingTagAbbreviation = mode === 'create' && !typedTag && selectedZone && !selectedZone.abbreviation;
    const tag = mode === 'create' && tagPattern.test(typedTag) ? typedTag.toUpperCase() : '';
    const existingCustomer = tag && (tagConflict?.tag === tag ? tagConflict.customer : tagLookup?.tag === tag ? tagLookup.customer : null);
    const unavailableHouseId = unavailablePhoto?.type === 'house' ? unavailablePhoto.uploadId : undefined;
    const unavailableBinId = unavailablePhoto?.type === 'bin' ? unavailablePhoto.uploadId : undefined;
    const photosNotReady = photoNeedsUpload(watch('housePhoto'), unavailableHouseId) || photoNeedsUpload(watch('binPhoto'), unavailableBinId);
    const rateDate = mode === 'create' && joinedDate > today() ? joinedDate : today();
    const perBin = standardPlanAmount(standardPlan, rateDate);
    const estimate = perBin != null && validBinQuantity(quantity)
        ? Number((BigInt(Math.round(Number(perBin) * 100)) * BigInt(Math.round(Number(quantity) * 100)) + 50n) / 100n) / 100
        : null;
    const standardEstimate = estimate == null ? 'Standard estimate unavailable until the bin quantity and rate are known.'
        : `Standard estimate: ${quantity} × ${formatCurrency(perBin)} = ${formatCurrency(estimate)}/month · 1 pickup per week.`;

    useEffect(() => {
        if (open) {
            reset(initialForm(initialValues));
            setLocationOpen(false);
            setGpsPending(false);
            setHousePhotoPending(false);
            setBinPhotoPending(false);
        }
    }, [open, initialValues, reset]);

    useEffect(() => {
        if (!open || !tag) return undefined;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const response = await findCustomerTag(tag, controller.signal);
                if (!controller.signal.aborted) setTagLookup({ tag, customer: response.code === 1 ? response.data : null });
            } catch {
                // The save endpoint is authoritative if the lookup is unavailable.
                if (!controller.signal.aborted) setTagLookup({ tag, customer: null });
            }
        }, 300);
        return () => { clearTimeout(timer); controller.abort(); };
    }, [open, tag]);

    useEffect(() => {
        if (mode === 'create' && !dirtyFields.planAmount) setValue('planAmount', estimate == null ? '' : estimate.toFixed(2));
    }, [mode, estimate, dirtyFields.planAmount, setValue]);

    const canEditRate = mode === 'create' || (initialValues?.billingCycle === 'monthly' &&
        ['Admin', 'Super Admin', 'Manager', 'Accountant'].includes(localStorage.getItem('admin_role')) &&
        (!initialValues.pendingPlanId || initialValues.pendingPlanId === initialValues.planId));
    const submit = ({ planAmount, existingTagId = '', binRateNote, address, ...values }) => {
        if (existingCustomer || missingTagAbbreviation || gpsPending || photoPending || photoNeedsUpload(values.housePhoto, unavailableHouseId) || photoNeedsUpload(values.binPhoto, unavailableBinId)) return;
        if (mode === 'create' && existingTagId.trim()) values.existingTagId = existingTagId.trim();
        if (mode === 'create' || dirtyFields.address) {
            values.address = address.trim();
            values.locationDescription = '';
        }
        if (dirtyFields.binRateNote) values.binRateNote = binRateNote.trim();
        const priorAmount = amountOnFile(initialValues);
        if (canEditRate && (mode === 'create' || (dirtyFields.planAmount && (priorAmount === '' || Number(planAmount) !== Number(priorAmount))))) {
            values.customPlanAmount = planAmount;
        }
        return onSubmit(values);
    };

    const hasLocation = hasCoordinate(selectedLocation?.latitude) && hasCoordinate(selectedLocation?.longitude);
    // Retain an existing inactive/legacy option without allowing it for new assignments.
    const optionsWithCurrent = (options, value, label) => value && !options.some((option) => String(option.value) === String(value))
        ? [{ value: String(value), label: `${label || value} (current)`, disabled: true }, ...options] : options;
    const zones = optionsWithCurrent(zoneOptions, initialValues?.zoneId, initialValues?.zoneName);
    const validZone = (value) => zoneOptions.some((option) => option.value === value) ||
        Boolean(value && value === initialValues?.zoneId && initialValues?.zoneName);
    const hasUsableZone = zoneOptions.length > 0 || validZone(initialValues?.zoneId);
    const needsStandardRate = mode === 'create' && perBin == null;
    const categories = optionsWithCurrent(categoryOptions, initialValues?.categoryId, initialValues?.categoryName);

    return (
        <FormProvider {...methods}>
            <Stack component="form" noValidate spacing={2} onSubmit={handleSubmit(submit)} sx={{ p: { xs: 1, sm: 2 } }}>
                {error && <Alert severity="error">{error}</Alert>}
                {existingCustomer && <Alert severity="warning" action={onOpenExisting && <LdButton variant="outlined" disabled={loading}
                    onClick={() => onOpenExisting(existingCustomer)}>Open Existing Customer</LdButton>}>
                    This tag belongs to {existingCustomer.fullName || 'an existing customer'} ({existingCustomer.id}).
                    {onOpenExisting && ' Opening it leaves this registration form.'}
                </Alert>}
                {!hasUsableZone && <Alert severity="warning">Set up an active zone under Manager → Zones &amp; Routes before saving this customer.</Alert>}
                {needsStandardRate && <Alert severity="warning">Set the Standard Plan rate under Manager → Settings → Plan Settings before registering a customer.</Alert>}
                <Box component="fieldset" disabled={loading} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
                    <Grid container spacing={1.5}>
                        <Grid item xs={12} md={6}>
                            {mode === 'edit'
                                ? <TextField fullWidth size="small" margin="normal" label="Customer ID" value={initialValues?.id || ''} InputProps={{ readOnly: true }} />
                                : <RHFTextField name="existingTagId" label="Existing Tag ID (optional)" control={control} autoCapitalize="characters" autoComplete="off"
                                    inputProps={{ spellCheck: false }}
                                     helperText="Enter a tag already issued to this client, or leave blank to generate one from the zone."
                                    rules={{ validate: (value) => !value.trim() || tagPattern.test(value.trim()) || tagError }} />}
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="fullName" label="Full Name" control={control} required rules={requiredText('Full name', 150)} autoComplete="name" autoCapitalize="characters" transformValue={(value) => value.toUpperCase()} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="email" label="Email (optional)" type="email" control={control} autoComplete="email" rules={{ maxLength: { value: 150, message: 'Use at most 150 characters' }, validate: (value) => !value.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) || 'Enter a valid email address' }} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="phone" label="Phone" type="tel" control={control} required autoComplete="tel" inputProps={{ inputMode: 'numeric', maxLength: 10, pattern: '[0-9]{10}' }} transformValue={(value) => value.replace(/\D/g, '').slice(0, 10)} rules={{ required: 'Phone is required', pattern: { value: /^\d{10}$/, message: 'Phone number must be exactly 10 digits' } }} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="categoryId" label="Client Category" control={control} required select rules={{ required: 'Select a client category' }}>
                                {categories.map((option) => <MenuItem key={option.value} value={option.value} disabled={option.disabled}>{option.label}</MenuItem>)}
                            </RHFTextField>
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="joinedDate" label="Joined Date" type="date" control={control} required InputLabelProps={{ shrink: true }} InputProps={{ readOnly: initialValues?.billingStatus === 'active' || Boolean(initialValues?.hasAccountEntries) }} rules={{ required: 'Joined date is required', validate: (value) => {
                                const date = new Date(`${value}T00:00:00Z`);
                                return (/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) || 'Enter a valid joined date';
                            } }} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <Controller name="zoneId" control={control}
                                rules={{ required: 'Select a zone', validate: (value) => validZone(value) || 'Select an active zone' }}
                                render={({ field, fieldState }) => <Autocomplete
                                    options={zones}
                                    value={zones.find((option) => option.value === field.value) ?? null}
                                    onChange={(_, option) => field.onChange(option?.value ?? '')}
                                    onBlur={field.onBlur}
                                    getOptionKey={(option) => option.value}
                                    getOptionDisabled={(option) => Boolean(option.disabled)}
                                    filterOptions={filterZones}
                                    openOnFocus
                                    disabled={loading}
                                    noOptionsText="No matching zones"
                                    renderInput={(params) => <TextField {...params} name={field.name} inputRef={field.ref}
                                        label="Zone" placeholder="Search zones" required fullWidth margin="normal" size="small"
                                        error={Boolean(fieldState.error)} helperText={fieldState.error?.message ||
                                            (missingTagAbbreviation ? 'Ask a manager to set this zone’s tag abbreviation before generating a new tag.' : undefined)} />}
                                />} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="standardBinCount" label="Standard Plan" control={control} required type="number"
                                InputProps={{ endAdornment: <InputAdornment position="end">BINS</InputAdornment> }}
                                 inputProps={{ min: 1, max: 9999, step: '0.01', inputMode: 'decimal', 'aria-label': 'Number of bins on the Standard Plan' }}
                                 rules={{ required: 'Enter the number of bins', validate: (value) => validBinQuantity(value) || 'Enter 1 to 9,999 bins with up to two decimal places' }} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            {canEditRate ? <RHFTextField name="planAmount" label="Amount to Bill per Month (GHS)" control={control}
                                required={mode === 'create'} inputProps={{ inputMode: 'decimal' }}
                                helperText={<>{standardEstimate}<br />Enter a different amount if agreed with the customer. Changing bins alone does not reprice an existing account.</>}
                                rules={{ validate: (value) => (!dirtyFields.planAmount && mode === 'edit' && value === '') ||
                                    (/^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 99999999.99) || 'Enter a non-negative GHS amount with up to two decimal places' }} />
                                : <TextField fullWidth size="small" margin="normal" label={initialValues?.billingCycle === 'monthly' ? 'Amount to Bill per Month (GHS)' : 'Amount on File (GHS)'}
                                    value={amountOnFile(initialValues)} placeholder="Not recorded" InputProps={{ readOnly: true }} InputLabelProps={{ shrink: true }}
                                    helperText={<>{standardEstimate}<br />{initialValues?.pendingPlanId && initialValues.pendingPlanId !== initialValues.planId
                                        ? 'There is already a scheduled plan switch.' : 'Existing rates can only be changed by billing staff on monthly accounts.'}</>} />}
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="status" label="Status" control={control} select>
                                <MenuItem value="active">Active</MenuItem><MenuItem value="inactive">Inactive</MenuItem>
                            </RHFTextField>
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="address" label="Address / Location Description (optional)" control={control} autoComplete="street-address" multiline maxRows={3}
                                inputProps={{ maxLength: 500 }} rules={{ validate: (value) => !dirtyFields.address || value.trim().length <= 500 || 'Use up to 500 characters' }} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="binCount" label="Bins Observed (optional)" control={control}
                                inputProps={{ inputMode: 'numeric', maxLength: 4 }}
                                 helperText="Enter 0 if none are on site. This is separate from subscribed bins."
                                rules={{ validate: (value) => value === '' || /^\d{1,4}$/.test(value) || 'Enter a whole number from 0 to 9,999' }} />
                        </Grid>
                        <Grid item xs={12}>
                            <RHFTextField name="binRateNote" label="Bin or Rate Notes / Other Observed Notes (optional)" control={control} multiline minRows={2}
                                helperText="Note anything about the bins, the agreed rate, or other observations from the visit."
                                inputProps={{ maxLength: 500 }} rules={{ maxLength: { value: 500, message: 'Use up to 500 characters' } }} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <Controller name="housePhoto" control={control} render={({ field }) => <HousePhotoField stageUpload value={field.value} onChange={field.onChange} customer={initialValues}
                                disabled={loading} onBusyChange={setHousePhotoPending} unavailableUploadId={unavailableHouseId} />} />
                        </Grid>
                        <Grid item xs={12} md={6}>
                            <Controller name="binPhoto" control={control} render={({ field }) => <HousePhotoField type="bin" stageUpload value={field.value} onChange={field.onChange} customer={initialValues}
                                disabled={loading} onBusyChange={setBinPhotoPending} unavailableUploadId={unavailableBinId} />} />
                        </Grid>
                        <Grid item xs={12}>
                            <Stack spacing={1}>
                                <LdButton variant="outlined" startIcon={hasLocation ? <EditLocationAlt /> : <AddLocationAlt />} onClick={() => setLocationOpen((prev) => !prev)} sx={{ alignSelf: 'flex-start' }} aria-expanded={locationOpen} aria-controls="customer-location-picker">
                                    {hasLocation ? 'Change Location' : 'Add Location'}
                                </LdButton>
                                <Typography variant="caption" color={hasLocation ? 'success.main' : 'text.secondary'}>
                                    {hasLocation ? selectedLocation.locationAddress || 'Location selected' : 'Location not selected'}
                                </Typography>
                                {errors.location?.message && <Typography role="alert" variant="caption" color="error.main">{errors.location.message}</Typography>}
                            </Stack>
                        </Grid>
                        <Controller name="location" control={control} rules={{ validate: (value) => {
                            if (!hasCoordinate(value?.latitude) || !hasCoordinate(value?.longitude)) return 'Customer location is required';
                            return (Math.abs(Number(value.latitude)) <= 90 && Math.abs(Number(value.longitude)) <= 180) || 'Customer coordinates are invalid';
                        } }} render={({ field }) => locationOpen ? (
                            <Grid item xs={12}>
                                <Paper id="customer-location-picker" variant="outlined" sx={{ p: 1.5 }}><CustomerLocationMapField value={field.value} onChange={field.onChange} onLocatingChange={setGpsPending} onDeviceLocation={onDeviceLocation} /></Paper>
                            </Grid>
                        ) : null} />
                    </Grid>
                </Box>
                {loading && <Stack spacing={0.5}>
                    <Typography variant="caption" role="status">Saving customer…</Typography>
                    <LinearProgress aria-label="Saving customer" />
                </Stack>}
                {!loading && (photoPending || photosNotReady) && <Typography variant="caption" role="status">Finish uploading or remove the selected photos before saving.</Typography>}
                <FormActions onCancel={onCancel} loading={loading} disabled={Boolean(existingCustomer || missingTagAbbreviation) || gpsPending || photoPending || photosNotReady || !hasUsableZone || needsStandardRate} submitLabel={mode === 'edit' ? 'Update Customer' : 'Save Customer'} />
            </Stack>
        </FormProvider>
    );
};

CustomerForm.propTypes = {
    open: PropTypes.bool,
    onSubmit: PropTypes.func.isRequired,
    onCancel: PropTypes.func.isRequired,
    loading: PropTypes.bool,
    unavailablePhoto: PropTypes.shape({ type: PropTypes.oneOf(['house', 'bin']), uploadId: PropTypes.string }),
    tagConflict: PropTypes.shape({ tag: PropTypes.string, customer: PropTypes.object }),
    onOpenExisting: PropTypes.func,
    mode: PropTypes.oneOf(['create', 'edit']),
    initialValues: PropTypes.object,
    zoneOptions: PropTypes.array,
    standardPlan: PropTypes.object,
    categoryOptions: PropTypes.array,
    error: PropTypes.string,
    onDeviceLocation: PropTypes.func
};

export default CustomerForm;
