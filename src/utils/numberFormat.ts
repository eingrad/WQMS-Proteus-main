/**
 * Number Formatting Utilities
 * Consistent decimal formatting for sensor values across the application
 */

/**
 * Format a sensor value with specified decimal places
 * @param value - The numeric value to format
 * @param decimals - Number of decimal places (default: 2)
 * @returns Formatted string or '–' for null/undefined values
 */
export const formatSensorValue = (
  value: number | null | undefined,
  decimals: number = 2,
): string => {
  if (value === null || value === undefined) {
    return "–";
  }
  return Number(value).toFixed(decimals);
};

/**
 * Decimal places configuration for each parameter type
 */
const PARAMETER_DECIMALS: Record<string, number> = {
  // Water quality (Malaysia NWQS)
  wqi:         1, // Water Quality Index (dimensionless)
  ph:          2, // pH units
  do:          2, // mg/L
  nh3n:        3, // mg/L (small values need more precision)
  // COD, BOD, TSS and temperature to 2 decimals, as recorded by the station
  // (the replayed Proteus file, prisma/demo-data/), so displayed values tally
  // with the readings exactly.
  cod:         2, // mg/L
  bod:         2, // mg/L
  tss:         2, // mg/L
  temperature: 2, // °C
  depth:       2, // m
  pressure:    1, // kPa
  pHmV:        1, // mV
  turbidity:   1, // NTU
  TRYP:        2, // TRYP TempCorr, ppb
  CDOM:        2, // µg/L
  ORP:         1, // mV
  nh4:         3, // mg/L
  HDO:         2, // mg/L
  HDOpercent:  1, // %
  CDOMtemperature: 2, // CDOM TempCorr, µg/L (as on the Proteus)
  TRYPppb:     0, // ppb (whole number) 
};

/**
 * Format a sensor value with parameter-specific decimal places
 * @param value - The numeric value to format
 * @param parameter - The parameter name (e.g., 'ph', 'do', 'temperature')
 * @returns Formatted string with appropriate decimal places
 */
export const formatPollutantValue = (
  value: number | null | undefined,
  parameter: string,
): string => {
  const decimals = PARAMETER_DECIMALS[parameter] ?? 2;
  return formatSensorValue(value, decimals);
};

/**
 * Format geographic coordinates
 * @param value - Coordinate value (latitude or longitude)
 * @param decimals - Decimal places (default: 4 for precision)
 * @returns Formatted coordinate string
 */
export const formatCoordinate = (
  value: number,
  decimals: number = 4,
): string => {
  return value.toFixed(decimals);
};
