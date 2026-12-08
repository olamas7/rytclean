import PropTypes from 'prop-types';
import { useRef, useState } from 'react';
import { MenuItem, Stack, TextField, Typography } from '@mui/material';
import GoogleMap, { MapFitBounds } from 'ui-component/maps/GoogleMap';
import { MapMarker, MapShape } from 'ui-component/maps/MapOverlays';
import { polygonPaths, toPolygonGeoJson } from 'services/googleMaps';
import { LdButton } from 'utils/myButtons';

const ZoneBoundaryMapField = ({ value, onChange, disabled = false }) => {
    const paths = polygonPaths(value);
    const points = paths[0] || [];
    const initialPoints = useRef(points);
    const [selection, setSelection] = useState('');
    const selected = selection !== '' && Number(selection) < points.length ? selection : '';
    const updatePoints = (next) => onChange(toPolygonGeoJson([next, ...paths.slice(1)]));
    const selectVertex = (path, vertex) => { if (path === 0) setSelection(String(vertex)); };
    const remove = () => {
        if (selected === '') return;
        updatePoints(points.filter((_, index) => index !== Number(selected)));
        setSelection('');
    };

    return <Stack spacing={1.25}>
        <Typography variant="caption" color="text.secondary">Tap the map to add a point, or drag an edge’s midpoint handle to insert one between points. Select an outer point on the map or from the list to remove it. A saved boundary needs at least three points.</Typography>
        <GoogleMap height={340} label="Edit zone boundary" onClick={disabled ? undefined : (point) => updatePoints([...points, point])}>
            <MapFitBounds points={initialPoints.current} />
            {points.length === 1 && <MapMarker position={points[0]} title="First boundary point" />}
            {points.length > 0 && <MapShape paths={points.length >= 3 ? paths : [points]} polygon={points.length >= 3} editable={!disabled}
                onVertexSelect={selectVertex} onChange={(nextPaths) => points.length >= 3 ? onChange(toPolygonGeoJson(nextPaths)) : updatePoints(nextPaths[0] || [])} />}
        </GoogleMap>
        <Typography variant="caption" color="text.secondary">{points.length} boundary point{points.length === 1 ? '' : 's'} selected</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <TextField select size="small" label="Boundary Point" value={selected} onChange={(event) => setSelection(event.target.value)}
                disabled={disabled || !points.length} sx={{ minWidth: 220 }}>
                <MenuItem value="">Select a point</MenuItem>
                {points.map(({ lat, lng }, index) => <MenuItem key={index} value={String(index)}>{index + 1} · {lat.toFixed(5)}, {lng.toFixed(5)}</MenuItem>)}
            </TextField>
            <LdButton variant="outlined" color="secondary" onClick={remove} disabled={disabled || selected === ''}>Remove Selected Point</LdButton>
            <LdButton variant="text" onClick={() => { setSelection(''); updatePoints(points.slice(0, -1)); }} disabled={disabled || !points.length}>Remove Last Point</LdButton>
            <LdButton variant="outlined" color="error" onClick={() => { setSelection(''); onChange(null); }} disabled={disabled || !points.length}>Clear Boundary</LdButton>
        </Stack>
    </Stack>;
};

ZoneBoundaryMapField.propTypes = { value: PropTypes.oneOfType([PropTypes.object, PropTypes.string]), onChange: PropTypes.func.isRequired, disabled: PropTypes.bool };
export default ZoneBoundaryMapField;
