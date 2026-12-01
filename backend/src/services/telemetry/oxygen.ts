/**
 * Dissolved oxygen (DO, mg/L) from the Proteus optical oxygen sensor (HDO).
 *
 * An optical DO sensor measures oxygen saturation (% of air saturation) and
 * converts it to mg/L using temperature and a salinity setting. The Proteus is
 * configured for salinity 0, so its "HDO mg/l" assumes fresh water; seawater
 * holds less oxygen, so at a seawater site that value reads ~17–20% high.
 * The saturation itself doesn't depend on the salinity setting, so the app
 * recomputes mg/L from it with the site salinity:
 *
 *   DO (mg/L) = HDO %Sat / 100 × oxygen solubility(T, S)
 *
 * Solubility at 1 atm: Benson & Krause (1984), as given in APHA Standard
 * Methods 4500-O and USGS guidance:
 *
 *   ln C = −139.34411 + 1.575701e5/T − 6.642308e7/T² + 1.243800e10/T³
 *          − 8.621949e11/T⁴ − S·(0.017674 − 10.754/T + 2140.7/T²)
 *
 * T in kelvin, S salinity in ‰, C in mg/L. With S = 0 this reproduces the
 * Proteus's own freshwater mg/L ↔ %Sat conversion.
 *
 * The raw HDO mg/L is stored unchanged (for audit); DO holds the corrected
 * value used everywhere else.
 */
import { getSiteSalinityPpt } from "./site-salinity";

/** Oxygen solubility (mg/L) in water at T (°C) and salinity S (‰), 1 atm. */
export const oxygenSolubilityMgL = (tempC: number, salinityPpt = 0): number => {
  const T = tempC + 273.15;
  const lnC =
    -139.34411 +
    1.575701e5 / T -
    6.642308e7 / T ** 2 +
    1.2438e10 / T ** 3 -
    8.621949e11 / T ** 4 -
    salinityPpt * (0.017674 - 10.754 / T + 2140.7 / T ** 2);
  return Math.exp(lnC);
};

/** DO (mg/L) from oxygen saturation (%) at T (°C) and salinity S (‰). */
export const dissolvedOxygenFromSaturation = (
  saturationPct: number,
  tempC: number,
  salinityPpt = 0,
): number => (saturationPct / 100) * oxygenSolubilityMgL(tempC, salinityPpt);

const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/**
 * Add DO to a set of readings (keyed by parameter name) when it was not
 * measured directly but the HDO sensor's values and temperature are present.
 * Uses HDO %Sat; if only HDO mg/L is present, its saturation is recovered
 * first (the probe converted it with salinity 0). A directly measured `do` is
 * always kept as-is. Rounded to the column's 3 decimal places.
 */
export const withDerivedDissolvedOxygen = (
  readings: Record<string, number>,
): Record<string, number> => {
  if (isNum(readings.do)) return readings;
  const { HDOpercent, HDO, temperature } = readings;
  if (!isNum(temperature)) return readings;

  let saturationPct: number;
  if (isNum(HDOpercent)) {
    saturationPct = HDOpercent;
  } else if (isNum(HDO)) {
    saturationPct = (HDO / oxygenSolubilityMgL(temperature, 0)) * 100;
  } else {
    return readings;
  }

  const dox = dissolvedOxygenFromSaturation(
    saturationPct,
    temperature,
    getSiteSalinityPpt(),
  );
  return { ...readings, do: Math.round(dox * 1000) / 1000 };
};
