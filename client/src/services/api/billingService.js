import Axios from 'axios';
const config = () => ({ headers: { 'x-access-token': localStorage.getItem('token') || '' } });
const root = '/api/billing';
export const getBillingAccounts = async () => (await Axios.get(`${root}/accounts`, config())).data;
export const getSubscriptionStatuses = async () => (await Axios.get(`${root}/subscription-status`, config())).data;
export const updateSubscriptionStatuses = async (action, selection) => (await Axios.post(`${root}/subscription-status`, { action, selection }, config())).data;
export const getBillingInvoices = async () => (await Axios.get(`${root}/invoices`, config())).data;
export const getTallyRequests = async () => (await Axios.get(`${root}/tally/requests`, config())).data;
export const getTallyRequest = async (id) => (await Axios.get(`${root}/tally/requests/${encodeURIComponent(id)}`, config())).data;
export const reviewTallyRequest = async (id, payload) => (await Axios.post(`${root}/tally/requests/${encodeURIComponent(id)}/review`, payload, config())).data;
export const getTallyPickups = async (search) => (await Axios.get(`${root}/tally/pickups`, { ...config(), params: { search } })).data;
export const correctTallyPickup = async (id, payload) => (await Axios.patch(`${root}/tally/pickups/${encodeURIComponent(id)}`, payload, config())).data;
export const getBillingPayments = async () => (await Axios.get(`${root}/payments`, config())).data;
export const getGatewayPayments = async () => (await Axios.get(`${root}/gateway-payments`, config())).data;
export const verifyGatewayPayment = async (id) => (await Axios.post(`${root}/gateway-payments/${encodeURIComponent(id)}/verify`, {}, config())).data;
export const getPaymentCorrections = async () => (await Axios.get(`${root}/payment-corrections`, config())).data;
export const getPaymentCorrectionContext = async (id) => (await Axios.get(`${root}/gateway-payments/${encodeURIComponent(id)}/correction`, config())).data;
export const requestPaymentCorrection = async (id, details) => (await Axios.post(`${root}/gateway-payments/${encodeURIComponent(id)}/correction`, details, config())).data;
export const reviewPaymentCorrection = async (id, details) => (await Axios.post(`${root}/payment-corrections/${encodeURIComponent(id)}/review`, details, config())).data;
export const getCustomerAccount = async (id) => (await Axios.get(`${root}/customers/${encodeURIComponent(id)}/account`, config())).data;
export const getCustomerTallyHistory = async (id, page, limit) => {
    const { data } = await Axios.get(`${root}/customers/${encodeURIComponent(id)}/tally-history`, {
        ...config(),
        params: { page, limit }
    });
    return data;
};
export const activateCustomerBilling = async (id, serviceStart) => (await Axios.post(`${root}/customers/${encodeURIComponent(id)}/activate`, { serviceStart }, config())).data;
export const postAccountEntry = async (id, payload) => (await Axios.post(`${root}/customers/${encodeURIComponent(id)}/entries`, payload, config())).data;
export const generateDueBills = async (customerId) => (await Axios.post(`${root}/run`, { customerId }, config())).data;
export const newRequestKey = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
