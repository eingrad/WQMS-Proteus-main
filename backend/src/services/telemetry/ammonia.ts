/**
 * Ammoniacal nitrogen (NH₃-N) from an ammonium-N reading.
 *
 * The Proteus probe reports "NH4 mg/L-N": ammonium ion only (NH₄⁺), measured
 * by ion-selective electrode and expressed as nitrogen. NWQS / DOE "NH₃-N"
 * (ammoniacal nitrogen) is the TOTAL of ammonium plus free ammonia (NH₃),
 * also as nitrogen. The two forms are in a pH- and temperature-dependent
 * equilibrium, so the total is recovered from the ammonium reading:
 *
 *   free/ammonium ratio = 10^(pH − pKa)
 *   NH₃-N (total)       = NH₄⁺-N × (1 + 10^(pH − pKa))
 *
 * pKa for fresh or saline water, from Florida DEP SOP "Calculation of
 * Un-ionized Ammonia" (Revision 2, 2001), Appendix III, eqs. (A) and (B),
 * which correct errors in Spotte & Adams (1983); after Thurston, Khoo et al.
 * (1977) and Whitfield (1974):
 *
 *   pKa = 0.0901821 + 2729.92 / (T + 273.15) + (0.1552 − 0.0003142·T) · I
 *   I   = 19.9273·S / (1000 − 1.005109·S)        (molal ionic strength)
 *
 * T in °C, S = salinity in ‰ (ppt). With S = 0 this is the freshwater
 * Emerson et al. (1975) equation. The SOP states the saline relation for
 * S 5–35 ‰, T 5–35 °C and pH 7.8–8.3. Outside that pH range the result is
 * still well behaved: below about pH 7 free ammonia is under 1% of the total,
 * so the correction is negligible.
 *
 * Both forms are expressed as N, so no molecular-weight conversion applies.
 */
import { getSiteSalinityPpt } from "./site-salinity";

/** Molal ionic strength of seawater from salinity S (‰). */
export const ionicStrengthFromSalinity = (salinityPpt: number): number =>
  (19.9273 * salinityPpt) / (1000 - 1.005109 * salinityPpt);

/** pKa of the ammonium ion at temperature T (°C) and salinity S (‰). */
export const ammoniumPKa = (tempC: number, salinityPpt = 0): number =>
  0.0901821 +
  2729.92 / (tempC + 273.15) +
  (0.1552 - 0.0003142 * tempC) * ionicStrengthFromSalinity(salinityPpt);

/** Fraction (0–1) of total ammonia present as free, un-ionized NH₃. */
export const freeAmmoniaFraction = (
  pH: number,
  tempC: number,
  salinityPpt = 0,
): number => 1 / (10 ** (ammoniumPKa(tempC, salinityPpt) - pH) + 1);

/** Total ammoniacal nitrogen (NH₃-N, mg/L as N) from ammonium-N (mg/L as N). */
export const ammoniacalNitrogenFromAmmoniumN = (
  ammoniumN: number,
  pH: number,
  tempC: number,
  salinityPpt = 0,
): number => ammoniumN * (1 + 10 ** (pH - ammoniumPKa(tempC, salinityPpt)));

const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/**
 * Add NH₃-N to a set of readings (keyed by parameter name) when it was not
 * measured directly but ammonium-N, pH and temperature are all present.
 * A directly measured `nh3n` is always kept as-is. Rounded to the column's
 * 4 decimal places.
 */
export const withDerivedAmmoniacalNitrogen = (
  readings: Record<string, number>,
): Record<string, number> => {
  if (isNum(readings.nh3n)) return readings;
  const { nh4, ph, temperature } = readings;
  if (!isNum(nh4) || !isNum(ph) || !isNum(temperature)) return readings;
  const nh3n = ammoniacalNitrogenFromAmmoniumN(
    nh4,
    ph,
    temperature,
    getSiteSalinityPpt(),
  );
  return { ...readings, nh3n: Math.round(nh3n * 10000) / 10000 };
};
