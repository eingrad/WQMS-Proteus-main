/**
 * Map parameter names to database column names
 *
 * Several columns are mixed-case (e.g. "pHmV_value", "CDOM_value"), so SQL
 * that uses these names must double-quote them — Postgres lower-cases
 * unquoted identifiers. Note the TRYP columns are spelled "TYRP" in the
 * database (see migration 20261105072750_add_newparameter).
 */
export const PARAMETER_DB_MAP: Record<string, string> = {
  ph: "ph_value",
  do: "do_value",
  nh3n: "nh3_n_value",
  cod: "cod_value",
  bod: "bod_value",
  tss: "tss_value",
  temperature: "temp_value",
  pressure: "pressure_value",
  depth: "depth_value",
  pHmV: "pHmV_value",
  turbidity: "turb_value",
  TRYP: "TYRP_value",
  CDOM: "CDOM_value",
  ORP: "ORP_value",
  nh4: "nh4_value",
  HDO: "HDO_value",
  HDOpercent: "HDOper_value",
  CDOMtemperature: "CDOMtemp_value",
  TRYPppb: "TYRPppb_value",
};

/**
 * Database column for a known parameter, or undefined for anything else.
 * Only the map's own keys count, so names like "constructor" or "toString"
 * never resolve to Object.prototype members. Callers interpolate the result
 * into raw SQL, so this lookup doubles as the whitelist.
 */
export const getParameterColumn = (param: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(PARAMETER_DB_MAP, param)
    ? PARAMETER_DB_MAP[param]
    : undefined;

/**
 * Display names, matching the frontend's PARAMETERS labels (Proteus wording
 * for the Proteus channels). Used in alert notifications.
 */
export const PARAMETER_LABELS: Record<string, string> = {
  ph: "pH",
  do: "Dissolved Oxygen",
  nh3n: "NH₃-N",
  cod: "COD",
  bod: "BOD",
  tss: "TSS",
  temperature: "Temperature",
  pressure: "Pressure",
  depth: "Depth",
  pHmV: "pH mV",
  turbidity: "Turbidity",
  TRYP: "TRYP TempCorr",
  CDOM: "CDOM",
  ORP: "ORP",
  nh4: "NH4",
  HDO: "HDO",
  HDOpercent: "HDO %Sat",
  CDOMtemperature: "CDOM TempCorr",
  TRYPppb: "TRYP",
};

/**
 * Parameters the web app doesn't show: depth, and the Proteus channels after
 * it (same set as the frontend's HIDDEN_FROM_DISPLAY in src/data/constants.ts).
 * They are still stored, and the channels still feed DO (from HDO %Sat) and
 * NH₃-N (from NH4); reports leave them out.
 */
export const HIDDEN_PARAMETERS: ReadonlySet<string> = new Set([
  "depth",
  "pHmV",
  "ORP",
  "turbidity",
  "nh4",
  "HDO",
  "HDOpercent",
  "TRYP",
  "TRYPppb",
  "CDOM",
  "CDOMtemperature",
]);

/** Display name for a parameter code (falls back to the code itself). */
export const parameterLabel = (code: string): string =>
  Object.prototype.hasOwnProperty.call(PARAMETER_LABELS, code)
    ? PARAMETER_LABELS[code]
    : code;

/** "<value> <unit>" for a parameter, or just the value when it has no unit. */
export const withParameterUnit = (code: string, value: unknown): string => {
  const unit = Object.prototype.hasOwnProperty.call(PARAMETER_UNITS, code)
    ? PARAMETER_UNITS[code]
    : "";
  return unit && unit !== "pH" ? `${value} ${unit}` : `${value}`;
};

/**
 * Map parameter names to their display units
 */
export const PARAMETER_UNITS: Record<string, string> = {
  ph: "pH",
  do: "mg/L",
  nh3n: "mg/L",
  cod: "mg/L",
  bod: "mg/L",
  tss: "mg/L",
  temperature: "°C",
  pressure: "kPa",
  depth: "m",
  pHmV: "mV",
  turbidity: "NTU",
  TRYP: "ppb", // TRYP TempCorr
  CDOM: "µg/L",
  ORP: "mV",
  nh4: "mg/L-N",
  HDO: "mg/L",
  HDOpercent: "%",
  CDOMtemperature: "µg/L", // CDOM TempCorr (key is historical)
  TRYPppb: "ppb",
};
