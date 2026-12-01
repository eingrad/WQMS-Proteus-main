/**
 * Demo telemetry generator (for client demonstrations).
 *
 * Generates realistic 1-minute water-quality readings for every device, ending
 * "now", with natural daily cycles kept inside Malaysia NWQS Class II ranges so
 * the dashboards/charts look healthy and alive.
 *
 * Fills every sensor channel except TSS, which the Proteus probe doesn't
 * measure (so, as with live data, the WQI is unavailable): the core
 * parameters, plus the 10 added in
 * migration 20261105 (pH mV, turbidity, TRYP TempCorr, CDOM, ORP, NH₄⁺, HDO,
 * HDO %, CDOM TempCorr, TRYP ppb). The newer channels are derived from the core
 * readings of the same minute, the way the real sensors relate, so they move
 * together believably (e.g. DO is derived from HDO %Sat, turbidity tracks
 * suspended solids).
 *
 * Run:  npx ts-node prisma/seed-demo.ts
 * Span: defaults to 30 days, override with  DEMO_DAYS=7 npx ts-node prisma/seed-demo.ts
 *
 * Re-runnable: it deletes existing telemetry for each device before inserting.
 */
import "dotenv/config"; // SITE_SALINITY_PPT for the DO and NH₃-N calculations
import prisma from "../src/config/database";
import { dissolvedOxygenFromSaturation } from "../src/services/telemetry/oxygen";
import { withDerivedReadings } from "../src/services/telemetry/derived-readings";

const DAYS = Number(process.env.DEMO_DAYS) || 30;
const STEP_MINUTES = 1; // native cadence: sensor sends 1-minute averaged data
const BATCH_SIZE = 5000;

const rnd = (min: number, max: number) => Math.random() * (max - min) + min;
const round = (v: number, d: number) => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

/**
 * Temperature compensation for the fluorescence channels, the way the Proteus
 * reports its "TempCorr" values: corrected = raw / (1 + ρ·(T − 20 °C)).
 * Illustrative ρ, chosen to reproduce the TempCorr/raw ratios on the real
 * Proteus screen at 29.7 °C (TRYP ×1.6, CDOM ×1.18).
 */
const RHO_TRYP = -0.039;
const RHO_CDOM = -0.016;
const tempCorrected = (raw: number, rho: number, tempC: number) =>
  raw / (1 + rho * (tempC - 20));

/** -1..1 daily oscillation, peaking around 15:00 local time. */
const dailyWave = (date: Date) => {
  const hour = date.getHours() + date.getMinutes() / 60;
  return Math.sin((2 * Math.PI * (hour - 9)) / 24);
};

/** Build one realistic reading. `wave` is the daily factor, `n` a 0..1 ramp. */
function makeReading(deviceId: string, observedAt: Date) {
  const w = dailyWave(observedAt); // -1 .. 1
  const n = (w + 1) / 2; // 0 .. 1
  // Slow multi-day drift for depth (tide/rainfall feel)
  const dayPhase = Math.sin((2 * Math.PI * observedAt.getTime()) / (3 * 86400000));

  // ── Core parameters ──────────────────────────────────────────────────────
  // Water temperature peaks in the afternoon (Class II 20–35 °C)
  const temp = round(28 + 3 * w + rnd(-0.3, 0.3), 2);
  // pH slightly higher midday from photosynthesis (Class II 6–9)
  const ph = round(7.4 + 0.3 * w + rnd(-0.05, 0.05), 3);
  // Oxygen saturation (Proteus "HDO %Sat") tracks daylight: photosynthesis
  // pushes it past 100% in the afternoon. About 74–102%.
  const hdoPct = round(88 + 12 * w + rnd(-2, 2), 1);
  // Ammonium-N: what the Proteus actually measures ("NH4 mg/L-N", as N).
  const nh4N = round(0.1 + 0.05 * n + rnd(-0.015, 0.015), 3);
  // COD (Class II ≤ 25 mg/L)
  const cod = round(12 + 4 * n + rnd(-2, 2), 3);
  // BOD (Class II ≤ 3 mg/L)
  const bod = round(1.6 + 0.6 * n + rnd(-0.25, 0.25), 3);
  // TSS (Class II ≤ 50 mg/L)
  const tss = round(25 + 10 * n + rnd(-5, 5), 3);

  // ── Newer channels, derived from the core readings above ─────────────────
  // The probe's own "HDO mg/l": %Sat converted assuming fresh water
  // (salinity 0), exactly as the real Proteus is configured.
  const hdo = round(dissolvedOxygenFromSaturation(hdoPct, temp, 0), 3);
  // TRYP ppb: tryptophan-like fluorescence, a common BOD proxy (clean to
  // moderately impacted rivers sit around 5–20 ppb).
  const trypPpb = round(6 * bod + rnd(-0.5, 0.5), 1);
  // CDOM (µg/L, Proteus "CDOM ug/l"): dissolved organic matter, follows COD;
  // about 65–130 µg/L.
  const cdomUgl = round(7 * cod + rnd(-3, 3), 2);
  // DO and NH₃-N are derived exactly as the ingestion pipeline does it
  // (DO from %Sat at the site salinity; NH₃-N from ammonium-N, pH and
  // temperature), so demo data matches what live data will look like.
  const { do: dox, nh3n } = withDerivedReadings({
    HDOpercent: hdoPct,
    HDO: hdo,
    temperature: temp,
    nh4: nh4N,
    ph,
  });

  return {
    deviceId,
    observedAt,
    tempValue: temp,
    phValue: ph,
    doValue: dox,
    nh3nValue: nh3n,
    codValue: cod,
    bodValue: bod,
    // No tssValue: the Proteus probe doesn't measure TSS, so live data has
    // none and the WQI is unavailable. `tss` above only drives turbidity.
    // Pressure near sea level (Class II 95–106 kPa)
    pressureValue: round(101.3 + 0.4 * w + rnd(-0.15, 0.15), 2),
    // Water depth with slow drift
    depthValue: round(2.5 + 0.25 * dayPhase + 0.1 * w + rnd(-0.03, 0.03), 3),

    // pH electrode potential (Nernst): (7 − pH) × 0.1984 × T(K) mV,
    // i.e. 59.16 mV per pH unit at 25 °C. About −45 to −3 mV here.
    pHmV: round((7 - ph) * 0.1984 * (temp + 273.15) + rnd(-0.3, 0.3), 1),
    // Turbidity follows suspended solids (Class II ≤ 50 NTU); ~10–23 NTU.
    TurbValue: round(0.55 * tss + rnd(-1, 1), 1),
    // TRYP TempCorr (ppb): TRYP ppb corrected to 20 °C.
    TRYPValue: round(tempCorrected(trypPpb, RHO_TRYP, temp), 2),
    CDOMValue: cdomUgl,
    // ORP: oxidising surface water, higher when oxygen is higher; ~155–205 mV.
    ORPValue: round(180 + 1.5 * (hdoPct - 88) + rnd(-5, 5), 1),
    nh4Value: nh4N,
    HDOValue: hdo,
    HDOper: hdoPct,
    // CDOM TempCorr (µg/L): CDOM corrected to 20 °C. Stored in the column
    // whose historical name is CDOMtemp — it is not a temperature.
    CDOMtemp: round(tempCorrected(cdomUgl, RHO_CDOM, temp), 2),
    TRYPppb: trypPpb,

    dataQuality: "valid",
  };
}

async function main() {
  console.log(`🌊 Generating ${DAYS} days of demo telemetry (1-min cadence)...`);

  const devices = await prisma.device.findMany();
  if (devices.length === 0) {
    console.error("❌ No devices found. Create a device first.");
    process.exit(1);
  }

  // Align "now" to the start of the current minute
  const end = new Date();
  end.setSeconds(0, 0);
  const start = new Date(end.getTime() - DAYS * 86400000);
  const totalPerDevice = Math.floor((end.getTime() - start.getTime()) / (STEP_MINUTES * 60000));

  for (const device of devices) {
    console.log(`\n📡 ${device.name} (${device.deviceCode})`);

    const deleted = await prisma.telemetryProcessed.deleteMany({
      where: { deviceId: device.id },
    });
    if (deleted.count > 0) {
      console.log(`   🗑️  Cleared ${deleted.count} existing reading(s)`);
    }

    let batch: ReturnType<typeof makeReading>[] = [];
    let inserted = 0;

    for (let i = 0; i < totalPerDevice; i++) {
      const observedAt = new Date(start.getTime() + i * STEP_MINUTES * 60000);
      batch.push(makeReading(device.id, observedAt));

      if (batch.length >= BATCH_SIZE) {
        await prisma.telemetryProcessed.createMany({ data: batch });
        inserted += batch.length;
        process.stdout.write(`\r   ⏳ Inserted ${inserted}/${totalPerDevice}`);
        batch = [];
      }
    }
    if (batch.length > 0) {
      await prisma.telemetryProcessed.createMany({ data: batch });
      inserted += batch.length;
    }
    process.stdout.write(`\r   ✅ Inserted ${inserted} readings              \n`);
  }

  console.log("\n🎉 Demo telemetry generation complete!");
}

main()
  .catch((e) => {
    console.error("\n❌ Error generating demo data:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
