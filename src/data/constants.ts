// src/data/constants.ts
import { useMemo } from "react";
import { useUnits } from "../context/UnitContext";

// Device list
export const DEVICES = [{ id: "PRG01", name: "Pengerang" }];

export interface Parameter {
  key: string;
  label: string;
  unit: string;
  /** Shorter label for narrow places such as table headers. */
  short?: string;
}

// Water quality measurement parameters (Malaysia NWQS core set, then the
// other Proteus channels). Every stored parameter, used to name and format
// values (e.g. older alerts); the pages show DISPLAY_PARAMETERS below.
export const PARAMETERS: Parameter[] = [
  { key: "wqi", label: "WQI", unit: "" }, // Water Quality Index (dimensionless, 0–100)
  { key: "ph", label: "pH", unit: "pH" },
  { key: "do", label: "Dissolved Oxygen", unit: "mg/L", short: "DO" }, // from HDO %Sat at site salinity
  { key: "nh3n", label: "NH₃-N", unit: "mg/L" }, // from NH4, pH and temperature
  { key: "cod", label: "COD", unit: "mg/L" },
  { key: "bod", label: "BOD", unit: "mg/L" },
  { key: "tss", label: "TSS", unit: "mg/L" },
  { key: "temperature", label: "Temperature", unit: "°C" },
  { key: "depth", label: "Depth", unit: "m" },
  // Proteus channels, labelled as on the Proteus Manager screen
  { key: "pHmV", label: "pH mV", unit: "mV" },
  { key: "ORP", label: "ORP", unit: "mV" },
  { key: "turbidity", label: "Turbidity", unit: "NTU" },
  { key: "nh4", label: "NH4", unit: "mg/L-N" },
  { key: "HDO", label: "HDO", unit: "mg/L" }, // probe's own value, fresh-water basis
  { key: "HDOpercent", label: "HDO %Sat", unit: "%" },
  { key: "TRYP", label: "TRYP TempCorr", unit: "ppb" },
  { key: "TRYPppb", label: "TRYP", unit: "ppb" },
  { key: "CDOM", label: "CDOM", unit: "µg/L" },
  { key: "CDOMtemperature", label: "CDOM TempCorr", unit: "µg/L" }, // key is historical
];

/**
 * Parameters hidden throughout the web app: depth, and the Proteus channels
 * after it. Their readings are still stored; the channels still feed DO (from
 * HDO %Sat) and NH₃-N (from NH4). Reports leave out the same set (backend:
 * parameter-mapping.ts, HIDDEN_PARAMETERS).
 */
const HIDDEN_FROM_DISPLAY = new Set([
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

/**
 * Parameters shown in the app: dashboard (live panel, chart picker, table),
 * Analytics, the station panel and the alert-threshold form.
 */
export const DISPLAY_PARAMETERS: Parameter[] = PARAMETERS.filter(
  (p) => !HIDDEN_FROM_DISPLAY.has(p.key),
);

/**
 * Hook that returns PARAMETERS with dynamic units from user preferences.
 * Use this in components that display units to the user.
 */
export function useParametersWithUnits() {
  const { getUnit } = useUnits();

  return useMemo(
    () =>
      PARAMETERS.map((p) => ({
        ...p,
        unit: getUnit(p.key),
      })),
    [getUnit],
  );
}

// Malaysia NWQS water quality class labels
export const WQ_CLASSES = ["Class I", "Class II", "Class IIA", "Class IIB", "Class III", "Class IV", "Class V"] as const;
export type WQClass = (typeof WQ_CLASSES)[number];
