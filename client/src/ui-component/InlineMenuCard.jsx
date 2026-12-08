import { useId } from 'react';
import PropTypes from 'prop-types';
import { ArrowForward } from '@mui/icons-material';
import { Box, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { LdButton } from 'utils/myButtons';

export default function InlineMenuCard({ label, description, icon, tone = 'primary', onOpen, disabled = false, disabledReason }) {
    const descriptionId = useId();
    return <LdButton variant="outlined" fullWidth onClick={onOpen} disabled={disabled}
        aria-label={`Open ${label}`} aria-describedby={descriptionId}
        sx={(theme) => ({ p: 2.25, height: '100%', borderRadius: 3, borderColor: 'divider', bgcolor: 'background.paper',
            color: 'text.primary', textAlign: 'left', textTransform: 'none', alignItems: 'flex-start',
            '&:hover': { borderColor: theme.palette[tone].main, bgcolor: alpha(theme.palette[tone].main, 0.04) },
            '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } })}>
        <Stack component="span" spacing={1.5} sx={{ width: '100%' }}>
            <Stack component="span" direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                    <Box component="span" aria-hidden="true" sx={(theme) => ({
                        width: 44, height: 44, borderRadius: 2.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        color: disabled ? 'text.disabled' : theme.palette[tone].main,
                        bgcolor: disabled ? 'action.disabledBackground' : alpha(theme.palette[tone].main, 0.12)
                    })}>{icon}</Box>
                    <ArrowForward fontSize="small" sx={{ color: 'text.secondary' }} />
                </Stack>
                <Typography variant="h3" component="span">{label}</Typography>
            <Typography id={descriptionId} variant="body2" component="span" color="text.secondary">
                {description}{disabled && disabledReason && ` ${disabledReason}`}
            </Typography>
        </Stack>
    </LdButton>;
}

InlineMenuCard.propTypes = {
    label: PropTypes.string.isRequired, description: PropTypes.string.isRequired, onOpen: PropTypes.func.isRequired,
    icon: PropTypes.node.isRequired, tone: PropTypes.oneOf(['primary', 'secondary', 'info', 'success', 'warning']),
    disabled: PropTypes.bool, disabledReason: PropTypes.string
};
