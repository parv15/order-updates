export const COUNTRY_CODE = '+1';
export const COUNTRY_LABEL = 'US / Canada';

/**
 * Formats +14155550132 as +1 415 555 0132.
 * @param {string} e164
 * @returns {string}
 */
export function formatPhone(e164) {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return match ? `${COUNTRY_CODE} ${match[1]} ${match[2]} ${match[3]}` : e164;
}

/**
 * Turns what a person typed into E.164, or returns null when it is not ten digits.
 * @param {string} typed
 * @returns {string | null}
 */
export function normalizePhone(typed) {
  let digits = typed.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  return digits.length === 10 ? `${COUNTRY_CODE}${digits}` : null;
}
