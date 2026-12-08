import axios from 'axios';

export async function fieldWork(action, { body, signal } = {}) {
    const { data } = await axios({
        url: `/api/admin/field-work/${action}`, method: body ? 'POST' : 'GET', data: body, signal,
        headers: { 'x-access-token': localStorage.getItem('token') }
    });
    if (data.code !== 1) throw new Error(data.message || 'Unable to process field work.');
    return data.data;
}
