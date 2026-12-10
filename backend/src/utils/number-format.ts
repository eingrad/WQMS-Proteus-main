/**
 * `value` to `decimals` places as text, with halves rounded away from zero on
 * the value's decimal form, the way Excel's ROUND and people round. toFixed
 * alone works on the binary value: 0.965 is stored as 0.96499…, so
 * (0.965).toFixed(2) gives "0.96" where 0.97 is expected, and an average
 * shown that way disagrees with the same average worked out in a spreadsheet.
 * The dashboard's formatSensorValue (src/utils/numberFormat.ts) does the same.
 */
export const toFixedHalfUp = (value: number, decimals: number): string => {
  if (!Number.isFinite(value)) return String(value);
  const digits = String(Math.abs(value));
  // Exponent notation (below 1e-6 or from 1e21): no halves to correct there.
  if (/e/i.test(digits)) return value.toFixed(decimals);
  const scaled = Math.round(Number(`${digits}e${decimals}`));
  const rounded = Number(`${scaled}e-${decimals}`);
  return (value < 0 && rounded !== 0 ? -rounded : rounded).toFixed(decimals);
};
