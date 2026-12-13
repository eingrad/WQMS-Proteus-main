import {
  PARAMETER_LABELS,
  PARAMETER_UNITS,
} from "../telemetry/queries/parameter-mapping";

/**
 * The parameters third parties can read: the Malaysia NWQS set the web app
 * shows (DISPLAY_PARAMETERS in src/data/constants.ts, apart from WQI). They are
 * listed here on purpose rather than taken from the app's own lists, so a
 * parameter added to the app later is not published until it is added here.
 * The hidden Proteus channels (depth, ORP, turbidity, TRYP, CDOM, ...) stay
 * private.
 *
 * These seven are also exactly the WQI's inputs (wqi.ts). The API gives the
 * WQI with averages only.
 */
export const PUBLIC_PARAMETERS = [
  "ph",
  "do",
  "nh3n",
  "cod",
  "bod",
  "tss",
  "temperature",
] as const;

export type PublicParameter = (typeof PUBLIC_PARAMETERS)[number];

/** The WQI's code in the averages endpoint. */
export const WQI = "wqi";

/** The TelemetryProcessed field that holds each parameter. */
export const READING_FIELDS = {
  ph: "phValue",
  do: "doValue",
  nh3n: "nh3nValue",
  cod: "codValue",
  bod: "bodValue",
  tss: "tssValue",
  temperature: "tempValue",
} as const satisfies Record<PublicParameter, string>;

/** GET /parameters: what can be read, with display names and units. */
export const parameterCatalog = () => [
  ...PUBLIC_PARAMETERS.map((code) => ({
    code,
    name: PARAMETER_LABELS[code],
    unit: PARAMETER_UNITS[code],
    availableIn: ["readings", "averages"],
  })),
  {
    code: WQI,
    name: "Water Quality Index (DOE Malaysia)",
    unit: null,
    availableIn: ["averages"],
  },
];
