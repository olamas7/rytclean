import Axios from 'axios';

const authHeaders = () => ({
    'x-access-token': localStorage.getItem('token') || ''
});

export const getCustomers = async () => {
    const res = await Axios.get('/api/admin/customers', { headers: authHeaders() });
    return res.data;
};
export const getCustomerPage = async (params, signal) =>
    (await Axios.get('/api/admin/customers', { params: { ...params, view: 'page' }, signal, headers: authHeaders() })).data;
export const getCustomer = async (id, signal) =>
    (await Axios.get(`/api/admin/customers/${encodeURIComponent(id)}`, { signal, headers: authHeaders() })).data;
export const findCustomerTag = async (tag, signal) =>
    (await Axios.get('/api/admin/customer-tags', { params: { tag }, signal, headers: authHeaders() })).data;
export const getCustomerLocations = async (params, signal) =>
    (await Axios.get('/api/admin/customer-locations', { params, signal, headers: authHeaders() })).data;

export const customerBody = (payload) => {
    const { housePhoto, binPhoto, ...details } = payload;
    const fields = { ...details, removeHousePhoto: Boolean(housePhoto?.remove), removeBinPhoto: Boolean(binPhoto?.remove),
        ...(housePhoto?.uploadId && { housePhotoUploadId: housePhoto.uploadId }), ...(binPhoto?.uploadId && { binPhotoUploadId: binPhoto.uploadId }) };
    const houseFile = housePhoto?.uploadId ? null : housePhoto?.file;
    const binFile = binPhoto?.uploadId ? null : binPhoto?.file;
    if (!houseFile && !binFile) return fields;
    const body = new FormData();
    Object.entries(fields).forEach(([key, value]) => { if (value !== undefined && value !== null) body.append(key, String(value)); });
    if (houseFile) body.append('housePhoto', houseFile);
    if (binFile) body.append('binPhoto', binFile);
    return body;
};

export async function uploadCustomerPhoto({ type, customerId, file, signal, onUploadProgress }) {
    const body = new FormData();
    if (customerId) body.append('customerId', customerId);
    body.append('photo', file);
    const { data } = await Axios.post(`/api/admin/customer-photo-uploads/${type}`, body, { headers: authHeaders(), signal, onUploadProgress });
    if (data.code !== 1 || !data.data?.uploadId) throw new Error(data.message || 'Unable to upload the photo.');
    return data.data.uploadId;
}

export const discardCustomerPhoto = (id) => Axios.delete(`/api/admin/customer-photo-uploads/${encodeURIComponent(id)}`, { headers: authHeaders() });

export const getCustomerPhoto = async (id, signal, type = 'house') => {
    const response = await Axios.get(`/api/admin/customers/${encodeURIComponent(id)}/${type === 'bin' ? 'bin-photo' : 'house-photo'}`, { headers: authHeaders(), responseType: 'blob', signal });
    return response.data;
};

export const createCustomer = async (payload, onUploadProgress) => {
    const res = await Axios.post('/api/admin/customers', customerBody(payload), { headers: authHeaders(), onUploadProgress });
    return res.data;
};

export const updateCustomer = async (id, payload, onUploadProgress) => {
    const res = await Axios.patch(`/api/admin/customers/${encodeURIComponent(id)}`, customerBody(payload), { headers: authHeaders(), onUploadProgress });
    return res.data;
};
