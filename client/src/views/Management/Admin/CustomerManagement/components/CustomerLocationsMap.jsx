import { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { Alert, Box, Paper, Skeleton, Typography } from '@mui/material';
import GoogleMap, { MapFitBounds, useGoogleMap } from 'ui-component/maps/GoogleMap';
import { getCustomerLocations } from 'services/api/customersService';
import { TableFilter, TableToolbar } from 'utils/controls/Tables';
import { LdButton } from 'utils/myButtons';
import { customerAddressText } from 'utils/customerAddress';
import { toMapPoint } from 'services/googleMaps';

const emptyFilters = { status: 'all', zone: 'all', plan: 'all', category: 'all', enumeration: 'all' };
const dotColor = '#2674ed';

function CustomerDots({ locations }) {
    const map = useGoogleMap();
    useEffect(() => {
        if (!map) return undefined;
        const maps = window.google.maps;
        const layer = new maps.Data();
        const info = new maps.InfoWindow({ disableAutoPan: true });
        let active = null;
        let pinned = false;
        const close = () => { active = null; pinned = false; info.close(); };
        const show = (feature, tapped) => {
            const { customer, point } = feature.getProperty('location');
            active = feature;
            pinned = tapped;
            const content = document.createElement('div');
            const address = customerAddressText(customer);
            content.style.whiteSpace = 'pre-line';
            content.style.maxWidth = '260px';
            content.textContent = [`${customer.id} · ${customer.fullName || ''}`, customer.categoryName || 'Not assigned',
                ...(tapped ? [customer.zoneName, customer.phone, customer.locationAddress || address || `${point.lat}, ${point.lng}`,
                    customer.locationAddress && address !== customer.locationAddress ? address : ''] : [])
            ].filter(Boolean).join('\n');
            info.setOptions({ headerDisabled: !tapped, pixelOffset: new maps.Size(0, -8) });
            info.setPosition(point);
            info.setContent(content);
            info.open({ map, shouldFocus: false });
        };
        layer.setStyle({
            cursor: 'pointer',
            icon: { path: maps.SymbolPath.CIRCLE, scale: 6, fillOpacity: 1, fillColor: dotColor, strokeColor: '#fff', strokeWeight: 2 }
        });
        locations.forEach((location) => layer.add({ geometry: new maps.Data.Point(location.point), properties: { location } }));
        layer.setMap(map);
        const listeners = [
            layer.addListener('mouseover', ({ feature }) => { if (!pinned && active !== feature) show(feature, false); }),
            layer.addListener('mouseout', ({ feature }) => { if (!pinned && active === feature) close(); }),
            layer.addListener('click', ({ feature }) => show(feature, true)),
            map.addListener('click', close),
            info.addListener('closeclick', close)
        ];
        return () => { listeners.forEach((listener) => listener.remove()); close(); layer.setMap(null); };
    }, [map, locations]);
    return null;
}
CustomerDots.propTypes = { locations: PropTypes.array.isRequired };

const CustomerLocationsMap = ({ initialFilters = emptyFilters, initialQuery = '', zoneOptions = [], planOptions = [], categoryOptions = [] }) => {
    const [customers, setCustomers] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const [query, setQuery] = useState(initialQuery);
    const [search, setSearch] = useState(initialQuery.trim());
    const [filters, setFilters] = useState({ ...emptyFilters, ...initialFilters });
    useEffect(() => {
        const timer = setTimeout(() => setSearch(query.trim()), 250);
        return () => clearTimeout(timer);
    }, [query]);
    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError('');
        getCustomerLocations({ ...filters, search }, controller.signal).then((response) => {
            if (controller.signal.aborted) return;
            if (response.code !== 1) throw new Error(response.message || 'Unable to load customer locations.');
            setCustomers(response.data);
        }).catch((err) => {
            if (!controller.signal.aborted) setError(err.response?.data?.message || err.message);
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [revision, filters, search]);
    const locations = useMemo(() => (customers || []).map((customer) => ({ customer, point: toMapPoint(customer.latitude, customer.longitude) })).filter(({ point }) => point), [customers]);
    const points = useMemo(() => locations.map(({ point }) => point), [locations]);
    const missingLocations = (customers?.length || 0) - locations.length;
    const selectFilter = (name, label, options, allLabel) => <TableFilter label={label} value={filters[name]} options={options} allLabel={allLabel} onChange={(value) => setFilters((prev) => ({ ...prev, [name]: value }))} />;

    return <Box>
        <Paper variant="outlined" sx={{ borderRadius: 2, mb: 1.5 }}>
            <TableToolbar title="Customer Locations" count={locations.length} searchValue={query} onSearchChange={setQuery} searchLabel="Search name, ID or phone" filters={<>
                {selectFilter('status', 'Status', [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }], 'All statuses')}
                {selectFilter('category', 'Categories', [...categoryOptions, { value: 'unassigned', label: 'Not assigned' }])}
                {selectFilter('zone', 'Zones', zoneOptions)}
                {selectFilter('plan', 'Plans', planOptions)}
                {selectFilter('enumeration', 'Enumeration', [{ value: 'follow_up', label: 'Follow-up Required' }])}
            </>} actions={<LdButton variant="text" onClick={() => { setQuery(''); setSearch(''); setFilters(emptyFilters); }}>Reset Filters</LdButton>} />
        </Paper>
        {error && <Alert severity="error" sx={{ mb: 1 }} action={<LdButton onClick={() => setRevision((value) => value + 1)}>Retry</LdButton>}>{error}</Alert>}
        {loading && <Typography role="status" variant="caption" sx={{ display: 'block', mb: 1 }}>Loading customer locations…</Typography>}
        {!customers && loading && <Skeleton height={320} aria-hidden="true" />}
        {customers && <>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            {locations.length} of {customers.length} matching customers shown. Hover for the name and ID, or tap a dot for more details.
        </Typography>
        {missingLocations > 0 && <Alert severity="info" sx={{ mb: 1 }}>{missingLocations} matching customer{missingLocations === 1 ? ' has' : 's have'} no valid map location.</Alert>}
        {!loading && !error && !locations.length && <Alert severity="info" sx={{ mb: 1 }}>No customer locations match these filters. Change the filters or reset them to see all customers.</Alert>}
        <GoogleMap height="calc(100dvh - 310px)" label="Filtered customer pickup locations">
            <MapFitBounds points={points} />
            <CustomerDots locations={locations} />
        </GoogleMap>
        </>}
    </Box>;
};

CustomerLocationsMap.propTypes = {
    initialFilters: PropTypes.object,
    initialQuery: PropTypes.string,
    zoneOptions: PropTypes.array,
    planOptions: PropTypes.array,
    categoryOptions: PropTypes.array
};
export default CustomerLocationsMap;
