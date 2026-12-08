import { useCallback, useEffect, useRef, useState } from 'react';
import { fieldWork } from 'services/api/fieldWorkService';

export const fieldRoles = ['Admin', 'Super Admin', 'Manager', 'Staff', 'Support'];
export const fieldMessage = (error) => error.response?.data?.message || error.message;
export const FIELD_PING_INTERVAL_MS = 60000;
const FIELD_FIX_FRESH_MS = 180000;
export const canOpenFieldForm = ({ sharing, shift, loading, pending }, now = Date.now()) =>
    Boolean(sharing && !loading && !pending && shift?.status === 'recent' && shift.capturedMs != null
        && Number.isFinite(Number(shift.capturedMs)) && now - Number(shift.capturedMs) < FIELD_FIX_FRESH_MS);
// Admission belongs to this one opening, not the entire workspace or customer.
export const admittedFieldForm = (opened, requested, ready) => requested && (ready || opened === requested) ? requested : null;
const openShiftKey = (shift) => ['recent', 'stale'].includes(shift?.status) ? shift.shiftKey : null;
// Some browsers cannot report permission ahead of time. Let the GPS request itself enforce it.
export const canAutoResumeFieldShift = (shift, permission) => Boolean(openShiftKey(shift) && ['granted', 'unknown'].includes(permission));
export async function resumeOpenFieldShift(shift, permission, { readLocation, sendLocation, canContinue }) {
    if (!canContinue() || !canAutoResumeFieldShift(shift, permission)) return null;
    const gps = await readLocation();
    if (!canContinue()) return null;
    const result = await sendLocation({ ...gps, shiftKey: shift.shiftKey });
    return canContinue() ? { ...shift, ...result, status: 'recent' } : null;
}
const locationPermission = async () => {
    if (!window.isSecureContext || !navigator.geolocation || !navigator.permissions) return 'unknown';
    try { return (await navigator.permissions.query({ name: 'geolocation' })).state; }
    catch { return 'unknown'; }
};
const getFix = () => new Promise((resolve, reject) => {
    if (!window.isSecureContext || !navigator.geolocation) {
        reject(new Error('Location sharing requires a GPS-capable browser on HTTPS.'));
        return;
    }
    navigator.geolocation.getCurrentPosition(({ coords, timestamp }) => resolve({
        latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, capturedMs: Math.round(timestamp)
    }), (error) => reject(new Error(error.code === 1
        ? 'Allow location access in your browser settings and try again.'
        : 'Could not get a GPS reading. Check phone location settings and try again.')),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
});

export default function useFieldShift(enabled) {
    const [shift, setShift] = useState(null);
    const [sharing, setSharing] = useState(false);
    const [pending, setPending] = useState('');
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const [loading, setLoading] = useState(true);
    const [, refreshFreshness] = useState(0);
    const capturedMs = shift?.capturedMs;
    useEffect(() => {
        if (!enabled || !sharing || capturedMs == null) return undefined;
        const remaining = Number(capturedMs) + FIELD_FIX_FRESH_MS - Date.now();
        if (remaining <= 0 || !Number.isFinite(remaining)) return undefined;
        const timer = setTimeout(() => refreshFreshness((value) => value + 1), remaining);
        return () => clearTimeout(timer);
    }, [enabled, sharing, capturedMs]);
    const control = useRef({ enabled, key: null, pending: false, epoch: 0 });
    control.current.enabled = enabled;
    useEffect(() => () => { control.current.epoch += 1; control.current.key = null; }, []);
    useEffect(() => {
        const state = control.current;
        if (!enabled) {
            state.key = null; setSharing(false);
            return undefined;
        }
        const controller = new AbortController();
        let fetching = false;
        let loadedWhileVisible = false;
        const canContinue = () => !controller.signal.aborted && !state.pending && state.enabled && document.visibilityState === 'visible';
        const load = async () => {
            if (fetching || controller.signal.aborted) return;
            fetching = true;
            setLoading(true);
            try {
                const data = await fieldWork('shift', { signal: controller.signal });
                if (controller.signal.aborted || state.pending) return;
                setShift(data);
                const shiftKey = openShiftKey(data);
                if (state.key && shiftKey !== state.key) {
                    state.key = null; setSharing(false);
                }
                if (!canContinue()) return;
                loadedWhileVisible = true;
                if (!state.key && shiftKey) {
                    const permission = await locationPermission();
                    const resumed = await resumeOpenFieldShift(data, permission, {
                        readLocation: getFix, canContinue,
                        sendLocation: (body) => fieldWork('ping', { body, signal: controller.signal })
                    });
                    if (!canContinue()) { loadedWhileVisible = false; return; }
                    if (!resumed) return;
                    // A recent report from another browser is not proof this workspace is sharing.
                    state.key = shiftKey;
                    setShift(resumed);
                    setSharing(true);
                    setError('');
                }
            } catch (err) {
                if (!controller.signal.aborted) {
                    if (err.response?.status === 409) setShift((current) => ({ ...current, status: 'stopped' }));
                    setError(fieldMessage(err));
                }
            } finally {
                fetching = false;
                if (!controller.signal.aborted) setLoading(false);
            }
        };
        const onVisible = () => { if (!loadedWhileVisible && document.visibilityState === 'visible') load(); };
        load();
        document.addEventListener('visibilitychange', onVisible);
        return () => { controller.abort(); document.removeEventListener('visibilitychange', onVisible); };
    }, [enabled, revision]);

    const sendFix = useCallback(async (gps) => {
        const state = control.current;
        const shiftKey = state.key;
        if (!shiftKey || !state.enabled || state.pending || document.visibilityState !== 'visible') return;
        try {
            const data = await fieldWork('ping', { body: { ...gps, shiftKey } });
            if (state.key !== shiftKey || !state.enabled) return;
            setShift((current) => ({ ...current, status: 'recent', capturedMs: Math.max(Number(current?.capturedMs ?? 0), Number(data.capturedMs)) }));
            setError('');
        } catch (err) {
            if (state.key !== shiftKey || !state.enabled) return;
            setError(fieldMessage(err));
            if (err.response?.status === 409) {
                state.key = null; setSharing(false);
                setShift((current) => ({ ...current, status: 'stopped' }));
            }
        }
    }, []);
    useEffect(() => {
        if (!sharing || !enabled) return undefined;
        let cancelled = false, locating = false;
        const capture = async () => {
            if (locating || !control.current.key || document.visibilityState !== 'visible') return;
            const shiftKey = control.current.key;
            locating = true;
            try {
                const permission = await locationPermission();
                if (cancelled || control.current.key !== shiftKey || document.visibilityState !== 'visible') return;
                if (permission === 'prompt' || permission === 'denied') {
                    control.current.key = null;
                    setSharing(false);
                    setError('Location permission is no longer granted. Select Resume Sharing to try again.');
                    return;
                }
                const gps = await getFix();
                if (!cancelled && control.current.key === shiftKey) await sendFix(gps);
            } catch (err) { if (!cancelled && control.current.key === shiftKey) setError(fieldMessage(err)); }
            finally { locating = false; }
        };
        const timer = setInterval(capture, FIELD_PING_INTERVAL_MS);
        document.addEventListener('visibilitychange', capture);
        return () => { cancelled = true; clearInterval(timer); document.removeEventListener('visibilitychange', capture); };
    }, [enabled, sharing, sendFix]);

    const perform = async (action) => {
        const state = control.current;
        if (state.pending) return;
        const epoch = state.epoch;
        state.pending = true;
        setPending(action); setError('');
        try {
            if (action === 'end') {
                state.key = null;
                setSharing(false);
                await fieldWork('end', { body: { shiftKey: shift?.shiftKey } });
                if (state.epoch === epoch) setShift((current) => ({ ...current, status: 'stopped' }));
            } else {
                const gps = await getFix();
                if (state.epoch !== epoch || !state.enabled || document.visibilityState !== 'visible') return;
                const shiftKey = openShiftKey(shift);
                const data = shiftKey
                    ? { ...shift, ...await fieldWork('ping', { body: { ...gps, shiftKey } }), status: 'recent' }
                    : await fieldWork('start', { body: gps });
                if (state.epoch !== epoch || !state.enabled) return;
                state.key = data.shiftKey;
                setShift(data); setSharing(true);
            }
        } catch (err) {
            if (state.epoch === epoch) {
                if (err.response?.status === 409) {
                    setRevision((value) => value + 1);
                }
                setError(fieldMessage(err));
            }
        }
        finally { state.pending = false; if (state.epoch === epoch) setPending(''); }
    };
    const ready = enabled && canOpenFieldForm({ shift, sharing, pending, loading });
    return { shift, sharing, ready, pending, loading, error, sendFix, perform, retry: () => { setError(''); setRevision((value) => value + 1); } };
}
