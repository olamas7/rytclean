import PropTypes from 'prop-types';
import { Stack, Typography } from '@mui/material';

const actor = (id, name) => id == null ? 'Not recorded' : name ? `${name} · ID ${id}` : `Staff ID ${id}`;

export default function RecordAttribution({ createdByUserId, createdByName, updatedByUserId, updatedByName, createdLabel = 'Created' }) {
    return <Stack spacing={0.25}>
        <Typography variant="caption">{createdLabel} by: {actor(createdByUserId, createdByName)}</Typography>
        <Typography variant="caption" color="text.secondary">Last updated by: {actor(updatedByUserId, updatedByName)}</Typography>
    </Stack>;
}

RecordAttribution.propTypes = {
    createdByUserId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    createdByName: PropTypes.string,
    updatedByUserId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    updatedByName: PropTypes.string,
    createdLabel: PropTypes.string
};
