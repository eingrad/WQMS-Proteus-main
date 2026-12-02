import mqtt from "mqtt";
import { hostname } from "os";
import { convertSensorTimestampToUTC } from "../utils/timezone";
import redis from "./redis.service";
import prisma from "../config/database";
import logger from "../config/logger";
import { createReading } from "./telemetry/operations/crud";
import { applyCalibration } from "./calibration.service";
import { withDerivedReadings } from "./telemetry/derived-readings";
import * as alertEvaluation from "./alert-evaluation.service";
import * as notificationService from "./notification.service";
import { isDeviceInMaintenance } from "./maintenance.service";

/**
 * MQTT Subscriber Service
 *
 * Connects to the MQTT broker (EMQX Cloud in production, over TLS) and subscribes to sensor data topics.
 * When a message arrives (every 1 minute per device), it:
 *   1. Translates the payload (Raspberry Pi telemetry fields, or the legacy
 *      channelId format) to internal parameter names
 *   2. Resolves the device identifier to an internal UUID
 *   3. Skips it if a reading for that device and minute is already stored
 *   4. Saves the reading directly to PostgreSQL (sensor already sends 1-min averages)
 *   5. Evaluates alert thresholds
 *   6. Caches the latest reading in Redis for the realtime dashboard widget
 *
 * Data flow:
 *   EMQX Cloud broker → this service → PostgreSQL + Redis realtime cache
 */

// ─── Configuration ──────────────────────────────────────────────────────────

const BROKER_URL = process.env.MQTT_BROKER_URL || "mqtts://localhost:8883";
const MQTT_USERNAME = process.env.MQTT_USERNAME || "";
const MQTT_PASSWORD = process.env.MQTT_PASSWORD || "";

/**
 * Topic structure: eetsb/{site}/{device}/telemetry
 *   e.g. eetsb/sea-site01/proteus01/telemetry
 * The Pi also uses .../status, .../event, .../ack (device → cloud) and
 * .../cmd (cloud → device); only telemetry carries readings, so only that is
 * subscribed.
 */
const SENSOR_DATA_TOPIC = process.env.MQTT_TOPIC || "eetsb/+/+/telemetry";

/**
 * Persistent session: with a fixed client ID and cleanStart off, the broker
 * keeps this subscription while the backend is down (restart, redeploy,
 * outage) and delivers the queued readings when it reconnects; duplicates
 * are skipped by observed time (see handleSensorMessage). The ID must be
 * unique per backend on the broker: a second client with the same ID takes
 * the session over. MQTT 5 is used because EMQX Cloud Serverless fixes
 * MQTT 3 sessions at 2 hours, while MQTT 5 clients set their own expiry. Its
 * queue holds at most 1000 messages (about 16 hours at one reading a minute);
 * beyond that the oldest are dropped.
 *
 * Only when MQTT_CLIENT_ID is set (production sets it). Otherwise each
 * process gets its own ID and a clean session, so several local backends
 * don't keep taking the same session from each other.
 */
const CONFIGURED_CLIENT_ID = process.env.MQTT_CLIENT_ID?.trim();
const PERSISTENT_SESSION = Boolean(CONFIGURED_CLIENT_ID);
const MQTT_CLIENT_ID =
  CONFIGURED_CLIENT_ID || `aquamind-backend-${hostname()}-${process.pid}`;
const SESSION_EXPIRY_SECONDS = PERSISTENT_SESSION
  ? (Number(process.env.MQTT_SESSION_EXPIRY_HOURS) || 24 * 7) * 3600
  : 0;

/**
 * Channel ID → internal parameter name mapping
 *
 * These IDs are assigned by the water quality sensor/data logger.
 * Update the channel numbers below to match your hardware configuration.
 */
const CHANNEL_MAP: Record<number, string> = {
  // Water quality sensors
  1: "ph", // pH (dimensionless)
  2: "do", // Dissolved Oxygen (mg/L). The Proteus does not send this; it is calculated from HDO %Sat with the site salinity (see telemetry/oxygen.ts).
  3: "nh3n", // Ammoniacal nitrogen NH₃-N (mg/L as N). The Proteus does not send this; it is calculated from channel 15 (see telemetry/ammonia.ts). Used as-is if a direct NH₃-N channel is ever configured.
  4: "cod", // Chemical Oxygen Demand (mg/L)
  5: "bod", // Biochemical Oxygen Demand (mg/L)
  6: "tss", // Total Suspended Solids (mg/L)
  7: "temperature", // Water Temperature (°C)
  8: "depth", // Water Depth (m)
  9:  "pressure", // Pressure (kPa)
  10: "pHmV", // pH in millivolts
  11: "turbidity", // Turbidity (NTU)
  12: "TRYP", // TRYP TempCorr (ppb, temperature-corrected tryptophan)
  13: "CDOM", // CDOM (µg/L)
  14: "ORP", // Oxidation-Reduction Potential (mV)
  15: "nh4", // Ammonium-N NH₄⁺-N (mg/L as N) — Proteus "NH4 mg/L-N", ammonium ion only
  16: "HDO", // HDO (mg/L)
  17: "HDOpercent", // HDO percentage (%)
  18: "CDOMtemperature", // CDOM TempCorr (µg/L). Key name is historical — not a temperature.
  19: "TRYPppb", // TRYP in ppb
};

/**
 * Raspberry Pi telemetry field → internal parameter name.
 * Field names follow the Proteus Manager columns. Fields not listed here
 * (e.g. "p15"/"p16", unused Proteus slots that read -1) are ignored.
 */
const PI_FIELD_MAP: Record<string, string> = {
  temp_c: "temperature", // Temp deg C
  turb_ntu: "turbidity", // Turb NTU
  tryp_tc: "TRYP", // TRYP TempCorr (temperature-corrected tryptophan)
  cdom_tc: "CDOMtemperature", // CDOM TempCorr (temperature-corrected CDOM)
  ph: "ph", // pH units
  orp_mv: "ORP", // ORP mV
  nh4_mgl_n: "nh4", // NH4 mg/L-N (NH₃-N is derived from it)
  ph_mv: "pHmV", // pH mV
  hdo_sat_pct: "HDOpercent", // HDO %Sat (DO is derived from it)
  hdo_mgl: "HDO", // HDO mg/l — probe value at salinity 0, kept raw
  cdom_ugl: "CDOM", // CDOM ug/l
  bod_mgl: "bod", // BOD mg/L
  cod_mgl: "cod", // COD mg/L
  tryp_ppb: "TRYPppb", // TRYP ppb
};

// ─── Device Identifier Cache ────────────────────────────────────────────────

/**
 * In-memory cache: MQTT identifier → device UUID
 * Avoids hitting the database on every message (messages arrive every 60s per device)
 */
const deviceIdCache: Map<string, string> = new Map();

/**
 * Resolve an MQTT identifier to the internal device UUID
 * Uses in-memory cache, falls back to database lookup
 *
 * @param mqttIdentifier - The identifier string from the MQTT payload
 * @returns Device UUID or null if not found
 */
const resolveDeviceId = async (
  mqttIdentifier: string,
): Promise<string | null> => {
  // Check cache first
  if (deviceIdCache.has(mqttIdentifier)) {
    return deviceIdCache.get(mqttIdentifier)!;
  }

  // Database lookup
  try {
    const device = await prisma.device.findUnique({
      where: { mqttIdentifier },
      select: { id: true },
    });

    if (device) {
      // Cache for future lookups
      deviceIdCache.set(mqttIdentifier, device.id);
      logger.info(`📡 MQTT: Resolved identifier to device ${device.id}`);
      return device.id;
    }

    logger.warn(`⚠️ MQTT: No device found for identifier: ${mqttIdentifier}`);
    return null;
  } catch (err) {
    logger.error(`❌ MQTT: Failed to resolve device identifier:`, err);
    return null;
  }
};

// ─── MQTT Client ────────────────────────────────────────────────────────────

let client: mqtt.MqttClient | null = null;

/**
 * Start the MQTT subscriber
 * Connects to the broker (EMQX Cloud via mqtts:// in production) and begins listening for sensor data
 */
export const startMqttSubscriber = (): void => {
  try {
    logger.info(`📡 Connecting to MQTT broker at ${BROKER_URL}...`);

    client = mqtt.connect(BROKER_URL, {
      username: MQTT_USERNAME || undefined,
      password: MQTT_PASSWORD || undefined,
      reconnectPeriod: 5000, // Retry every 5 seconds if disconnected
      connectTimeout: 10000, // 10 second connection timeout
      // MQTT 5; persistent session when MQTT_CLIENT_ID is set (see above)
      protocolVersion: 5,
      clean: !PERSISTENT_SESSION,
      properties: { sessionExpiryInterval: SESSION_EXPIRY_SECONDS },
      clientId: MQTT_CLIENT_ID,
      // TLS (mqtts://): verify the broker's certificate. SNI is sent
      // automatically from the hostname, which EMQX Cloud requires.
      rejectUnauthorized: true
    });

    // ── Connection Events ───────────────────────────────────────────────

    client.on("connect", (connack) => {
      logger.info(
        `✅ MQTT connected to broker as ${MQTT_CLIENT_ID} (${
          connack.sessionPresent
            ? "resumed session: queued readings follow"
            : "new session"
        })`,
      );

      // Subscribe to sensor data topic
      client!.subscribe(SENSOR_DATA_TOPIC, { qos: 1 }, (err) => {
        if (err) {
          logger.error("❌ Failed to subscribe to MQTT topic:", err);
        } else {
          logger.info(`📥 MQTT subscribed to: ${SENSOR_DATA_TOPIC}`);
        }
      });
    });

    client.on("reconnect", () => {
      logger.info("🔄 MQTT reconnecting to broker...");
    });

    client.on("error", (err) => {
      logger.error("❌ MQTT error:", err.message);
    });

    client.on("close", () => {
      logger.warn("⚠️ MQTT connection closed");
    });

    client.on("offline", () => {
      logger.warn("⚠️ MQTT client offline");
    });

    // ── Message Handler ─────────────────────────────────────────────────

    client.on("message", async (topic: string, payload: Buffer) => {
      try {
        await handleSensorMessage(topic, payload);
      } catch (err) {
        logger.error("❌ Error processing MQTT message:", err);
      }
    });
  } catch (err) {
    logger.error("❌ Failed to start MQTT subscriber:", err);
    logger.warn(
      "📝 System will continue without MQTT — no live data ingestion",
    );
  }
};

/**
 * Stop the MQTT subscriber gracefully
 */
export const stopMqttSubscriber = (): void => {
  if (client) {
    client.end(true);
    client = null;
    logger.info("🛑 MQTT subscriber stopped");
  }
};

// ─── Payload Translation ──────────────────────────────────────────────────

/**
 * Expected MQTT payload format from the analyzer/data logger:
 *
 * {
 *   "identifier": "qtz3IiXLlxg2XXH_5G_tUMRIgOdZQltYwwcuxJXw-Zo",
 *   "report": "1min S40",
 *   "reportId": 1,
 *   "timestamp": "2026-04-26T13:20:00.0000000Z",
 *   "values": [
 *     { "channelId": 13, "unit": null, "function": "Average", "parameter": 0.0, "value": 7.4e-05 },
 *     { "channelId": 14, "unit": null, "function": "Average", "parameter": 0.0, "value": 0.00135 },
 *     { "channelId": 15, "unit": null, "function": "Average", "parameter": 0.0, "value": 0.00128 },
 *     { "channelId": 22, "unit": null, "function": "Average", "parameter": 0.0, "value": 0.00045 },
 *     { "channelId": 23, "unit": null, "function": "Average", "parameter": 0.0, "value": 0.00012 }
 *   ]
 * }
 */

interface MqttValueEntry {
  channelId: number;
  unit: string | null;
  function: string;
  parameter: number;
  value: number;
}

interface MqttPayload {
  identifier: string;
  report: string;
  reportId: number;
  timestamp: string;
  values: MqttValueEntry[];
}

/**
 * Translate the MQTT payload into our internal format
 *
 * @param payload - Parsed MQTT JSON payload
 * @returns Translated readings object with parameter names as keys, or null if no known channels
 */
const translatePayload = (
  payload: MqttPayload,
): Record<string, number> | null => {
  const readings: Record<string, number> = {};
  let translatedCount = 0;

  for (const entry of payload.values) {
    const paramName = CHANNEL_MAP[entry.channelId];

    if (paramName) {
      readings[paramName] = entry.value;
      translatedCount++;
    } else {
      // Unknown channel — log at debug level (don't spam)
      logger.debug(`📥 MQTT: Unknown channelId ${entry.channelId}, skipping`);
    }
  }

  if (translatedCount === 0) {
    return null;
  }

  return readings;
};

/**
 * Raspberry Pi telemetry payload (topic eetsb/<site>/<device>/telemetry):
 *   { "ts": "2026-11-05T09:20:00Z", "seq": 10452, "device": "proteus01",
 *     "data": { "temp_c": 29.62, "ph": 4.37, ..., "p15": -1.0 },
 *     "status": { "time_valid": true, "buffered": 0, ... } }
 */
interface PiTelemetryPayload {
  ts?: string;
  seq?: number;
  device: string;
  data: Record<string, unknown>;
  status?: { time_valid?: boolean; [key: string]: unknown };
}

const isPiTelemetry = (message: unknown): message is PiTelemetryPayload => {
  const m = message as PiTelemetryPayload | null;
  return (
    !!m &&
    typeof m === "object" &&
    typeof m.device === "string" &&
    !!m.data &&
    typeof m.data === "object"
  );
};

/** A message reduced to what the pipeline needs, whatever its source format. */
interface NormalizedMessage {
  identifier: string;
  timestamp: string;
  readings: Record<string, number>;
}

/**
 * Turn a parsed MQTT message into identifier + timestamp + readings.
 * Accepts the Raspberry Pi telemetry format and the legacy channelId format.
 * Returns null (after logging why) for anything that can't be used.
 */
export const normalizeMessage = (
  topic: string,
  message: unknown,
): NormalizedMessage | null => {
  if (isPiTelemetry(message)) {
    // The topic's device segment (eetsb/<site>/<device>/telemetry) must be
    // the payload's device. The broker only lets each login publish to its
    // own topic, so this stops a device from reporting as another station.
    const segments = topic.split("/");
    const topicDevice = segments[segments.length - 2];
    if (topicDevice !== message.device) {
      logger.warn(
        `⚠️ MQTT: Rejected message on ${topic} — payload device "${message.device}" does not match the topic`,
      );
      return null;
    }

    const readings: Record<string, number> = {};
    for (const [field, value] of Object.entries(message.data)) {
      const param = PI_FIELD_MAP[field];
      if (param && typeof value === "number" && Number.isFinite(value)) {
        readings[param] = value;
      }
    }
    if (Object.keys(readings).length === 0) {
      logger.warn(`⚠️ MQTT: No known fields in message from ${topic}`);
      return null;
    }

    // If the Pi reports its clock as not synchronised, its "ts" can't be
    // trusted: record the reading at the minute it was received instead.
    let timestamp = message.ts;
    if (message.status?.time_valid === false || !timestamp) {
      const now = new Date();
      now.setUTCSeconds(0, 0);
      timestamp = now.toISOString();
      logger.warn(
        `⚠️ MQTT: ${message.device} clock not valid (seq ${message.seq ?? "?"}) — using receive time ${timestamp}`,
      );
    }

    return { identifier: message.device, timestamp, readings };
  }

  // Legacy channelId format
  const legacy = message as Partial<MqttPayload> | null;
  if (
    !legacy ||
    !legacy.identifier ||
    !legacy.timestamp ||
    !Array.isArray(legacy.values) ||
    legacy.values.length === 0
  ) {
    logger.warn(`⚠️ MQTT: Invalid message on ${topic} — unrecognised format`);
    return null;
  }
  const readings = translatePayload(legacy as MqttPayload);
  if (!readings) {
    logger.warn(`⚠️ MQTT: No known channels in message from ${topic}`);
    return null;
  }
  return { identifier: legacy.identifier, timestamp: legacy.timestamp, readings };
};

// ─── Message Processing ───────────────────────────────────────────────────

/**
 * Handle an incoming sensor data message
 * Normalizes the payload and feeds it into the storage/alert/realtime pipeline
 */
const handleSensorMessage = async (
  topic: string,
  payload: Buffer,
): Promise<void> => {
  let message: unknown;
  try {
    message = JSON.parse(payload.toString());
  } catch {
    logger.warn(`⚠️ MQTT: Message on ${topic} is not valid JSON — skipped`);
    return;
  }

  // ── Step 1: Translate the payload to parameter names ──────────────

  const normalized = normalizeMessage(topic, message);
  if (!normalized) return;
  const { identifier, timestamp, readings: rawReadings } = normalized;

  // ── Step 2: Resolve device identifier to UUID ─────────────────────

  const deviceId = await resolveDeviceId(identifier);

  if (!deviceId) {
    // Device not registered — skip silently after first warning (already logged in resolveDeviceId)
    return;
  }

  // ── Step 2a: Skip duplicates ──────────────────────────────────────
  // QoS 1 can redeliver a message, and the Pi re-sends readings it buffered
  // while offline. One reading per device per timestamp: a second copy
  // would double-count in every average.
  const observedAt = convertSensorTimestampToUTC(timestamp);
  const alreadyStored = await prisma.telemetryProcessed.findFirst({
    where: { deviceId, observedAt },
    select: { recordId: true },
  });
  if (alreadyStored) {
    logger.debug(
      `↩️ MQTT: Duplicate reading from ${identifier} at ${timestamp} — skipped`,
    );
    return;
  }

  // ── Step 2b: Apply per-device sensor calibration ──────────────────
  // operation + value (multiply/divide/add/subtract). Done HERE, before
  // storage/alerts/WQI/realtime cache, so every consumer sees the corrected
  // value. The raw readings are kept and stored alongside for audit only when
  // a calibration actually changed something.
  const { values: calibratedReadings, applied: calibrationApplied } =
    await applyCalibration(deviceId, rawReadings);

  // ── Step 2c: Derive DO and NH₃-N from the Proteus readings ────────
  // DO from HDO %Sat corrected for the site salinity (the probe's own mg/L
  // assumes fresh water); NH₃-N from ammonium-N, pH and temperature. Done
  // before storage, alerts and the realtime cache so they all see the same
  // values. Directly measured do / nh3n, if ever sent, are kept as-is.
  const readings = withDerivedReadings(calibratedReadings);

  // ── Step 3: Timestamp ─────────────────────────────────────────────
  // Converted to UTC above (ISO 8601 with Z is taken as-is; a timestamp
  // without a timezone is treated as sensor-local time).
  const utcTimestamp = observedAt;

  // ── Step 4: Save directly to database ────────────────────────────
  // Sensor sends 1-minute averaged readings — no buffering needed.

  try {
    await createReading({
      deviceId,
      observedAt: utcTimestamp,
      readings,
      // Only persist the raw copy when calibration actually altered a value.
      rawReadings: calibrationApplied ? rawReadings : undefined,
    });
    logger.debug(
      `💾 MQTT: Saved reading from ${deviceId} at ${timestamp} (${Object.keys(readings).join(", ")})`,
    );
  } catch (err) {
    logger.error(`❌ MQTT: Failed to save reading to database:`, err);
    return;
  }

  // ── Step 5: Alert evaluation ──────────────────────────────────────

  try {
    const inMaintenance = await isDeviceInMaintenance(deviceId, {
      start: utcTimestamp,
      end: utcTimestamp,
    });

    if (!inMaintenance) {
      const alertResults = await alertEvaluation.batchEvaluateParameters(
        deviceId,
        utcTimestamp,
        readings,
      );

      if (alertResults.length > 0) {
        logger.info(
          `🚨 ${alertResults.length} alert(s) triggered for ${deviceId}`,
        );
        for (const result of alertResults) {
          if (result.alertHistory) {
            await notificationService.sendMultiChannelNotification(
              result.alertHistory,
            );
          }
        }
      }
    }
  } catch (alertErr) {
    logger.error(`⚠️ MQTT: Alert evaluation error:`, alertErr);
  }

  // ── Step 6: Update realtime parameters in Redis ──────────────────
  //    Stores the latest reading for the dashboard widget.

  await updateRealtimeParams(deviceId, timestamp, readings);
};

// ─── Realtime Parameters ──────────────────────────────────────────────────

/**
 * Store the latest sensor readings in Redis for the realtime widget.
 * Each parameter is stored as { value, at } for per-parameter freshness tracking.
 */
type RealtimeReading = { value: number; at: string };

const updateRealtimeParams = async (
  deviceId: string,
  timestamp: string,
  readings: Record<string, number>,
): Promise<void> => {
  const key = `live:realtime:${deviceId}`;
  const REALTIME_TTL = 90; // seconds — bridge latency between 1-minute sensor reports

  // Build per-parameter entries from this message
  const incoming: Record<string, RealtimeReading> = {};
  for (const [param, value] of Object.entries(readings)) {
    incoming[param] = { value, at: timestamp };
  }

  // Read existing cached payload (if any) and merge new readings on top
  let mergedReadings: Record<string, RealtimeReading> = incoming;
  try {
    const existing = await redis.get(key);
    if (existing) {
      const parsed = JSON.parse(existing);
      mergedReadings = { ...(parsed.readings ?? {}), ...incoming };
    }
  } catch (err) {
    logger.warn(
      `⚠️ MQTT: Failed to read existing realtime cache, overwriting:`,
      err,
    );
  }

  const data = {
    timestamp, // most recent message time (informational)
    deviceId,
    readings: mergedReadings,
  };

  await redis.setWithTTL(key, JSON.stringify(data), REALTIME_TTL);
};

export default {
  startMqttSubscriber,
  stopMqttSubscriber,
};
