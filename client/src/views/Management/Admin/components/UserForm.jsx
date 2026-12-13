import { useEffect, useMemo } from 'react';
import PropTypes from 'prop-types';
import { Controller, FormProvider, useForm } from 'react-hook-form';
import { Box, Checkbox, FormControlLabel, Grid, MenuItem, Stack, Typography } from '@mui/material';
import { allowedStaffCardIds, defaultMenuAccessForRole, eligibleStaffCardIds, setMenuGroupAccess, staffMenuGroups } from 'constants/menuAccess';
import { RHFTextField } from 'utils/controls/ReactHookForms';
import { LdButton } from 'utils/myButtons';
import { passwordRules } from 'utils/passwordPolicy';
const roleByTitle = { admin: 'Admin', driver: 'Driver', accountant: 'Accountant', support: 'Support', other: 'Staff' };
const roleLabel = (role) => ['Driver', 'Supervisor'].includes(role) ? 'Supervisor / Driver' : role;

const UserForm = ({ initialValues, mode, onSubmit, loading, onCancel, open }) => {
    const defaultValues = useMemo(
        () => ({
            fullname: initialValues?.fullname || '',
            username: initialValues?.username || '',
            staffPhone: initialValues?.staffPhone || '',
            password: '',
            workTitle: initialValues?.workTitle === 'supervisor' ? 'driver' : initialValues?.workTitle || 'driver',
            menuAccess: initialValues ? initialValues.menuAccess ?? null : defaultMenuAccessForRole('Driver'),
            status: initialValues?.status ?? 1
        }),
        [initialValues]
    );

    const methods = useForm({ defaultValues });
    const { handleSubmit, reset, control, watch, setValue } = methods;
    const selectedTitle = watch('workTitle');
    const resolveRole = (title) => title === defaultValues.workTitle && initialValues?.role ? initialValues.role : roleByTitle[title];
    const role = resolveRole(selectedTitle);
    const eligibleIds = eligibleStaffCardIds(role);
    const ids = [...eligibleIds];
    const legacyIds = allowedStaffCardIds(role);
    const isAdmin = role === 'Admin' || role === 'Super Admin';
    const isSelf = Boolean(initialValues?.id && String(initialValues.id) === localStorage.getItem('userMID'));
    const submit = ({ menuAccess, ...values }) => onSubmit(menuAccess == null || role === 'Super Admin' ? values
        : { ...values, menuAccess: ids.filter((id) => menuAccess.includes(id) || (isAdmin && id === 'admin-users')) });

    useEffect(() => {
        if (open) {
            reset(defaultValues);
        }
    }, [open, reset, defaultValues]);

    return (
        <FormProvider {...methods}>
            <Stack component="form" spacing={1.25} onSubmit={handleSubmit(submit)}>
                <Grid container spacing={1.25}>
                    <Grid item xs={12} md={6}>
                        <RHFTextField name="fullname" label="Full Name" control={control} rules={{ required: 'Full name is required' }} />
                    </Grid>
                    <Grid item xs={12} md={6}>
                        <RHFTextField name="username" label="Username" control={control} rules={{ required: 'Username is required' }} />
                    </Grid>
                    <Grid item xs={12} md={6}>
                        <RHFTextField name="staffPhone" label="Phone Number (optional)" type="tel" control={control} disabled={loading}
                            autoComplete="tel-national" inputProps={{ inputMode: 'numeric', maxLength: 10 }}
                            transformValue={(value) => value.replace(/\D/g, '').slice(0, 10)}
                            rules={{ validate: (value) => !value || /^\d{10}$/.test(value) || 'Enter exactly 10 digits' }} />
                    </Grid>
                    {mode === 'create' && (
                        <Grid item xs={12} md={6}>
                            <RHFTextField name="password" label="Temporary Password" type="password" autoComplete="new-password" control={control}
                                helperText="Use at least 6 characters. The user must change this on their first sign-in."
                                rules={passwordRules} />
                        </Grid>
                    )}
                    <Grid item xs={12} md={6}>
                        <RHFTextField name="workTitle" label="User Role" control={control} select disabled={loading || isSelf} rules={{ required: 'Select a user role' }}
                            transformValue={(title) => {
                                const nextRole = resolveRole(title);
                                if (nextRole !== role) setValue('menuAccess', defaultMenuAccessForRole(nextRole), { shouldDirty: true });
                                return title;
                            }}>
                            {Object.entries(roleByTitle).map(([title, mappedRole]) => <MenuItem key={title} value={title}>
                                {roleLabel(title === defaultValues.workTitle && initialValues?.role ? initialValues.role : mappedRole)}
                            </MenuItem>)}
                        </RHFTextField>
                    </Grid>
                    <Grid item xs={12} md={6}>
                        <RHFTextField name="status" label="User Status" control={control} select disabled={loading || isSelf}>
                            <MenuItem value={1}>Active</MenuItem>
                            <MenuItem value={0}>Inactive</MenuItem>
                        </RHFTextField>
                    </Grid>
                </Grid>
                <Box>
                    <Typography variant="h4" component="h2">Menu Access</Typography>
                    <Typography variant="body2" color="text.secondary">Only selected cards appear. A main menu is hidden if it has no selected cards. These choices do not change what the user’s role can do.</Typography>
                    {role === 'Super Admin' ? <Typography variant="body2">Super Admin accounts retain all staff menus for recovery.</Typography>
                        : <Controller name="menuAccess" control={control} render={({ field }) => {
                            const required = isAdmin ? ['admin-users'] : [];
                            const selected = ids.filter((id) => (field.value == null ? legacyIds.has(id) : field.value.includes(id)) || required.includes(id));
                            return <Stack spacing={1.5}>
                                <Typography variant="caption" color="text.secondary">Selecting a different role checks that role’s default cards. You can add or remove cards before saving.</Typography>
                                <LdButton variant="outlined" sx={{ alignSelf: 'flex-start' }} disabled={loading}
                                    onClick={() => field.onChange(defaultMenuAccessForRole(role))}>Use Role Defaults</LdButton>
                                <Grid container spacing={1.5}>{staffMenuGroups.map(({ key, title, cards }) => {
                                    const groupIds = cards.map(({ id }) => id).filter((id) => eligibleIds.has(id));
                                    const checkedCount = groupIds.filter((id) => selected.includes(id)).length;
                                    return <Grid key={key} item xs={12} sm={6} md={4}>
                                    <Box component="fieldset" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, px: 1.5, pb: 1, m: 0, minWidth: 0, height: '100%' }}>
                                        <Typography component="legend" variant="subtitle1" sx={{ px: 0.5 }}>{title}</Typography>
                                        <Stack>
                                            <FormControlLabel label="Select all" control={<Checkbox size="small"
                                                inputProps={{ 'aria-label': `Select all ${title} menus` }}
                                                checked={groupIds.length > 0 && checkedCount === groupIds.length}
                                                indeterminate={checkedCount > 0 && checkedCount < groupIds.length}
                                                disabled={loading || !groupIds.length}
                                                onChange={(_, checked) => field.onChange(setMenuGroupAccess(selected, groupIds, checked, required))} />} />
                                            {cards.map(({ id, label }) => {
                                                const locked = required.includes(id);
                                                const unavailable = !eligibleIds.has(id);
                                                const note = locked ? 'retained for administrators' : unavailable ? 'not available for this role' : '';
                                                return <FormControlLabel key={id} label={note ? `${label} (${note})` : label}
                                                    control={<Checkbox size="small" checked={selected.includes(id)} disabled={loading || locked || unavailable}
                                                        onChange={(_, checked) => field.onChange(checked ? [...new Set([...selected, id])] : selected.filter((value) => value !== id))} />} />;
                                            })}
                                        </Stack>
                                    </Box>
                                    </Grid>;
                                })}</Grid>
                            </Stack>;
                        }} />}
                </Box>
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                    <LdButton variant="outlined" color="secondary" onClick={onCancel} disabled={loading}>
                        Cancel
                    </LdButton>
                    <LdButton type="submit" loading={loading}>
                        {mode === 'edit' ? 'Update User' : 'Save User'}
                    </LdButton>
                </Stack>
            </Stack>
        </FormProvider>
    );
};

UserForm.propTypes = {
    initialValues: PropTypes.object,
    mode: PropTypes.oneOf(['create', 'edit']).isRequired,
    onSubmit: PropTypes.func.isRequired,
    loading: PropTypes.bool,
    onCancel: PropTypes.func.isRequired,
    open: PropTypes.bool
};

export default UserForm;
