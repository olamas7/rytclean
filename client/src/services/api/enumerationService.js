import axios from 'axios';

const base = '/api/admin/enumeration';
const config = (extra) => ({ headers: { 'x-access-token': localStorage.getItem('token') }, ...extra });
const dataOf = (response) => {
    if (response.data.code !== 1) throw new Error(response.data.message || 'Unable to process enumeration.');
    return response.data.data;
};
export const getVisits = async (params, signal) => dataOf(await axios.get(base, config({ params, signal })));
export const getVisit = async (id, signal) => dataOf(await axios.get(`${base}/${encodeURIComponent(id)}`, config({ signal })));
export const getVisitPhoto = async (id, signal) => (await axios.get(`${base}/${encodeURIComponent(id)}/photo`, config({ signal, responseType: 'blob' }))).data;
export async function saveVisit(id, values) {
    const { housePhoto, ...fields } = values;
    const body = { ...fields, removeHousePhoto: Boolean(housePhoto?.remove) };
    let payload = body;
    if (housePhoto?.file) {
        payload = new FormData();
        Object.entries(body).forEach(([key, value]) => { if (value != null) payload.append(key, String(value)); });
        payload.append('housePhoto', housePhoto.file);
    }
    return dataOf(id ? await axios.patch(`${base}/${encodeURIComponent(id)}`, payload, config()) : await axios.post(base, payload, config()));
}
export const reviewVisit = async (id, values) => dataOf(await axios.post(`${base}/${encodeURIComponent(id)}/review`, values, config()));
