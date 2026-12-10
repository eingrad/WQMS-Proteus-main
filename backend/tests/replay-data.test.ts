/**
 * Replay of the recorded readings (src/services/replay/replay-data.ts): the
 * file must be read exactly, at the right instants, and a stored reading must
 * only count as the file's when every value is identical.
 */
import fs from "fs";
import path from "path";
import { Prisma } from "@prisma/client";
import {
  MINUTE_MS,
  REPLAY_HEADER,
  countDue,
  differencesFromFile,
  formatMyt,
  mytToUtc,
  parseReplayCsv,
  sameValue,
} from "../src/services/replay/replay-data";

const HEADER = REPLAY_HEADER.join(",");
const csv = (...lines: string[]) => [HEADER, ...lines].join("\n");

describe("Malaysian time", () => {
  it("converts the file's date and time (UTC+8) to the instant", () => {
    expect(mytToUtc("2026-12-08", "00:00").toISOString()).toBe("2026-12-07T16:00:00.000Z");
    expect(mytToUtc("2027-02-08", "23:59").toISOString()).toBe("2027-02-08T15:59:00.000Z");
  });

  it("formats an instant back as Malaysian date and time", () => {
    expect(formatMyt(new Date("2026-12-07T16:00:00Z"))).toBe("2026-12-08 00:00");
    expect(formatMyt(mytToUtc("2027-01-01", "07:59"))).toBe("2027-01-01 07:59");
    // A real sensor's timestamp, not on a whole minute, keeps its seconds.
    expect(formatMyt(new Date("2026-12-07T16:00:23Z"))).toBe("2026-12-08 00:00:23");
  });

  it("rejects impossible or badly written dates and times", () => {
    expect(() => mytToUtc("2026-02-30", "00:00")).toThrow(/not a valid/);
    expect(() => mytToUtc("2026-12-08", "24:00")).toThrow(/not a valid/);
    expect(() => mytToUtc("08/12/2026", "00:00")).toThrow(/like 2026-12-08/);
    expect(() => mytToUtc("2026-12-08", "12:00 AM")).toThrow(/like 2026-12-08/);
  });
});

describe("parseReplayCsv", () => {
  it("reads every value exactly as written", () => {
    const rows = parseReplayCsv(
      csv(
        "2026-12-08,00:00,7.76,2.42,0.08,16.50,7.90,8.14,30.69,1.11",
        "2026-12-08,00:01,7.60,1.96,0.05,13.02,6.51,6.90,30.66,0.80",
      ),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].observedAt.toISOString()).toBe("2026-12-07T16:00:00.000Z");
    expect(rows[1].values).toEqual({
      ph: 7.6,
      do: 1.96,
      nh3n: 0.05,
      cod: 13.02,
      bod: 6.51,
      tss: 6.9,
      temperature: 30.66,
      depth: 0.8,
    });
  });

  it("accepts Windows line endings, a byte-order mark and a trailing newline", () => {
    const text = "﻿" + csv("2026-12-08,00:00,7.76,2.42,0.08,16.50,7.90,8.14,30.69,1.11", "").replace(/\n/g, "\r\n");
    expect(parseReplayCsv(text)).toHaveLength(1);
  });

  it("rejects a file whose columns are not the expected ones", () => {
    expect(() => parseReplayCsv("date,time,ph\n2026-12-08,00:00,7.7")).toThrow(/Line 1/);
  });

  it("rejects missing, non-numeric or rounded-away values, naming the line", () => {
    expect(() => parseReplayCsv(csv("2026-12-08,00:00,7.76,2.42,0.08,16.50,7.90,8.14,30.69"))).toThrow(
      /Line 2: expected 10 values/,
    );
    expect(() => parseReplayCsv(csv("2026-12-08,00:00,7.76,,0.08,16.50,7.90,8.14,30.69,1.11"))).toThrow(
      /Line 2: do "" is not a number/,
    );
    // Temperature is stored with 2 decimals: a third would be rounded away.
    expect(() => parseReplayCsv(csv("2026-12-08,00:00,7.76,2.42,0.08,16.50,7.90,8.14,30.695,1.11"))).toThrow(
      /temperature 30.695 has 3 decimals; the database keeps 2/,
    );
    expect(() => parseReplayCsv(csv("2026-12-08,00:00,100.5,2.42,0.08,16.50,7.90,8.14,30.69,1.11"))).toThrow(
      /ph 100.5 is too large/,
    );
  });

  it("rejects rows out of time order or repeated", () => {
    const a = "2026-12-08,00:01,7.76,2.42,0.08,16.50,7.90,8.14,30.69,1.11";
    const b = "2026-12-08,00:00,7.76,2.42,0.08,16.50,7.90,8.14,30.69,1.11";
    expect(() => parseReplayCsv(csv(a, b))).toThrow(/Line 3: .*not after/);
    expect(() => parseReplayCsv(csv(a, a))).toThrow(/Line 3: .*not after/);
  });
});

describe("comparing stored readings with the file", () => {
  const [row] = parseReplayCsv(csv("2026-12-08,00:00,7.76,2.42,0.08,16.50,7.90,8.14,30.69,1.11"));
  // As Prisma returns them: Decimals with the column's scale.
  const stored = {
    observedAt: row.observedAt,
    phValue: new Prisma.Decimal("7.760"),
    doValue: new Prisma.Decimal("2.420"),
    nh3nValue: new Prisma.Decimal("0.0800"),
    codValue: new Prisma.Decimal("16.500"),
    bodValue: new Prisma.Decimal("7.900"),
    tssValue: new Prisma.Decimal("8.140"),
    tempValue: new Prisma.Decimal("30.69"),
    depthValue: new Prisma.Decimal("1.110"),
    pressureValue: null,
    pHmV: null,
    TurbValue: null,
    TRYPValue: null,
    CDOMValue: null,
    ORPValue: null,
    nh4Value: null,
    HDOValue: null,
    HDOper: null,
    CDOMtemp: null,
    TRYPppb: null,
  };

  it("treats trailing zeros as the same value", () => {
    expect(sameValue(new Prisma.Decimal("13.020"), 13.02)).toBe(true);
    expect(sameValue(new Prisma.Decimal("0.0500"), 0.05)).toBe(true);
    expect(sameValue(new Prisma.Decimal("13.021"), 13.02)).toBe(false);
    expect(sameValue(null, 13.02)).toBe(false);
    expect(sameValue(null, null)).toBe(true);
  });

  it("finds no difference for the file's own reading", () => {
    expect(differencesFromFile(stored, row)).toEqual([]);
  });

  it("names every value that differs", () => {
    expect(
      differencesFromFile({ ...stored, codValue: new Prisma.Decimal("16.6"), tempValue: null }, row),
    ).toEqual(["cod is 16.6, file has 16.5", "temperature is empty, file has 30.69"]);
  });

  it("does not count a reading with other sensor channels as the file's", () => {
    expect(differencesFromFile({ ...stored, TurbValue: new Prisma.Decimal("12.5") }, row)).toEqual([
      "TurbValue is 12.5, file has none",
    ]);
  });

  it("does not count a reading at a time the file has no row for", () => {
    expect(differencesFromFile(stored, undefined)).toEqual(["the file has no reading at this time"]);
  });
});

describe("countDue", () => {
  const rows = parseReplayCsv(
    csv(
      "2026-12-08,00:00,7.76,2.42,0.08,16.50,7.90,8.14,30.69,1.11",
      "2026-12-08,00:01,7.76,2.42,0.08,16.50,7.90,8.14,30.69,1.11",
      "2026-12-08,00:02,7.76,2.42,0.08,16.50,7.90,8.14,30.69,1.11",
    ),
  );
  const t0 = rows[0].observedAt.getTime();

  it("counts the rows whose minute has started", () => {
    expect(countDue(rows, t0 - 1)).toBe(0);
    expect(countDue(rows, t0)).toBe(1);
    expect(countDue(rows, t0 + MINUTE_MS - 1)).toBe(1);
    expect(countDue(rows, t0 + MINUTE_MS)).toBe(2);
    expect(countDue(rows, t0 + 10 * MINUTE_MS)).toBe(3);
  });
});

describe("the Proteus Sungai Melayu file", () => {
  const file = path.resolve(__dirname, "../prisma/demo-data/proteus-sungai-melayu.csv");
  const rows = parseReplayCsv(fs.readFileSync(file, "utf8"));

  it("covers 8 Dec 2026 00:00 to 8 Feb 2027 23:59, Malaysian time, one reading a minute", () => {
    expect(rows).toHaveLength(90720); // 63 days × 1,440 minutes
    expect(formatMyt(rows[0].observedAt)).toBe("2026-12-08 00:00");
    expect(formatMyt(rows[rows.length - 1].observedAt)).toBe("2027-02-08 23:59");
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].observedAt.getTime() - rows[i - 1].observedAt.getTime()).toBe(MINUTE_MS);
    }
  });

  it("holds the workbook's first and last readings", () => {
    expect(rows[0].values).toEqual({
      ph: 7.76, do: 2.42, nh3n: 0.08, cod: 16.5, bod: 7.9, tss: 8.14, temperature: 30.69, depth: 1.11,
    });
    expect(rows[rows.length - 1].values).toEqual({
      ph: 7.6, do: 1.96, nh3n: 0.05, cod: 13.02, bod: 6.51, tss: 6.9, temperature: 30.66, depth: 0.8,
    });
  });
});
