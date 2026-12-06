/**
 * Parameter names → database columns. getParameterColumn is also the
 * whitelist for every column name put into raw SQL.
 */
import fs from "fs";
import path from "path";
import {
  getParameterColumn,
  HIDDEN_PARAMETERS,
  PARAMETER_DB_MAP,
  PARAMETER_LABELS,
  PARAMETER_UNITS,
  parameterLabel,
  withParameterUnit,
} from "../src/services/telemetry/queries/parameter-mapping";

describe("getParameterColumn", () => {
  test("maps known parameters, including the mixed-case columns", () => {
    expect(getParameterColumn("ph")).toBe("ph_value");
    expect(getParameterColumn("pHmV")).toBe("pHmV_value");
    expect(getParameterColumn("TRYP")).toBe("TYRP_value");
  });

  test.each(["constructor", "__proto__", "toString", 'ph"; DROP TABLE users;--', "PH", ""])(
    "rejects %p",
    (name) => {
      expect(getParameterColumn(name)).toBeUndefined();
    },
  );

  test("every column name is a plain identifier (safe to quote into SQL)", () => {
    for (const column of Object.values(PARAMETER_DB_MAP)) {
      expect(column).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
    }
  });
});

test("every parameter has a label and a unit", () => {
  for (const code of Object.keys(PARAMETER_DB_MAP)) {
    expect(PARAMETER_LABELS[code]).toBeTruthy();
    expect(PARAMETER_UNITS[code]).toBeTruthy();
  }
  expect(parameterLabel("nh4")).toBe("NH4");
  expect(parameterLabel("unknown")).toBe("unknown");
  expect(withParameterUnit("nh4", 0.12)).toBe("0.12 mg/L-N");
  expect(withParameterUnit("ph", 7.4)).toBe("7.4"); // pH has no unit suffix
});

describe("hidden parameters", () => {
  test("are all real parameters", () => {
    for (const code of HIDDEN_PARAMETERS) {
      expect(getParameterColumn(code)).toBeDefined();
    }
  });

  test("match the frontend's HIDDEN_FROM_DISPLAY list", () => {
    const constants = fs.readFileSync(
      path.join(__dirname, "../../src/data/constants.ts"),
      "utf8",
    );
    const match = constants.match(/HIDDEN_FROM_DISPLAY = new Set\(\[([^\]]*)\]/);
    expect(match).not.toBeNull();
    const frontend = [...match![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(frontend)).toEqual(new Set(HIDDEN_PARAMETERS));
  });
});
