/**
 * MQTT messages → readings: the Raspberry Pi telemetry format and the legacy
 * channelId format. Modules that would connect to Redis, the database or send
 * notifications are replaced, so the parser is tested on its own.
 */
jest.mock("../src/services/redis.service", () => ({ __esModule: true, default: {} }));
jest.mock("../src/config/database", () => ({ __esModule: true, default: {} }));
jest.mock("../src/services/telemetry/operations/crud", () => ({}));
jest.mock("../src/services/calibration.service", () => ({}));
jest.mock("../src/services/alert-evaluation.service", () => ({}));
jest.mock("../src/services/notification.service", () => ({}));
jest.mock("../src/services/maintenance.service", () => ({}));
jest.mock("../src/config/logger", () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { normalizeMessage } from "../src/services/mqtt.service";

const TOPIC = "eetsb/sea-site01/proteus01/telemetry";

const piMessage = (overrides: Record<string, unknown> = {}) => ({
  ts: "2026-11-05T09:20:00Z",
  seq: 10452,
  device: "proteus01",
  data: {
    temp_c: 29.62,
    turb_ntu: 0.33,
    tryp_tc: 67.86,
    cdom_tc: 135.29,
    ph: 8.05,
    orp_mv: 236.5,
    nh4_mgl_n: 0.12,
    ph_mv: -40.1,
    hdo_sat_pct: 75.1,
    hdo_mgl: 5.7,
    cdom_ugl: 98.3,
    tryp_ppb: 10.9,
    p15: -1.0, // not a reading the app uses
  },
  status: { time_valid: true },
  ...overrides,
});

describe("Raspberry Pi telemetry", () => {
  test("maps the Pi's field names to parameters", () => {
    const out = normalizeMessage(TOPIC, piMessage());
    expect(out).toEqual({
      identifier: "proteus01",
      timestamp: "2026-11-05T09:20:00Z",
      readings: {
        temperature: 29.62,
        turbidity: 0.33,
        TRYP: 67.86,
        CDOMtemperature: 135.29,
        ph: 8.05,
        ORP: 236.5,
        nh4: 0.12,
        pHmV: -40.1,
        HDOpercent: 75.1,
        HDO: 5.7,
        CDOM: 98.3,
        TRYPppb: 10.9,
      },
    });
  });

  test("ignores unknown fields and values that aren't finite numbers", () => {
    const out = normalizeMessage(
      TOPIC,
      piMessage({ data: { ph: 8.0, temp_c: "29.6", turb_ntu: null, orp_mv: Infinity, extra: 1 } }),
    );
    expect(out?.readings).toEqual({ ph: 8.0 });
  });

  test("rejects a payload whose device doesn't match the topic", () => {
    expect(normalizeMessage("eetsb/sea-site01/proteus02/telemetry", piMessage())).toBeNull();
  });

  test("rejects a message with no usable readings", () => {
    expect(normalizeMessage(TOPIC, piMessage({ data: { p15: 1 } }))).toBeNull();
  });

  test("uses the receive minute when the Pi's clock isn't valid", () => {
    const before = Date.now();
    const out = normalizeMessage(TOPIC, piMessage({ status: { time_valid: false } }));
    const ts = Date.parse(out!.timestamp);
    expect(new Date(ts).getUTCSeconds()).toBe(0);
    expect(ts).toBeLessThanOrEqual(Date.now());
    expect(ts).toBeGreaterThan(before - 60_000);
  });
});

describe("legacy channelId format", () => {
  test("maps channel numbers to parameters", () => {
    const out = normalizeMessage("sensors/legacy", {
      identifier: "logger-1",
      timestamp: "2026-04-26T13:20:00Z",
      values: [
        { channelId: 1, value: 7.4 },
        { channelId: 7, value: 28.5 },
        { channelId: 999, value: 1 },
      ],
    });
    expect(out).toEqual({
      identifier: "logger-1",
      timestamp: "2026-04-26T13:20:00Z",
      readings: { ph: 7.4, temperature: 28.5 },
    });
  });

  test.each([null, {}, { identifier: "x", timestamp: "t", values: [] }, "text"])(
    "rejects %p",
    (message) => {
      expect(normalizeMessage("sensors/legacy", message)).toBeNull();
    },
  );
});
