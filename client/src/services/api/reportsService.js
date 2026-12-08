import axios from 'axios';

export async function getEnumerationReport(params, signal, personal = false) {
    const response = await axios.get(personal ? '/api/admin/reports/my-enumeration' : '/api/admin/reports/enumeration', {
        params, signal, headers: { 'x-access-token': localStorage.getItem('token') }
    });
    if (response.data.code !== 1) throw new Error(response.data.message || 'Unable to load the enumeration report.');
    return response.data.data;
}

const reviewUrl = (id) => `/api/admin/reports/enumeration/${encodeURIComponent(id)}`;
const auth = () => ({ 'x-access-token': localStorage.getItem('token') });
export async function getObservedBinsReport(params, signal) {
    const { data } = await axios.get('/api/admin/reports/observed-bins', { params, signal, headers: auth() });
    if (data.code !== 1) throw new Error(data.message || 'Unable to load the observed bins report.');
    return data.data;
}
export async function getBinRateReview(params, signal) {
    const { data } = await axios.get('/api/admin/reports/bin-rate-review', { params, signal, headers: auth() });
    if (data.code !== 1) throw new Error(data.message || 'Unable to load the bin rate review.');
    return data.data;
}
export async function getCustomerNotesReport(params, signal) {
    const { data } = await axios.get('/api/admin/reports/customer-notes', { params, signal, headers: auth() });
    if (data.code !== 1) throw new Error(data.message || 'Unable to load the customer notes report.');
    return data.data;
}
export async function getCustomerEnumerationActivity(id, signal) {
    const { data } = await axios.get(reviewUrl(id), { signal, headers: auth() });
    return data.data;
}
export async function reviewCustomerEnumeration(id, decision, note) {
    await axios.post(`${reviewUrl(id)}/review`, { decision, note }, { headers: auth() });
}
