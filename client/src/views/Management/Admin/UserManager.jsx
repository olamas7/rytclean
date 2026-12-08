import { useEffect, useMemo, useRef, useState } from 'react';
import { Add, Edit } from '@mui/icons-material';
import { Alert, Box, Grid, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { createUser, getUsers, updateUser } from 'services/api/usersService';
import StatusBadge from 'ui-component/StatusBadge';
import RecordAttribution from 'ui-component/RecordAttribution';
import { PageHeader } from 'ui-component/PageLayout';
import useInlineNavigation from 'utils/useInlineNavigation';
import { useMainContext } from 'utils/context/MainContextMenu';
import { TableActionButton } from 'utils/controls/Tables';
import { LdButton } from 'utils/myButtons';
import UserForm from './components/UserForm';
const sections = { new: { label: 'New User' }, edit: { label: 'Edit User' } };

const UserManager = () => {
    const access = useMainContext();
    const canManageUsers = ['Admin', 'Super Admin'].includes(localStorage.getItem('admin_role'));
    const [users, setUsers] = useState([]);
    const [search, setSearch] = useState('');
    const [roleFilter, setRoleFilter] = useState('all');
    const [statusFilter, setStatusFilter] = useState('all');
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [loadError, setLoadError] = useState('');
    const lock = useRef(false);
    const inline = useInlineNavigation({ sections, rootLabel: 'User Manager', contextKeys: ['user'], blocked: loading });
    const dialogMode = inline.view === 'edit' ? 'edit' : 'create';
    const activeUser = users.find((user) => String(user.id) === inline.params.get('user')) || null;
    const [feedback, setFeedback] = useState(null);

    const loadUsers = async () => {
        setFetching(true); setLoadError('');
        try {
            const response = await getUsers();
            if (response.code !== 1) throw new Error(response.message || 'Unable to load users.');
            setUsers(response.data);
        } catch (error) { setLoadError(error.response?.data?.message || error.message); }
        finally { setFetching(false); }
    };

    useEffect(() => {
        loadUsers();
    }, []);

    const filteredUsers = useMemo(() => {
        const query = search.trim().toLowerCase();

        return users.filter((user) => {
            const roleMatch = roleFilter === 'all' ? true : roleFilter === 'Driver' ? ['Driver', 'Supervisor'].includes(user.role) : user.role === roleFilter;
            const statusMatch =
                statusFilter === 'all'
                    ? true
                    : statusFilter === 'active'
                      ? Number(user.status) === 1
                      : Number(user.status) === 0;
            const searchMatch = !query || user.fullname.toLowerCase().includes(query) || user.username.toLowerCase().includes(query)
                || user.staffPhone?.includes(query);

            return roleMatch && statusMatch && searchMatch;
        });
    }, [users, search, roleFilter, statusFilter]);

    const openCreateDialog = () => {
        setFeedback(null);
        inline.open('new');
    };

    const openEditDialog = (user) => {
        setFeedback(null);
        inline.open('edit', { user: user.id });
    };

    const handleSubmit = async (values) => {
        if (!canManageUsers || lock.current || (dialogMode === 'edit' && !activeUser)) return;
        lock.current = true;
        setLoading(true);
        setFeedback(null);

        try {
            const response =
                dialogMode === 'edit' && activeUser
                    ? await updateUser(activeUser.id, {
                          fullname: values.fullname,
                          username: values.username,
                          staffPhone: values.staffPhone,
                          workTitle: values.workTitle,
                          status: values.status,
                          menuAccess: values.menuAccess
                      })
                    : await createUser(values);

            if (response.code === 1) {
                setFeedback({ type: 'success', message: response.message });
                inline.close();
                if (String(activeUser?.id) === String(access?.userId)) await access?.refresh();
                await loadUsers();
                return;
            }

            setFeedback({ type: 'error', message: response.message });
        } catch (error) {
            setFeedback({ type: 'error', message: error.response?.data?.message || `Unable to ${dialogMode === 'edit' ? 'update' : 'create'} user right now.` });
        } finally {
            lock.current = false;
            setLoading(false);
        }
    };

    if (inline.view === 'new' || inline.view === 'edit') return <Box sx={{ p: { xs: 1, md: 2 } }}>
        <PageHeader title={dialogMode === 'edit' ? 'Edit User' : 'New User'} inlineNavigation={inline.navigation} />
        {feedback && <Alert severity={feedback.type} sx={{ mb: 2 }}>{feedback.message}</Alert>}
        {!canManageUsers ? <Alert severity="info">Only administrators can create or edit staff accounts.</Alert> : fetching ? <Typography role="status">Loading user data…</Typography> : loadError ? <Alert severity="error" action={<LdButton onClick={loadUsers} loading={fetching}>Retry</LdButton>}>{loadError}</Alert> : dialogMode === 'edit' && !activeUser ? <Alert severity="warning">User not found. Return to User Manager and choose a valid user.</Alert> : <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, maxWidth: 1100, mx: 'auto' }}><UserForm key={activeUser?.id || 'new'} open mode={dialogMode} initialValues={dialogMode === 'edit' ? activeUser : null} onSubmit={handleSubmit} loading={loading} onCancel={inline.back} /></Paper>}
    </Box>;

    return (
        <Box sx={{ p: { xs: 1, md: 2 } }}>
            <PageHeader title="User Manager" description={canManageUsers ? 'Manage staff accounts. Driver profiles are managed separately in Driver Assignment.' : 'View staff accounts. Only administrators can create or edit them.'} inlineNavigation={inline.navigation} />
            {loadError && <Alert severity="error" sx={{ mb: 2 }} action={<LdButton onClick={loadUsers} loading={fetching}>Retry</LdButton>}>{loadError}</Alert>}

            {feedback && (
                <Alert severity={feedback.type} sx={{ mb: 2.5 }}>
                    {feedback.message}
                </Alert>
            )}

            {canManageUsers && <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ mb: 2.5 }}>
                <LdButton startIcon={<Add />} onClick={openCreateDialog}>
                    Add User
                </LdButton>
            </Stack>}

            <Paper sx={{ p: 2.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                <Grid container spacing={1.5} sx={{ mb: 2 }}>
                    <Grid item xs={12} md={5}>
                        <TextField fullWidth label={canManageUsers ? 'Search name, username or phone' : 'Search name or username'} value={search} onChange={(event) => setSearch(event.target.value)} />
                    </Grid>
                    <Grid item xs={12} md={4}>
                        <TextField select fullWidth label="User Role" value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}>
                            <MenuItem value="all">All</MenuItem>
                            {['Admin', 'Super Admin', 'Manager', 'Driver', 'Accountant', 'Support', 'Staff'].map((role) =>
                                <MenuItem key={role} value={role}>{role === 'Driver' ? 'Supervisor / Driver' : role}</MenuItem>)}
                        </TextField>
                    </Grid>
                    <Grid item xs={12} md={3}>
                        <TextField select fullWidth label="User Status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                            <MenuItem value="all">All</MenuItem>
                            <MenuItem value="active">Active</MenuItem>
                            <MenuItem value="inactive">Inactive</MenuItem>
                        </TextField>
                    </Grid>
                </Grid>

                <Table size="small">
                    <TableHead>
                        <TableRow>
                            <TableCell>User</TableCell>
                            <TableCell>User Role</TableCell>
                            {canManageUsers && <TableCell>Phone</TableCell>}
                            <TableCell>Status</TableCell>
                            <TableCell>Staff Activity</TableCell>
                            {canManageUsers && <TableCell align="right">Action</TableCell>}
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {filteredUsers.map((user) => (
                            <TableRow key={user.id}>
                                <TableCell>
                                    <Typography variant="subtitle2">{user.fullname}</Typography>
                                    <Typography variant="caption" color="text.secondary">
                                        {user.username}
                                    </Typography>
                                </TableCell>
                                <TableCell>{['Driver', 'Supervisor'].includes(user.role) ? 'Supervisor / Driver' : user.role}</TableCell>
                                {canManageUsers && <TableCell>{user.staffPhone || 'Not recorded'}</TableCell>}
                                <TableCell>
                                    <StatusBadge label={Number(user.status) === 1 ? 'active' : 'inactive'} size="small" />
                                </TableCell>
                                <TableCell><RecordAttribution {...user} /></TableCell>
                                {canManageUsers && <TableCell align="right">
                                    <TableActionButton label={`Edit ${user.fullname}`} icon={<Edit />} onClick={() => openEditDialog(user)} />
                                </TableCell>}
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </Paper>

        </Box>
    );
};

export default UserManager;
