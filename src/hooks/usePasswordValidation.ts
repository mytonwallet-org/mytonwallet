const SPECIAL_CHARS_REGEX = /[`!@#$%^&*()_+\-=\]{};':"\\|,.<>?~]/;

interface OwnProps {
  firstPassword?: string;
  secondPassword?: string;
  requiredMinLength?: number;
  requiredLength?: number;
  isOnlyNumbers?: boolean;
}

export const calculatePasswordValidation = ({
  firstPassword = '',
  secondPassword = '',
  requiredMinLength = 8,
  requiredLength,
  isOnlyNumbers,
}: OwnProps) => {
  // All flags describe the current render; no effect-delayed validation state.
  return {
    invalidLength: Boolean(
      (!requiredLength && firstPassword.length < requiredMinLength)
      || (requiredLength && firstPassword.length !== requiredLength),
    ),
    noNumber: !/\d/.test(firstPassword),
    noUpperCase: !isOnlyNumbers && firstPassword.toLowerCase() === firstPassword,
    noLowerCase: !isOnlyNumbers && firstPassword.toUpperCase() === firstPassword,
    noEqual: Boolean(firstPassword && firstPassword !== secondPassword),
    noSpecialChar: !isOnlyNumbers && !SPECIAL_CHARS_REGEX.test(firstPassword),
  };
};

export const usePasswordValidation = calculatePasswordValidation;
