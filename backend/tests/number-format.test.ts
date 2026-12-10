/**
 * Rounding for display (src/utils/number-format.ts): halves go up on the
 * decimal value, as in a spreadsheet, not down because of the binary form.
 */
import { toFixedHalfUp } from "../src/utils/number-format";

describe("toFixedHalfUp", () => {
  it("rounds exact halves up where toFixed rounds them down", () => {
    // Averages from the Sungai Melayu file that toFixed showed one digit low
    expect((0.965).toFixed(2)).toBe("0.96");
    expect(toFixedHalfUp(0.965, 2)).toBe("0.97");
    expect(toFixedHalfUp(0.0755, 3)).toBe("0.076");
    expect(toFixedHalfUp(17.345, 2)).toBe("17.35");
    expect(toFixedHalfUp(Number("17.3450000000000000"), 2)).toBe("17.35"); // as the API sends it
  });

  it("leaves values that are not halves as toFixed has them", () => {
    expect(toFixedHalfUp(2.4675, 2)).toBe("2.47");
    expect(toFixedHalfUp(17.3449999, 2)).toBe("17.34");
    expect(toFixedHalfUp(0.1 + 0.2, 2)).toBe("0.30");
    expect(toFixedHalfUp(7.6, 2)).toBe("7.60");
    expect(toFixedHalfUp(30, 1)).toBe("30.0");
    expect(toFixedHalfUp(1234.5, 0)).toBe("1235");
  });

  it("rounds negative halves away from zero and never shows -0", () => {
    expect(toFixedHalfUp(-0.965, 2)).toBe("-0.97");
    expect(toFixedHalfUp(-0.001, 2)).toBe("0.00");
  });

  it("handles numbers written with an exponent and non-numbers", () => {
    expect(toFixedHalfUp(1e-7, 2)).toBe("0.00");
    expect(toFixedHalfUp(1e21, 2)).toBe((1e21).toFixed(2));
    expect(toFixedHalfUp(NaN, 2)).toBe("NaN");
  });
});
