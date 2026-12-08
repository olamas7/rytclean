export const passwordLengthMessage = 'Use 6–128 characters';
export const passwordRules = {
    validate: (value) => {
        const length = Array.from(value || '').length;
        return (length >= 6 && length <= 128) || passwordLengthMessage;
    }
};
