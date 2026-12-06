/**
 * The values the app calculates from the Proteus readings: NH₃-N from
 * ammonium-N and DO from HDO %Sat, both corrected for the site salinity.
 * Reference values are from the published tables the formulas come from.
 */
import {
  ammoniacalNitrogenFromAmmoniumN,
  ammoniumPKa,
  freeAmmoniaFraction,
  withDerivedAmmoniacalNitrogen,
} from "../src/services/telemetry/ammonia";
import {
  dissolvedOxygenFromSaturation,
  oxygenSolubilityMgL,
  withDerivedDissolvedOxygen,
} from "../src/services/telemetry/oxygen";
import { withDerivedReadings } from "../src/services/telemetry/derived-readings";
import { getSiteSalinityPpt } from "../src/services/telemetry/site-salinity";

const savedSalinity = process.env.SITE_SALINITY_PPT;
afterEach(() => {
  if (savedSalinity === undefined) delete process.env.SITE_SALINITY_PPT;
  else process.env.SITE_SALINITY_PPT = savedSalinity;
});

describe("ammonia equilibrium", () => {
  test("freshwater pKa matches Emerson et al. (1975)", () => {
    expect(ammoniumPKa(25, 0)).toBeCloseTo(9.246, 3);
  });

  test("un-ionized fraction matches the Emerson tables", () => {
    expect(freeAmmoniaFraction(7.0, 25, 0)).toBeCloseTo(0.00566, 4); // 0.566 %
    expect(freeAmmoniaFraction(8.0, 20, 0)).toBeCloseTo(0.0382, 3); // 3.82 %
  });

  test("salinity raises pKa (less free ammonia in seawater)", () => {
    expect(ammoniumPKa(25, 35)).toBeCloseTo(9.353, 3);
    expect(freeAmmoniaFraction(8.1, 28, 35)).toBeLessThan(
      freeAmmoniaFraction(8.1, 28, 0),
    );
  });

  test("at pH = pKa the total is twice the ammonium-N", () => {
    const pKa = ammoniumPKa(28, 35);
    expect(ammoniacalNitrogenFromAmmoniumN(0.5, pKa, 28, 35)).toBeCloseTo(1.0, 10);
  });
});

describe("withDerivedAmmoniacalNitrogen", () => {
  test("adds NH₃-N from NH4, pH and temperature at the site salinity, 4 dp", () => {
    process.env.SITE_SALINITY_PPT = "35";
    const out = withDerivedAmmoniacalNitrogen({ nh4: 0.115, ph: 8.1, temperature: 29.5 });
    const expected = ammoniacalNitrogenFromAmmoniumN(0.115, 8.1, 29.5, 35);
    expect(out.nh3n).toBe(Math.round(expected * 10000) / 10000);
    expect(out.nh3n).toBeGreaterThan(0.115);
  });

  test("keeps a directly measured NH₃-N", () => {
    const readings = { nh3n: 0.2, nh4: 0.115, ph: 8.1, temperature: 29.5 };
    expect(withDerivedAmmoniacalNitrogen(readings)).toBe(readings);
  });

  test("leaves readings alone when an input is missing", () => {
    const readings = { nh4: 0.115, temperature: 29.5 };
    expect(withDerivedAmmoniacalNitrogen(readings)).toEqual(readings);
  });
});

describe("oxygen solubility (Benson & Krause, APHA 4500-O)", () => {
  test("freshwater values match the APHA table", () => {
    expect(oxygenSolubilityMgL(0, 0)).toBeCloseTo(14.621, 2);
    expect(oxygenSolubilityMgL(20, 0)).toBeCloseTo(9.092, 2);
    expect(oxygenSolubilityMgL(25, 0)).toBeCloseTo(8.263, 2);
  });

  test("seawater holds about 18 % less oxygen", () => {
    const ratio = oxygenSolubilityMgL(25, 35) / oxygenSolubilityMgL(25, 0);
    expect(ratio).toBeGreaterThan(0.8);
    expect(ratio).toBeLessThan(0.84);
  });

  test("100 % saturation equals the solubility", () => {
    expect(dissolvedOxygenFromSaturation(100, 28, 35)).toBeCloseTo(
      oxygenSolubilityMgL(28, 35),
      10,
    );
  });
});

describe("withDerivedDissolvedOxygen", () => {
  test("DO from HDO %Sat at the site salinity, 3 dp", () => {
    process.env.SITE_SALINITY_PPT = "35";
    const out = withDerivedDissolvedOxygen({ HDOpercent: 75.1, temperature: 29.6 });
    expect(out.do).toBe(
      Math.round(dissolvedOxygenFromSaturation(75.1, 29.6, 35) * 1000) / 1000,
    );
  });

  test("falls back to HDO mg/L (probe converted it at salinity 0)", () => {
    process.env.SITE_SALINITY_PPT = "35";
    const hdo = dissolvedOxygenFromSaturation(80, 29, 0);
    const fromMgL = withDerivedDissolvedOxygen({ HDO: hdo, temperature: 29 });
    const fromPct = withDerivedDissolvedOxygen({ HDOpercent: 80, temperature: 29 });
    expect(fromMgL.do).toBeCloseTo(fromPct.do, 3);
    expect(fromMgL.do).toBeLessThan(hdo); // the seawater value is lower
  });

  test("keeps a directly measured DO, and needs temperature", () => {
    const measured = { do: 6.1, HDOpercent: 75, temperature: 29 };
    expect(withDerivedDissolvedOxygen(measured)).toBe(measured);
    expect(withDerivedDissolvedOxygen({ HDOpercent: 75 })).toEqual({ HDOpercent: 75 });
  });
});

test("withDerivedReadings adds both DO and NH₃-N", () => {
  process.env.SITE_SALINITY_PPT = "35";
  const out = withDerivedReadings({
    HDOpercent: 75.1,
    nh4: 0.115,
    ph: 8.1,
    temperature: 29.6,
  });
  expect(out.do).toBeGreaterThan(0);
  expect(out.nh3n).toBeGreaterThan(0.115);
});

describe("getSiteSalinityPpt", () => {
  test("reads SITE_SALINITY_PPT", () => {
    process.env.SITE_SALINITY_PPT = "35";
    expect(getSiteSalinityPpt()).toBe(35);
  });

  test("unset or out of range means fresh water (0)", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    delete process.env.SITE_SALINITY_PPT;
    expect(getSiteSalinityPpt()).toBe(0);
    process.env.SITE_SALINITY_PPT = "120";
    expect(getSiteSalinityPpt()).toBe(0);
    warn.mockRestore();
  });
});
