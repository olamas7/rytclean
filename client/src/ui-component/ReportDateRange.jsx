import PropTypes from 'prop-types';
import dayjs from 'dayjs';
import { useForm } from 'react-hook-form';
import { RHFDatePicker } from 'utils/controls/ReactHookForms';

// Ghana uses UTC year-round. Keep date-only filters independent of browser timezone.
export const todayReportDates = (now = new Date()) => {
    const today = now.toISOString().slice(0, 10);
    return { from: today, to: today };
};

export default function ReportDateRange({ from, to, onChange, invalid = false }) {
    const { control } = useForm({ values: { from, to } });
    const today = todayReportDates().from;
    const display = dayjs(today).format('DD/MM/YYYY');
    return ['from', 'to'].map((name) => <RHFDatePicker key={name} name={name} control={control} label={name === 'from' ? 'From Date' : 'To Date'}
        format="DD/MM/YYYY" referenceDate={dayjs(today)} onDateChange={(value) => onChange({ [name]: value })}
        slotProps={{ field: { clearable: true }, textField: { placeholder: display, margin: 'none', InputLabelProps: { shrink: true }, ...(invalid && { error: true }), sx: { width: 185 } } }} />);
}
ReportDateRange.propTypes = { from: PropTypes.string.isRequired, to: PropTypes.string.isRequired, onChange: PropTypes.func.isRequired, invalid: PropTypes.bool };
