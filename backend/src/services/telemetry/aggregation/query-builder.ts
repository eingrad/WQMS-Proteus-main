import { getParameterColumn } from "../queries/parameter-mapping";
import { notInOfflinePeriodSql } from "../../offline-periods.service";
import { getDataQualityThresholds } from "./data-quality";
import { expectedReadingsForInterval } from "./parameter-cadence";

/**
 * Share of the expected readings a period needs to count as valid
 * (DOE Malaysia 75% data-capture rule): 45 of 60 readings for an hour,
 * 6 of 8 hours for an 8-hour average, 18 of 24 hours for a 24-hour one.
 */
const VALID_FRACTION = 0.75;

/** Rolling-window length, in hours, for each moving-average interval. */
export const MOVING_AVERAGE_HOURS: Record<string, number> = {
  "8h_ma": 8,
  "24h_ma": 24,
};

/**
 * SQL fragment that detects maintenance for a specific parameter at the
 * current `tp` row. A reading counts as in-maintenance if either:
 *
 *   1. It overlaps a logged maintenance window in `maintenance_log`
 *      (whole-device, all parameters), OR
 *   2. There's a `validation_status` row for this exact telemetry record
 *      and parameter with status = 'maintenance' (human-flagged from the
 *      Data Validation page).
 *
 * `param` is whitelisted by getParameterColumn before this function is
 * called, so the literal interpolation is safe from injection.
 */
const maintenanceFilterFor = (param: string): string => `
  EXISTS (
    SELECT 1 FROM maintenance_log m
    WHERE m.device_id = tp.device_id
      AND m.deleted_at IS NULL
      AND tp.observed_at >= m.start_time
      AND tp.observed_at <= m.end_time
  )
  OR EXISTS (
    SELECT 1 FROM validation_status vs
    WHERE vs.record_id = tp.record_id
      AND vs.parameter = '${param}'
      AND vs.status = 'maintenance'
  )
`;

/** Device-wide maintenance minutes and reason for the rows of a bucket. */
const MAINTENANCE_MINUTES_SQL = `
  COUNT(*) FILTER (
    WHERE EXISTS (
      SELECT 1 FROM maintenance_log m
      WHERE m.device_id = tp.device_id
        AND m.deleted_at IS NULL
        AND tp.observed_at >= m.start_time
        AND tp.observed_at <= m.end_time
    )
  )`;
const MAINTENANCE_REASON_SQL = `
  MAX((
    SELECT m.reason FROM maintenance_log m
    WHERE m.device_id = tp.device_id
      AND m.deleted_at IS NULL
      AND tp.observed_at >= m.start_time
      AND tp.observed_at <= m.end_time
    ORDER BY m.start_time DESC
    LIMIT 1
  ))`;

/**
 * Extra WHERE/ON condition that leaves out readings inside the station's
 * offline periods (offline-periods.service.ts), for every viewer but the
 * admin role. Empty when nothing is to be hidden, so the SQL is unchanged.
 */
const offlineFilter = (hideOfflinePeriods: boolean | undefined): string =>
  hideOfflinePeriods ? `AND ${notInOfflinePeriodSql("tp")}` : "";

/**
 * Parameters that map to a real column, paired with that column.
 * Unknown names are dropped here, which is what keeps the raw-SQL
 * interpolation below safe.
 */
const knownParams = (paramList: string[]): { p: string; col: string }[] =>
  paramList.flatMap((p) => {
    const col = getParameterColumn(p);
    return col ? [{ p, col }] : [];
  });

/**
 * Column names and output aliases are double-quoted: several parameters are
 * mixed-case (pHmV, TRYP, HDOpercent, ...) and Postgres lower-cases unquoted
 * identifiers, which would both miss the column and return the alias as e.g.
 * "tryp_avg" instead of "TRYP_avg". All-lowercase names are unaffected.
 */

/** Append a separating comma only when there are columns to separate. */
const withTrailingComma = (columns: string): string =>
  columns.trim() ? `${columns},` : "";

/**
 * Bucket-quality label from the number of readings in the bucket:
 * complete = all expected readings, partial = at least 75% (still valid),
 * insufficient = below 75% (not a valid average).
 */
const dataQualityCase = (
  countExpr: string,
  expected: number,
  required: number,
): string => `
  CASE
    WHEN ${countExpr} >= ${expected} THEN 'complete'
    WHEN ${countExpr} >= ${required} THEN 'partial'
    ELSE 'insufficient'
  END`;

/**
 * Time-bucket expression for a regular (non-moving) interval.
 *
 * - "24h": Malaysian calendar days (midnight to midnight, Asia/Kuala_Lumpur),
 *   so dashboard/analytics daily averages cover the same day as the reports'
 *   "1d" buckets. Returned as a real instant (2026-11-19T16:00Z is
 *   20 Nov 00:00 in Malaysia).
 * - "1d": also Malaysian days, but returned as local wall-clock time
 *   (timestamp without time zone); the report service relies on that
 *   representation for its date labels.
 * - Everything else is bucketed on UTC boundaries. Malaysia is UTC+8, so
 *   30-minute, hourly and 8-hour boundaries already line up with local time.
 */
const timeBucketExpressionFor = (interval: string): string => {
  if (interval === "24h") {
    return `time_bucket($4::interval, tp.observed_at, 'Asia/Kuala_Lumpur')`;
  }
  if (interval === "1d") {
    return `time_bucket($4::interval, tp.observed_at::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur')`;
  }
  return `time_bucket($4::interval, tp.observed_at)`;
};

/**
 * Per-parameter aggregation columns for a regular bucketed query.
 */
export const buildAggregationColumns = (paramList: string[]): string => {
  return knownParams(paramList)
    .map(({ p, col }) => {
      // Per-parameter reading count (non-null values in the bucket).
      // Used downstream to compute per-parameter availability % against
      // the parameter's native cadence.
      const countCol = `COUNT(tp."${col}") as "${p}_count"`;

      // Per-parameter maintenance count — covers both scheduled
      // maintenance windows AND human-flagged maintenance from the
      // Data Validation page. Lets each parameter be excluded from
      // analytics independently.
      const maintCountCol = `COUNT(*) FILTER (WHERE ${maintenanceFilterFor(p)}) as "${p}_maintenance_count"`;

      return `
          AVG(tp."${col}") as "${p}_avg",
          MIN(tp."${col}") as "${p}_min",
          MAX(tp."${col}") as "${p}_max",
          ${countCol},
          ${maintCountCol}
        `;
    })
    .join(",");
};

/**
 * Build complete regular aggregation query
 * Returns { query, params } for use with $queryRawUnsafe parameterized binding
 * Params: $1=deviceId, $2=startDate, $3=endDate, $4=interval
 * hideOfflinePeriods: leave out readings inside the station's offline periods
 */
export const buildRegularAggregationQuery = (options: {
  deviceId: string;
  startDate: Date;
  endDate: Date;
  interval: string;
  paramList: string[];
  hideOfflinePeriods?: boolean;
}): { query: string; params: any[] } => {
  const { deviceId, startDate, endDate, interval, paramList } = options;
  const hidden = offlineFilter(options.hideOfflinePeriods);
  const thresholds = getDataQualityThresholds(interval);
  // Fallback if thresholds is null
  const expectedPoints = thresholds?.expected ?? 60;
  const requiredPoints = thresholds?.required ?? expectedPoints;
  const aggregationColumns = buildAggregationColumns(paramList);
  const timeBucketExpression = timeBucketExpressionFor(interval);

  const query = `
    WITH time_buckets AS (
      SELECT ${timeBucketExpression} as bucket
      FROM telemetry_processed tp
      WHERE tp.device_id = $1::uuid
        AND tp.observed_at >= $2::timestamptz
        AND tp.observed_at < $3::timestamptz
        ${hidden}
      GROUP BY bucket
    )
    SELECT
      tb.bucket,
      ${withTrailingComma(aggregationColumns)}
      COUNT(*) as count,
      ${MAINTENANCE_MINUTES_SQL} as maintenance_minutes,
      ${MAINTENANCE_REASON_SQL} as maintenance_reason,
      ROUND((COUNT(*)::decimal / ${expectedPoints}) * 100, 1) as data_availability_pct,
      ${dataQualityCase("COUNT(*)", expectedPoints, requiredPoints)} as data_quality
    FROM time_buckets tb
    LEFT JOIN telemetry_processed tp
      ON ${timeBucketExpression} = tb.bucket
      AND tp.device_id = $1::uuid
      AND tp.observed_at >= $2::timestamptz
      AND tp.observed_at < $3::timestamptz
      ${hidden}
    GROUP BY tb.bucket
    ORDER BY tb.bucket DESC
  `;

  return {
    query,
    params: [deviceId, startDate.toISOString(), endDate.toISOString(), interval],
  };
};

/**
 * Build a rolling (moving) average query: "8h_ma" or "24h_ma".
 *
 * Standard definition: one value per hour, equal to the mean of the valid
 * hourly averages over the trailing N hours (the current hour and the N-1
 * before it). An hour is valid for a parameter when it has at least 75% of
 * its expected readings; the rolling value is reported only when at least
 * 75% of the N hours are valid, otherwise it is null.
 *
 * - The window is time-based (RANGE), so gaps in the data shrink the window
 *   instead of silently stretching it over older hours.
 * - Data from N-1 hours before the requested start is read as lead-in, so the
 *   first values in the range have a full window too.
 * - Points are labelled with the start of their latest hour, like regular
 *   hourly buckets (the value at 09:00 covers 02:00–10:00 for 8h_ma).
 *
 * Returns { query, params } for use with $queryRawUnsafe parameterized binding
 * Params: $1=deviceId, $2=lead-in start, $3=endDate, $4=first hour to output
 * hideOfflinePeriods: leave out readings inside the station's offline periods
 */
export const buildMovingAverageQuery = (options: {
  deviceId: string;
  startDate: Date;
  endDate: Date;
  interval: string;
  paramList: string[];
  hideOfflinePeriods?: boolean;
}): { query: string; params: any[] } => {
  const { deviceId, startDate, endDate, interval, paramList } = options;
  const hidden = offlineFilter(options.hideOfflinePeriods);
  const windowHours = MOVING_AVERAGE_HOURS[interval];
  if (!windowHours) {
    throw new Error(`Unsupported moving-average interval: ${interval}`);
  }
  const requiredHours = Math.ceil(windowHours * VALID_FRACTION);
  const thresholds = getDataQualityThresholds(interval);
  const expectedPoints = thresholds?.expected ?? windowHours * 60;
  const requiredPoints =
    thresholds?.required ?? Math.ceil(expectedPoints * VALID_FRACTION);

  const HOUR_MS = 60 * 60 * 1000;
  const outputStart = new Date(Math.floor(startDate.getTime() / HOUR_MS) * HOUR_MS);
  const leadInStart = new Date(outputStart.getTime() - (windowHours - 1) * HOUR_MS);

  const params = knownParams(paramList);

  // Step 1: one row per hour with that hour's per-parameter aggregates.
  const hourlyColumns = params
    .map(
      ({ p, col }) => `
        AVG(tp."${col}") as "${p}_h_avg",
        MIN(tp."${col}") as "${p}_h_min",
        MAX(tp."${col}") as "${p}_h_max",
        COUNT(tp."${col}") as "${p}_h_count",
        COUNT(*) FILTER (WHERE ${maintenanceFilterFor(p)}) as "${p}_h_maintenance_count"`,
    )
    .join(",");

  // Step 2: trailing N-hour window over the valid hours.
  const rollingColumns = params
    .map(({ p }) => {
      const minReadings = Math.ceil(
        expectedReadingsForInterval(p, 3600) * VALID_FRACTION,
      );
      const validHour = `"${p}_h_count" >= ${minReadings}`;
      const validHours = `COUNT(*) FILTER (WHERE ${validHour}) OVER w`;
      const ifEnough = (expr: string) =>
        `CASE WHEN ${validHours} >= ${requiredHours} THEN ${expr} END`;
      return `
        ${ifEnough(`AVG("${p}_h_avg") FILTER (WHERE ${validHour}) OVER w`)} as "${p}_avg",
        ${ifEnough(`MIN("${p}_h_min") FILTER (WHERE ${validHour}) OVER w`)} as "${p}_min",
        ${ifEnough(`MAX("${p}_h_max") FILTER (WHERE ${validHour}) OVER w`)} as "${p}_max",
        (SUM("${p}_h_count") OVER w)::bigint as "${p}_count",
        ${validHours} as "${p}_valid_hours",
        (SUM("${p}_h_maintenance_count") OVER w)::bigint as "${p}_maintenance_count"`;
    })
    .join(",");

  const query = `
    WITH hourly AS (
      SELECT
        time_bucket('1 hour', tp.observed_at) as bucket,
        ${withTrailingComma(hourlyColumns)}
        COUNT(*) as h_count,
        ${MAINTENANCE_MINUTES_SQL} as h_maintenance_minutes,
        ${MAINTENANCE_REASON_SQL} as h_maintenance_reason
      FROM telemetry_processed tp
      WHERE tp.device_id = $1::uuid
        AND tp.observed_at >= $2::timestamptz
        AND tp.observed_at < $3::timestamptz
        ${hidden}
      GROUP BY 1
    ),
    rolling AS (
      SELECT
        bucket,
        ${withTrailingComma(rollingColumns)}
        (SUM(h_count) OVER w)::bigint as count,
        (SUM(h_maintenance_minutes) OVER w)::bigint as maintenance_minutes,
        MAX(h_maintenance_reason) OVER w as maintenance_reason
      FROM hourly
      WINDOW w AS (
        ORDER BY bucket
        RANGE BETWEEN INTERVAL '${windowHours - 1} hours' PRECEDING AND CURRENT ROW
      )
    )
    SELECT
      rolling.*,
      ROUND((count::decimal / ${expectedPoints}) * 100, 1) as data_availability_pct,
      ${dataQualityCase("count", expectedPoints, requiredPoints)} as data_quality
    FROM rolling
    WHERE bucket >= $4::timestamptz
    ORDER BY bucket DESC
  `;

  return {
    query,
    params: [
      deviceId,
      leadInStart.toISOString(),
      endDate.toISOString(),
      outputStart.toISOString(),
    ],
  };
};
