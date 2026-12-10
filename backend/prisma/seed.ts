import prisma from "../src/config/database";
import bcrypt from "bcryptjs";
import { registerSchema } from "../src/utils/validation";

/**
 * Seeds the roles, the monitoring station and the first admin user.
 *
 * In production (NODE_ENV=production) the station details and the admin login
 * come from SEED_* environment variables (set in .env.prod, see DEPLOY.md §4),
 * and the seed stops if any is missing or invalid. Development falls back to
 * local defaults, so the dev password below never reaches a production server.
 */
const isProduction = process.env.NODE_ENV === "production";
const DEV_ADMIN_PASSWORD = "Test@1234";
const problems: string[] = [];

/** A required setting; outside production, falls back to `devDefault`. */
function setting(name: string, devDefault: string): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (isProduction) problems.push(`${name} is not set`);
  return devDefault;
}

/** A coordinate in decimal degrees, checked against ±`limit`. */
function coordinate(name: string, devDefault: string, limit: number): number {
  const raw = setting(name, devDefault);
  const value = Number(raw);
  if (!Number.isFinite(value) || Math.abs(value) > limit) {
    problems.push(`${name} must be a number between -${limit} and ${limit} (got "${raw}")`);
  }
  return value;
}

async function main() {
  console.log("🌱 Seeding database...");

  // mqttIdentifier must match the Pi's EMQX login, the device segment of its
  // topic (eetsb/<site>/<mqttIdentifier>/telemetry) and the payload's
  // "device" field, so live data attaches.
  const deviceCode = setting("SEED_DEVICE_CODE", "WQMS - MBIP01");
  const deviceData = {
    mqttIdentifier: process.env.SEED_DEVICE_MQTT_ID?.trim() || "proteus01",
    name: setting("SEED_DEVICE_NAME", "Water Quality Station 1"),
    location: setting("SEED_DEVICE_LOCATION", "Arau, Perlis"),
    latitude: coordinate("SEED_DEVICE_LATITUDE", "6.5964", 90),
    longitude: coordinate("SEED_DEVICE_LONGITUDE", "100.32989", 180),
    status: "active",
  };

  const adminEmail = setting("SEED_ADMIN_EMAIL", "admin@aquamind.local");
  const adminPassword = setting("SEED_ADMIN_PASSWORD", DEV_ADMIN_PASSWORD);
  const adminName = process.env.SEED_ADMIN_NAME?.trim() || "Administrator";

  if (!registerSchema.shape.email.safeParse(adminEmail).success) {
    problems.push(`SEED_ADMIN_EMAIL "${adminEmail}" is not a valid email address`);
  }
  // Same rules as passwords set through the app (8+ characters with upper,
  // lower, number and special character).
  const passwordCheck = registerSchema.shape.password.safeParse(adminPassword);
  if (!passwordCheck.success) {
    problems.push(
      `SEED_ADMIN_PASSWORD: ${passwordCheck.error.issues.map((i) => i.message).join("; ")}`,
    );
  }
  if (isProduction && process.env.SEED_ADMIN_PASSWORD?.trim() === DEV_ADMIN_PASSWORD) {
    problems.push("SEED_ADMIN_PASSWORD must not be the development default");
  }

  if (problems.length > 0) {
    throw new Error(
      `Seed settings are missing or invalid (set them in .env.prod, see DEPLOY.md §4):\n  - ${problems.join("\n  - ")}`,
    );
  }

  // Seed roles
  const roles = [
    {
      roleId: "admin",
      roleName: "Administrator",
      description:
        "Full system access including user management and system configuration",
    },
    {
      // Also added by migration 20261210000000_add_mbip_admin_role
      roleId: "mbip_admin",
      roleName: "MBIP Administrator",
      description:
        "Council administrator: the same access as an Administrator except Calibration",
    },
    {
      roleId: "user",
      roleName: "User",
      description: "Standard user access to view and interact with data",
    },
    {
      roleId: "qa_qc",
      roleName: "QA/QC",
      description:
        "Quality Assurance/Quality Control - can validate data and submit approval requests",
    },
    {
      roleId: "technician",
      roleName: "Technician",
      description:
        "Field technician - can manage devices and upload sensor data",
    },
  ];

  for (const role of roles) {
    await prisma.role.upsert({
      where: { roleId: role.roleId },
      update: {},
      create: role,
    });
  }
  console.log("✅ Default roles created");

  // Seed the monitoring station
  console.log("\n📡 Creating devices...");

  // Matched by the Pi's id, so re-running the seed with corrected details
  // (including a new station code) updates the station instead of failing.
  // An older record that only matches the code gets the Pi id set.
  const existingDevice =
    (await prisma.device.findUnique({
      where: { mqttIdentifier: deviceData.mqttIdentifier },
    })) ?? (await prisma.device.findUnique({ where: { deviceCode } }));

  const device = existingDevice
    ? await prisma.device.update({
        where: { id: existingDevice.id },
        data: { deviceCode, ...deviceData },
      })
    : await prisma.device.create({ data: { deviceCode, ...deviceData } });

  console.log(`✅ Device ${existingDevice ? "updated" : "created"}: ${device.name}`);
  console.log(`   Device Code: ${device.deviceCode}`);
  console.log(`   MQTT Identifier: ${device.mqttIdentifier}`);
  console.log(`   Location: ${device.location}`);

  // First admin user. An existing account is left as it is, so re-running the
  // seed never resets a password that has since been changed.
  const existingAdmin = await prisma.user.findUnique({
    where: { email: adminEmail },
  });

  const superAdmin =
    existingAdmin ??
    (await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: await bcrypt.hash(adminPassword, 10),
        fullName: adminName,
        isActive: true,
      },
    }));

  // Assign admin role
  await prisma.userRole.upsert({
    where: { userId: superAdmin.id },
    update: {},
    create: {
      userId: superAdmin.id,
      roleId: "admin",
    },
  });

  if (existingAdmin) {
    console.log(`ℹ️  Admin user ${adminEmail} already exists (password unchanged)`);
  } else {
    console.log(`✅ Created admin user ${adminEmail}`);
    console.log(
      isProduction
        ? "   Password: the SEED_ADMIN_PASSWORD value from .env.prod"
        : "   Password: the development default in prisma/seed.ts",
    );
  }
  console.log("🎉 Seeding complete!");
}

main()
  .catch((e) => {
    // A settings problem gets just its message; anything else the full error.
    console.error(problems.length > 0 && e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
