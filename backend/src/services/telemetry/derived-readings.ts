/**
 * Values the app calculates from the Proteus readings rather than receiving
 * directly. Applied once, at ingestion (MQTT and REST), so storage, alerts,
 * the realtime cache, charts and reports all see the same numbers. Each
 * derivation keeps a directly measured value if one is ever sent.
 *
 *   do   ← HDO %Sat + temperature + site salinity   (see oxygen.ts)
 *   nh3n ← NH4 mg/L-N + pH + temperature + salinity  (see ammonia.ts)
 */
import { withDerivedAmmoniacalNitrogen } from "./ammonia";
import { withDerivedDissolvedOxygen } from "./oxygen";

export const withDerivedReadings = (
  readings: Record<string, number>,
): Record<string, number> =>
  withDerivedAmmoniacalNitrogen(withDerivedDissolvedOxygen(readings));
