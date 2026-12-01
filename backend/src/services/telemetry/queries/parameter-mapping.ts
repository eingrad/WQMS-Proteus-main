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
