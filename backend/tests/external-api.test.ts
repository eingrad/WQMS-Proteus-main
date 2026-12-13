/**
 * Third-party data API (/api/external/v1): keys, query checks and response
 * formatting. No database; the routes are tested with a mocked one in
 * external-api-routes.test.ts.
 */
import crypto from "crypto";
import { Prisma } from "@prisma/client";
import {
  apiKeyPrefix,
  generateApiKey,
  hashApiKey,
  isWellFormedApiKey,
} from "../src/utils/api-key";
import {
  PUBLIC_PARAMETERS,
  READING_FIELDS,
  parameterCatalog,
} from "../src/services/external-api/parameters";
import {
  HIDDEN_PARAMETERS,
  PARAMETER_DB_MAP,
} from "../src/services/telemetry/queries/parameter-mapping";
import { computeWQI } from "../src/services/telemetry/wqi";
import {
  QueryValidationError,
  averagesQuerySchema,
  decodeCursor,
  encodeCursor,
  latestQuerySchema,
  parseQuery,
  parseTimestamp,
  readingsQuerySchema,
} from "../src/services/external-api/query";
import {
  formatAveragePeriod,
  formatReading,
  formatStation,
  toNumber,
} from "../src/services/external-api/format";

/** The QueryValidationError a query raises (fails the test if none). */
const queryError = (schema: Parameters<typeof parseQuery>[0], query: object) => {
  try {
    parseQuery(schema, query);
  } catch (e) {
    expect(e).toBeInstanceOf(QueryValidationError);
    return e as QueryValidationError;
  }
  throw new Error("expected the query to be refused");
};

describe("API keys", () => {
  test("a key is wqms_ and 43 letters or digits", () => {
    const key = generateApiKey();
    expect(key).toMatch(/^wqms_[A-Za-z0-9]{43}$/);
    expect(isWellFormedApiKey(key)).toBe(true);
  });

  test("keys are random", () => {
    const keys = new Set(Array.from({ length: 200 }, generateApiKey));
    expect(keys.size).toBe(200);
  });

  test("what is stored is the key's plain SHA-256, in hex", () => {
    const key = generateApiKey();
    const expected = crypto.createHash("sha256").update(key).digest("hex");
    expect(hashApiKey(key)).toBe(expected);
    expect(hashApiKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(generateApiKey())).not.toBe(expected);
  });

  test("the prefix kept for lists and logs is the key's first 12 characters", () => {
    const key = generateApiKey();
    expect(apiKeyPrefix(key)).toBe(key.slice(0, 12));
  });

  test.each([
    "",
    "wqms_",
    "wqms_tooShort",
    `WQMS_${"a".repeat(43)}`,
    `wqms_${"a".repeat(42)}-`,
    `wqms_${"a".repeat(43)} `,
    `wqms_${"a".repeat(44)}`,
    "eyJhbGciOiJIUzI1NiJ9.e30.abc",
  ])("rejects malformed key %p", (value) => {
    expect(isWellFormedApiKey(value)).toBe(false);
  });
});

describe("published parameters", () => {
  test("are real parameters the web app shows", () => {
    for (const p of PUBLIC_PARAMETERS) {
      expect(PARAMETER_DB_MAP[p]).toBeDefined();
      expect(HIDDEN_PARAMETERS.has(p)).toBe(false);
    }
  });

  test("are read from the same columns as everywhere else", () => {
    const model = Prisma.dmmf.datamodel.models.find(
      (m) => m.name === "TelemetryProcessed",
    )!;
    for (const p of PUBLIC_PARAMETERS) {
      const field = model.fields.find((f) => f.name === READING_FIELDS[p]);
      expect(field?.dbName).toBe(PARAMETER_DB_MAP[p]);
    }
  });

  test("are exactly the WQI's inputs", () => {
    const inputs = { ph: 7, do: 7, nh3n: 0.1, cod: 10, bod: 1, tss: 20, temperature: 28 };
    expect(computeWQI(inputs)).not.toBeNull();
    for (const p of PUBLIC_PARAMETERS) {
      expect(computeWQI({ ...inputs, [p]: null })).toBeNull();
    }
    expect(Object.keys(inputs).sort()).toEqual([...PUBLIC_PARAMETERS].sort());
  });

  test("the catalogue lists them, then the WQI for averages only", () => {
    const catalog = parameterCatalog();
    expect(catalog.map((p) => p.code)).toEqual([...PUBLIC_PARAMETERS, "wqi"]);
    expect(catalog.find((p) => p.code === "wqi")!.availableIn).toEqual(["averages"]);
    expect(catalog.find((p) => p.code === "do")).toEqual({
      code: "do",
      name: "Dissolved Oxygen",
      unit: "mg/L",
      availableIn: ["readings", "averages"],
    });
  });
});

describe("parseTimestamp", () => {
  test.each([
    ["2026-12-01T00:00:00Z", "2026-12-01T00:00:00.000Z"],
    ["2026-12-01T08:00:00+08:00", "2026-12-01T00:00:00.000Z"],
    ["2026-12-01T08:00+08:00", "2026-12-01T00:00:00.000Z"],
    ["2026-12-01T08:00:00.5+08:00", "2026-12-01T00:00:00.500Z"],
    ["2026-12-01T08:00:00.123456+08:00", "2026-12-01T00:00:00.123Z"],
    ["2026-12-01T00:00:00-05:00", "2026-12-01T05:00:00.000Z"],
    ["2026-11-30t16:00:00z", "2026-11-30T16:00:00.000Z"],
    // "+" not encoded as %2B in the URL arrives as a space
    ["2026-12-01T08:00:00 08:00", "2026-12-01T00:00:00.000Z"],
    ["2028-02-29T00:00:00Z", "2028-02-29T00:00:00.000Z"],
  ])("reads %p", (raw, iso) => {
    expect(parseTimestamp(raw)?.toISOString()).toBe(iso);
  });

  test.each([
    "2026-12-01", // no time
    "2026-12-01T08:00:00", // no time zone
    "2026-12-01 08:00:00Z", // space instead of T
    "2026-02-30T00:00:00Z", // no such day
    "2027-02-29T00:00:00Z", // not a leap year
    "2026-12-01T24:00:00Z",
    "2026-12-01T08:60:00Z",
    "2026-12-01T08:00:00+0800",
    "2026-12-01T08:00:00+15:00",
    "1969-12-31T00:00:00Z",
    "yesterday",
    "",
  ])("refuses %p", (raw) => {
    expect(parseTimestamp(raw)).toBeNull();
  });
});

describe("readings query", () => {
  const range = { from: "2026-12-01T00:00:00+08:00", to: "2026-12-02T00:00:00+08:00" };

  test("defaults: every parameter, pages of 1000, first page", () => {
    const q = parseQuery(readingsQuerySchema, range);
    expect(q.from.toISOString()).toBe("2026-11-30T16:00:00.000Z");
    expect(q.to.toISOString()).toBe("2026-12-01T16:00:00.000Z");
    expect(q.parameters).toEqual([...PUBLIC_PARAMETERS]);
    expect(q.limit).toBe(1000);
    expect(q.cursor).toBeUndefined();
  });

  test("parameters come back in the API's order, without repeats", () => {
    const q = parseQuery(readingsQuerySchema, { ...range, parameters: "DO, ph,do" });
    expect(q.parameters).toEqual(["ph", "do"]);
  });

  test.each(["depth", "wqi", "ph,turbidity", ""])(
    "refuses parameters=%p",
    (parameters) => {
      const e = queryError(readingsQuerySchema, { ...range, parameters });
      expect(e.details[0].field).toBe("parameters");
      expect(e.message).toMatch(/use any of ph, do, nh3n, cod, bod, tss, temperature/);
    },
  );

  test.each(["0", "1001", "abc", "5.5", "-1"])("refuses limit=%p", (limit) => {
    expect(queryError(readingsQuerySchema, { ...range, limit }).details).toEqual([
      { field: "limit", message: "must be a whole number from 1 to 1000" },
    ]);
  });

  test("accepts limit 1 to 1000", () => {
    expect(parseQuery(readingsQuerySchema, { ...range, limit: "1" }).limit).toBe(1);
    expect(parseQuery(readingsQuerySchema, { ...range, limit: "1000" }).limit).toBe(1000);
  });

  test("from and to are required, and from must come first", () => {
    expect(queryError(readingsQuerySchema, {}).message).toBe(
      "from: is required; to: is required",
    );
    expect(
      queryError(readingsQuerySchema, { from: range.to, to: range.from }).details,
    ).toEqual([{ field: "to", message: "must be later than from" }]);
  });

  test("a time without a time zone is refused with an example", () => {
    const e = queryError(readingsQuerySchema, { ...range, from: "2026-12-01T00:00:00" });
    expect(e.details[0].field).toBe("from");
    expect(e.details[0].message).toMatch(/with a time zone, e\.g\. 2026-12-01T00:00:00\+08:00/);
  });

  test("unknown and repeated query parameters are refused", () => {
    expect(queryError(readingsQuerySchema, { ...range, paramaters: "ph" }).message).toBe(
      "query: unknown query parameter paramaters",
    );
    expect(
      queryError(readingsQuerySchema, { ...range, from: [range.from, range.from] }).message,
    ).toBe("from: must be given only once");
  });

  test("a cursor from the API is read back; anything else is refused", () => {
    const cursor = encodeCursor({
      observedAt: new Date("2026-12-01T01:02:00.000Z"),
      recordId: "0b9a6c34-58f3-4c5e-9d1a-2f4e6a8b0c1d",
    });
    expect(parseQuery(readingsQuerySchema, { ...range, cursor }).cursor).toEqual({
      observedAt: new Date("2026-12-01T01:02:00.000Z"),
      recordId: "0b9a6c34-58f3-4c5e-9d1a-2f4e6a8b0c1d",
    });
    expect(queryError(readingsQuerySchema, { ...range, cursor: "nope!" }).details).toEqual([
      { field: "cursor", message: "is not a nextCursor value from this API" },
    ]);
  });
});

describe("latest reading query", () => {
  test("takes only parameters", () => {
    expect(parseQuery(latestQuerySchema, {}).parameters).toEqual([...PUBLIC_PARAMETERS]);
    expect(parseQuery(latestQuerySchema, { parameters: "bod" }).parameters).toEqual(["bod"]);
    expect(queryError(latestQuerySchema, { from: "x" }).message).toMatch(/unknown query parameter from/);
  });
});

describe("averages query", () => {
  const from = "2026-12-01T00:00:00+08:00";

  test("hourly by default, with the WQI among the parameters", () => {
    const q = parseQuery(averagesQuerySchema, { from, to: "2026-12-02T00:00:00+08:00" });
    expect(q.interval).toBe("1h");
    expect(q.parameters).toEqual([...PUBLIC_PARAMETERS, "wqi"]);
    expect(
      parseQuery(averagesQuerySchema, { from, to: "2026-12-02T00:00:00+08:00", parameters: "wqi" })
        .parameters,
    ).toEqual(["wqi"]);
  });

  test("only hourly and daily", () => {
    expect(
      queryError(averagesQuerySchema, { from, to: "2026-12-02T00:00:00+08:00", interval: "8h" })
        .details,
    ).toEqual([{ field: "interval", message: 'must be "1h" (hourly) or "24h" (daily)' }]);
  });

  test("hourly: up to 31 days a request", () => {
    expect(() =>
      parseQuery(averagesQuerySchema, { from, to: "2027-01-01T00:00:00+08:00" }),
    ).not.toThrow();
    expect(
      queryError(averagesQuerySchema, { from, to: "2027-01-01T00:01:00+08:00" }).details,
    ).toEqual([{ field: "to", message: "must be at most 31 days after from for interval 1h" }]);
  });

  test("daily: up to 366 days a request", () => {
    expect(() =>
      parseQuery(averagesQuerySchema, { interval: "24h", from, to: "2027-12-02T00:00:00+08:00" }),
    ).not.toThrow();
    expect(
      queryError(averagesQuerySchema, { interval: "24h", from, to: "2027-12-03T00:00:00+08:00" })
        .details,
    ).toEqual([{ field: "to", message: "must be at most 366 days after from for interval 24h" }]);
  });
});

describe("readings cursor", () => {
  const position = {
    observedAt: new Date("2026-12-01T01:02:00.000Z"),
    recordId: "0b9a6c34-58f3-4c5e-9d1a-2f4e6a8b0c1d",
  };

  test("round-trips, and is safe to put in a URL", () => {
    const cursor = encodeCursor(position);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor)).toEqual(position);
  });

  test.each([
    ["not base64url", "abc+/="],
    ["one part", Buffer.from("2026-12-01T01:02:00.000Z").toString("base64url")],
    ["three parts", Buffer.from(`2026-12-01T01:02:00.000Z|${position.recordId}|x`).toString("base64url")],
    ["bad record ID", Buffer.from("2026-12-01T01:02:00.000Z|abc").toString("base64url")],
    ["bad time", Buffer.from(`2026-12-01|${position.recordId}`).toString("base64url")],
  ])("refuses %s", (_label, cursor) => {
    expect(decodeCursor(cursor)).toBeNull();
  });
});

describe("toNumber", () => {
  test.each([
    [new Prisma.Decimal("7.413"), 7.413],
    [BigInt(60), 60],
    ["12.5", 12.5],
    [3, 3],
    ["", null],
    ["abc", null],
    [NaN, null],
    [null, null],
    [undefined, null],
    [{}, null],
  ])("%p → %p", (value, expected) => {
    expect(toNumber(value)).toBe(expected);
  });
});

test("formatStation gives the public fields only", () => {
  expect(
    formatStation(
      {
        deviceCode: "WQMS-SEA01",
        name: "Sungai Melayu",
        location: "Kampung Sungai Melayu",
        latitude: new Prisma.Decimal("1.43501234"),
        longitude: new Prisma.Decimal("103.62345678"),
        status: "active",
        ...({ id: "internal", mqttIdentifier: "proteus01" } as object),
      },
      new Date("2026-12-13T02:15:00Z"),
    ),
  ).toEqual({
    code: "WQMS-SEA01",
    name: "Sungai Melayu",
    location: "Kampung Sungai Melayu",
    latitude: 1.43501234,
    longitude: 103.62345678,
    status: "active",
    lastReadingAt: "2026-12-13T02:15:00.000Z",
  });
});

describe("formatReading", () => {
  const row = {
    recordId: "0b9a6c34-58f3-4c5e-9d1a-2f4e6a8b0c1d",
    observedAt: new Date("2026-12-13T02:15:00Z"),
    phValue: new Prisma.Decimal("7.41"),
    doValue: new Prisma.Decimal("6.82"),
    nh3nValue: new Prisma.Decimal("0.1234"),
    codValue: new Prisma.Decimal("14.2"),
    bodValue: new Prisma.Decimal("1.9"),
    tssValue: null,
    tempValue: new Prisma.Decimal("29.6"),
    validationStatuses: [] as { parameter: string; status: string }[],
  };

  test("values as numbers, missing ones as null, no flags", () => {
    expect(formatReading(row, PUBLIC_PARAMETERS, [])).toEqual({
      id: "0b9a6c34-58f3-4c5e-9d1a-2f4e6a8b0c1d",
      observedAt: "2026-12-13T02:15:00.000Z",
      values: { ph: 7.41, do: 6.82, nh3n: 0.1234, cod: 14.2, bod: 1.9, tss: null, temperature: 29.6 },
      flags: {},
    });
  });

  test("only the parameters asked for", () => {
    const reading = formatReading(
      { ...row, validationStatuses: [{ parameter: "do", status: "exceeding_range" }] },
      ["ph"],
      [],
    );
    expect(reading.values).toEqual({ ph: 7.41 });
    expect(reading.flags).toEqual({});
  });

  test("flags from validation, except 'valid' and unpublished parameters", () => {
    const reading = formatReading(
      {
        ...row,
        validationStatuses: [
          { parameter: "do", status: "exceeding_range" },
          { parameter: "bod", status: "out_of_range" },
          { parameter: "ph", status: "valid" },
          { parameter: "depth", status: "maintenance" },
        ],
      },
      PUBLIC_PARAMETERS,
      [],
    );
    expect(reading.flags).toEqual({ do: "exceeding_range", bod: "out_of_range" });
  });

  test("in a maintenance window every parameter is 'maintenance' (ends included)", () => {
    const windows = [
      { startTime: new Date("2026-12-13T02:15:00Z"), endTime: new Date("2026-12-13T03:00:00Z") },
    ];
    const reading = formatReading(
      { ...row, validationStatuses: [{ parameter: "do", status: "exceeding_range" }] },
      ["ph", "do"],
      windows,
    );
    expect(reading.flags).toEqual({ ph: "maintenance", do: "maintenance" });

    const after = [
      { startTime: new Date("2026-12-13T02:16:00Z"), endTime: new Date("2026-12-13T03:00:00Z") },
    ];
    expect(formatReading(row, ["ph"], after).flags).toEqual({});
  });
});

describe("formatAveragePeriod", () => {
  /** A getTimeSeriesData row: every parameter complete unless overridden. */
  const periodRow = (bucket: string, perParam = 60, overrides: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = {
      bucket,
      wqi_avg: 88.4,
      wqi_class: "II",
      wqi_status: "Clean",
    };
    PUBLIC_PARAMETERS.forEach((p, i) => {
      row[`${p}_avg`] = 10 + i + 0.123456789;
      row[`${p}_min`] = 9 + i;
      row[`${p}_max`] = 11 + i;
      row[`${p}_count`] = perParam;
      row[`${p}_maintenance_count`] = 0;
    });
    return { ...row, ...overrides };
  };
  const all = [...PUBLIC_PARAMETERS, "wqi"];

  test("a complete hour: valid values, unrounded averages, and the WQI", () => {
    const period = formatAveragePeriod(periodRow("2026-12-13T02:00:00.000Z"), "1h", all);
    expect(period.periodStart).toBe("2026-12-13T02:00:00.000Z");
    expect(period.periodEnd).toBe("2026-12-13T03:00:00.000Z");
    expect(period.date).toBeUndefined();
    expect(period.values.ph).toEqual({
      avg: 10.123456789,
      min: 9,
      max: 11,
      readings: 60,
      capturePct: 100,
      status: "valid",
    });
    expect(period.wqi).toEqual({ value: 88.4, class: "II", status: "Clean" });
  });

  test("75% of the readings is enough, less is not, and then there is no WQI", () => {
    const enough = formatAveragePeriod(
      periodRow("2026-12-13T02:00:00.000Z", 60, { bod_count: 45 }),
      "1h",
      all,
    );
    expect(enough.values.bod).toMatchObject({ readings: 45, capturePct: 75, status: "valid" });
    expect(enough.wqi).not.toBeNull();

    const short = formatAveragePeriod(
      periodRow("2026-12-13T02:00:00.000Z", 60, { bod_count: 44 }),
      "1h",
      all,
    );
    expect(short.values.bod).toMatchObject({
      avg: 14.123456789, // still given: only maintenance withholds values
      readings: 44,
      capturePct: 73.3,
      status: "insufficient_data",
    });
    expect(short.wqi).toBeNull();
  });

  test("maintenance withholds that parameter's values and the WQI", () => {
    const period = formatAveragePeriod(
      periodRow("2026-12-13T02:00:00.000Z", 60, { do_maintenance_count: 3 }),
      "1h",
      all,
    );
    expect(period.values.do).toEqual({
      avg: null,
      min: null,
      max: null,
      readings: 60,
      capturePct: 100,
      status: "maintenance",
    });
    expect(period.values.ph.status).toBe("valid");
    expect(period.wqi).toBeNull();
  });

  test("a day is a Malaysian calendar day, valid from 1080 of 1440 readings", () => {
    const day = formatAveragePeriod(
      periodRow("2026-11-19T16:00:00.000Z", 1440, { tss_count: 1080 }),
      "24h",
      all,
    );
    expect(day.periodStart).toBe("2026-11-19T16:00:00.000Z");
    expect(day.periodEnd).toBe("2026-11-20T16:00:00.000Z");
    expect(day.date).toBe("2026-11-20");
    expect(day.values.tss).toMatchObject({ capturePct: 75, status: "valid" });

    const short = formatAveragePeriod(
      periodRow("2026-11-19T16:00:00.000Z", 1440, { tss_count: 1079 }),
      "24h",
      all,
    );
    expect(short.values.tss.status).toBe("insufficient_data");
  });

  test("only the parameters asked for; the WQI only when asked for", () => {
    const row = periodRow("2026-12-13T02:00:00.000Z");
    const phOnly = formatAveragePeriod(row, "1h", ["ph"]);
    expect(Object.keys(phOnly.values)).toEqual(["ph"]);
    expect("wqi" in phOnly).toBe(false);

    const wqiOnly = formatAveragePeriod(row, "1h", ["wqi"]);
    expect(wqiOnly.values).toEqual({});
    expect(wqiOnly.wqi).toEqual({ value: 88.4, class: "II", status: "Clean" });
  });

  test("reads numbers however the row carries them (Decimal, bigint, string)", () => {
    const period = formatAveragePeriod(
      periodRow("2026-12-13T02:00:00.000Z", 60, {
        ph_avg: new Prisma.Decimal("7.4125"),
        ph_count: BigInt(60),
        ph_min: "7.1",
      }),
      "1h",
      ["ph"],
    );
    expect(period.values.ph).toMatchObject({ avg: 7.4125, min: 7.1, readings: 60 });
  });
});
