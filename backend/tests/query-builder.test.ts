/**
 * SQL for averaged and moving-average time series. Column names come only
 * from the parameter whitelist; values are passed as bind parameters.
 */
import {
  buildAggregationColumns,
  buildMovingAverageQuery,
  MOVING_AVERAGE_HOURS,
} from "../src/services/telemetry/aggregation/query-builder";

const INJECTION = 'ph"; DROP TABLE users;--';

test("aggregation columns quote whitelisted columns and drop unknown names", () => {
  const sql = buildAggregationColumns(["ph", "pHmV", INJECTION]);
  expect(sql).toContain('AVG(tp."ph_value") as "ph_avg"');
  expect(sql).toContain('AVG(tp."pHmV_value") as "pHmV_avg"');
  expect(sql).not.toContain("DROP TABLE");
});

describe("buildMovingAverageQuery", () => {
  const build = (interval: string) =>
    buildMovingAverageQuery({
      deviceId: "device-uuid",
      startDate: new Date("2026-11-02T00:30:00Z"),
      endDate: new Date("2026-11-03T00:00:00Z"),
      interval,
      paramList: ["ph", INJECTION],
    });

  test("8h_ma: bind parameters and a 7-hour lead-in before the first output hour", () => {
    const { query, params } = build("8h_ma");
    expect(params[0]).toBe("device-uuid");
    expect(params[3]).toBe("2026-11-02T00:00:00.000Z"); // first output hour
    expect(params[1]).toBe("2026-11-01T17:00:00.000Z"); // 7 h earlier
    expect(params[2]).toBe("2026-11-03T00:00:00.000Z");
    expect(query).toContain('"ph_value"');
    expect(query).not.toContain("DROP TABLE");
    expect(query).not.toContain("device-uuid"); // values are bound, not inlined
  });

  test("24h_ma uses a 23-hour lead-in", () => {
    const { params } = build("24h_ma");
    expect(params[1]).toBe("2026-11-01T01:00:00.000Z");
    expect(MOVING_AVERAGE_HOURS["24h_ma"]).toBe(24);
  });

  test("rejects intervals that aren't moving averages", () => {
    expect(() => build("1h")).toThrow("Unsupported moving-average interval");
  });
});
