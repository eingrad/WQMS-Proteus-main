import "dotenv/config"; // local runs: DATABASE_URL from backend/.env
import prisma from "../src/config/database";
import {
  apiKeyPrefix,
  generateApiKey,
  hashApiKey,
  isWellFormedApiKey,
} from "../src/utils/api-key";

/**
 * API keys for the third-party data API (/api/external/v1, EXTERNAL_API.md).
 * Run it in backend/:
 *
 *   npx ts-node prisma/api-keys.ts create --name "Acme Data" --stations WQMS-SEA01
 *   npx ts-node prisma/api-keys.ts list
 *   npx ts-node prisma/api-keys.ts revoke <key ID or key prefix>
 *
 * On the server, put this in front (DEPLOY.md, "Third-party API keys"):
 *   docker compose --env-file .env.prod -f docker-compose.prod.yml exec backend
 *
 * create options:
 *   --name          who the key is for (required)
 *   --stations      station codes the key may read, comma-separated, or
 *   --all-stations  every station, including ones added later
 *   --expires       last day the key works, e.g. 2027-12-31 (Malaysian time);
 *                   without it the key works until revoked
 *
 * create prints the key once. Only its hash is stored, so a lost key can't be
 * shown again: revoke it and create a new one.
 */

const USAGE = `Usage:
  npx ts-node prisma/api-keys.ts create --name "<who it is for>" (--stations <CODE,...> | --all-stations) [--expires YYYY-MM-DD]
  npx ts-node prisma/api-keys.ts list
  npx ts-node prisma/api-keys.ts revoke <key ID or key prefix>`;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Malaysia is UTC+8 all year. */
const MALAYSIA_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

/** "2026-12-13 10:15", Malaysian time. */
const malaysianTime = (date: Date): string =>
  new Date(date.getTime() + MALAYSIA_UTC_OFFSET_MS)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");

/** An expiry as --expires gave it ("end of 2027-12-31"), else its time. */
const expiryLabel = (expiresAt: Date): string => {
  const local = new Date(expiresAt.getTime() + MALAYSIA_UTC_OFFSET_MS);
  if (local.toISOString().endsWith("T00:00:00.000Z")) {
    const lastDay = new Date(local.getTime() - 24 * 60 * 60 * 1000);
    return `end of ${lastDay.toISOString().slice(0, 10)}`;
  }
  return malaysianTime(expiresAt);
};

/** Reads `--name value` options and `--flag` switches. */
function parseOptions(
  argv: string[],
  valueOptions: string[],
  flagOptions: string[],
): { values: Record<string, string>; flags: Set<string> } {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const name = arg.startsWith("--") ? arg.slice(2) : "";
    if (flagOptions.includes(name)) {
      flags.add(name);
    } else if (valueOptions.includes(name)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`${arg} needs a value.\n${USAGE}`);
      }
      values[name] = value;
      i++;
    } else {
      throw new Error(`Unexpected argument "${arg}".\n${USAGE}`);
    }
  }
  return { values, flags };
}

/** --expires 2027-12-31: the key works until the end of that day, Malaysian time. */
function parseExpiry(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const [year, month, day] = match ? match.slice(1).map(Number) : [];
  const dayStart = match ? new Date(Date.UTC(year, month - 1, day)) : null;
  if (
    !dayStart ||
    dayStart.getUTCFullYear() !== year ||
    dayStart.getUTCMonth() !== month - 1 ||
    dayStart.getUTCDate() !== day
  ) {
    throw new Error(`--expires must be a date such as 2027-12-31, not "${value}".`);
  }
  // Midnight at the end of that day in Malaysia.
  const expiresAt = new Date(
    dayStart.getTime() + 24 * 60 * 60 * 1000 - MALAYSIA_UTC_OFFSET_MS,
  );
  if (expiresAt.getTime() <= Date.now()) {
    throw new Error(`--expires ${value} has already passed.`);
  }
  return expiresAt;
}

async function create(argv: string[]) {
  const { values, flags } = parseOptions(
    argv,
    ["name", "stations", "expires"],
    ["all-stations"],
  );

  const name = values.name?.trim();
  if (!name || name.length > 255) {
    throw new Error(
      `--name is required (up to 255 characters): who the key is for, e.g. "Acme Data".\n${USAGE}`,
    );
  }

  const allStations = flags.has("all-stations");
  if (allStations === (values.stations !== undefined)) {
    throw new Error(`Give either --stations <codes> or --all-stations.\n${USAGE}`);
  }

  let deviceIds: string[] = [];
  let stationCodes: string[] = [];
  if (!allStations) {
    stationCodes = [
      ...new Set(values.stations.split(",").map((c) => c.trim()).filter(Boolean)),
    ];
    const devices = await prisma.device.findMany({
      where: { deviceCode: { in: stationCodes } },
      select: { id: true, deviceCode: true },
    });
    const missing = stationCodes.filter(
      (code) => !devices.some((d) => d.deviceCode === code),
    );
    if (stationCodes.length === 0 || missing.length > 0) {
      const known = await prisma.device.findMany({
        select: { deviceCode: true },
        orderBy: { deviceCode: "asc" },
      });
      throw new Error(
        `No station with code ${missing.join(", ") || '""'}. ` +
          `Station codes: ${known.map((d) => d.deviceCode).join(", ") || "none yet"}.`,
      );
    }
    deviceIds = devices.map((d) => d.id);
  }

  const expiresAt = values.expires ? parseExpiry(values.expires) : null;

  const key = generateApiKey();
  const client = await prisma.apiClient.create({
    data: {
      name,
      keyPrefix: apiKeyPrefix(key),
      keyHash: hashApiKey(key),
      allStations,
      deviceIds,
      expiresAt,
    },
  });

  console.log(`✅ Created an API key for ${client.name}`);
  console.log(`   Key ID:   ${client.id}`);
  console.log(
    `   Stations: ${allStations ? "all, including ones added later" : stationCodes.join(", ")}`,
  );
  console.log(
    `   Expires:  ${
      expiresAt
        ? `at the end of ${values.expires!.trim()}, Malaysian time`
        : "never (revoke it when it is no longer needed)"
    }`,
  );
  console.log(`   API key:  ${key}`);
  console.log("   The key is shown only now. Send it to the third party privately,");
  console.log("   with EXTERNAL_API.md. If it is lost, revoke it and create a new one.");
}

async function list(argv: string[]) {
  if (argv.length > 0) throw new Error(`list takes no options.\n${USAGE}`);

  const clients = await prisma.apiClient.findMany({ orderBy: { createdAt: "asc" } });
  if (clients.length === 0) {
    console.log("No API keys yet.");
    console.log(USAGE);
    return;
  }

  const devices = await prisma.device.findMany({
    select: { id: true, deviceCode: true },
  });
  const codeOf = new Map(devices.map((d) => [d.id, d.deviceCode]));

  for (const client of clients) {
    const status = client.revokedAt
      ? `revoked ${malaysianTime(client.revokedAt)}`
      : client.expiresAt && client.expiresAt.getTime() <= Date.now()
        ? `expired ${expiryLabel(client.expiresAt)}`
        : "active";
    const stations = client.allStations
      ? "all"
      : client.deviceIds.map((id) => codeOf.get(id) ?? "(deleted station)").join(", ") ||
        "none";

    console.log(client.name);
    console.log(`   Key ID:    ${client.id}`);
    console.log(`   Key:       ${client.keyPrefix}…`);
    console.log(`   Status:    ${status}`);
    console.log(`   Stations:  ${stations}`);
    console.log(
      `   Expires:   ${client.expiresAt ? expiryLabel(client.expiresAt) : "never"}`,
    );
    console.log(
      `   Last used: ${client.lastUsedAt ? malaysianTime(client.lastUsedAt) : "never"}`,
    );
    console.log(`   Created:   ${malaysianTime(client.createdAt)}`);
  }
  console.log("Times are Malaysian time.");
}

async function revoke(argv: string[]) {
  if (argv.length !== 1) {
    throw new Error(`Name one key to revoke.\n${USAGE}`);
  }
  // Accept the prefix as `list` prints it, with or without its trailing "…".
  const target = argv[0].trim().replace(/(…|\.\.\.)$/, "");
  const where = UUID_PATTERN.test(target)
    ? { id: target }
    : isWellFormedApiKey(target)
      ? { keyHash: hashApiKey(target) }
      : { keyPrefix: target };

  const matches = await prisma.apiClient.findMany({ where });
  if (matches.length === 0) {
    throw new Error(
      `No API key matches "${target}". See the keys with: npx ts-node prisma/api-keys.ts list`,
    );
  }
  if (matches.length > 1) {
    throw new Error(`"${target}" matches ${matches.length} keys: use the key ID instead.`);
  }

  const client = matches[0];
  if (client.revokedAt) {
    console.log(
      `Already revoked on ${malaysianTime(client.revokedAt)} (Malaysian time): ${client.name} (${client.keyPrefix}…)`,
    );
    return;
  }
  await prisma.apiClient.update({
    where: { id: client.id },
    data: { revokedAt: new Date() },
  });
  console.log(`✅ Revoked the key of ${client.name} (${client.keyPrefix}…).`);
  console.log("   It stops working with its next request.");
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case "create":
      return create(rest);
    case "list":
      return list(rest);
    case "revoke":
      return revoke(rest);
    case undefined:
    case "help":
    case "--help":
      console.log(USAGE);
      return;
    default:
      throw new Error(`Unknown command "${command}".\n${USAGE}`);
  }
}

main()
  .catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
