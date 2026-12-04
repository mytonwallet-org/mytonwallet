import { calculatePasswordValidation } from './usePasswordValidation';

describe('password form validation', () => {
  it('immediately describes the current artificial input', () => {
    const sample = 'Artificial1!';
    expect(calculatePasswordValidation({ firstPassword: sample, secondPassword: sample })).toEqual({
      invalidLength: false,
      noNumber: false,
      noUpperCase: false,
      noLowerCase: false,
      noEqual: false,
      noSpecialChar: false,
    });
    expect(calculatePasswordValidation({ firstPassword: 'a', secondPassword: sample })).toEqual({
      invalidLength: true,
      noNumber: true,
      noUpperCase: true,
      noLowerCase: false,
      noEqual: true,
      noSpecialChar: true,
    });
  });

  it('preserves the default empty-input flags', () => {
    expect(calculatePasswordValidation({})).toEqual({
      invalidLength: true,
      noNumber: true,
      noUpperCase: true,
      noLowerCase: true,
      noEqual: false,
      noSpecialChar: true,
    });
  });

  it('preserves numeric and exact length policy', () => {
    const input = {
      firstPassword: '123456', secondPassword: '123456', requiredLength: 6, isOnlyNumbers: true,
    };
    expect(calculatePasswordValidation(input)).toEqual({
      invalidLength: false,
      noNumber: false,
      noUpperCase: false,
      noLowerCase: false,
      noEqual: false,
      noSpecialChar: false,
    });
    expect(calculatePasswordValidation({ ...input, firstPassword: '12345' }).invalidLength).toBe(true);
    expect(calculatePasswordValidation({ ...input, secondPassword: '654321' }).noEqual).toBe(true);
  });

  it('preserves minimum length and character checks', () => {
    expect(calculatePasswordValidation({ firstPassword: 'Ab1!', requiredMinLength: 4 }).invalidLength).toBe(false);
    expect(calculatePasswordValidation({ firstPassword: 'Ab1!', requiredMinLength: 5 }).invalidLength).toBe(true);
    expect(calculatePasswordValidation({ firstPassword: 'A1!' }).noLowerCase).toBe(true);
    expect(calculatePasswordValidation({ firstPassword: 'a1!' }).noUpperCase).toBe(true);
    expect(calculatePasswordValidation({ firstPassword: 'Ab12' }).noSpecialChar).toBe(true);
  });
});
