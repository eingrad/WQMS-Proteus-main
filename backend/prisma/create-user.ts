import "dotenv/config"; // local runs: JWT secrets from backend/.env
import { randomInt } from "crypto";
import prisma from "../src/config/database";
import { register } from "../src/services/auth.service";
import { registerSchema } from "../src/utils/validation";
import { ROLES, type Role } from "../src/utils/roles";

/**
 * Adds a login to the app, which has no sign-up page. Run it in backend/:
 *
 *   npx ts-node prisma/create-user.ts --email ali@example.com --name "Ali Ahmad"
 *
 * On the server, put this in front (DEPLOY.md, "Adding users"):
 *   docker compose --env-file .env.prod -f docker-compose.prod.yml exec backend
 *
 * --role is optional:
 *   user        Overview and Dashboard only (the default)
 *   technician  also Calibration and the other staff pages
 *   qa_qc       staff pages
 *   mbip_admin  the council's administrator: every page except Calibration
 *   admin       everything
 *
 * It generates the password and prints it once: give it to the person.
 */

const USAGE = `Usage: npx ts-node prisma/create-user.ts --email <email> --name "<full name>" [--role ${ROLES.join("|")}]`;

const ROLE_ACCESS: Record<Role, string> = {
  user: "Overview and Dashboard only",
  technician: "staff pages, including Calibration",
  qa_qc: "staff pages",
  mbip_admin: "every page except Calibration",
  admin: "everything",
};

/** Reads `--key value` pairs from the command line. */
function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(`Unexpected argument "${key}".\n${USAGE}`);
    }
    args[key.slice(2)] = value;
    i++;
  }
  return args;
}

/**
 * A random 14-character password that meets the app's password rules. No
 * characters that are easily confused (0/O, 1/l/I) and no shell-special ones.
 */
function generatePassword(): string {
  const pool = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%*?";
  for (;;) {
    const password = Array.from({ length: 14 }, () => pool[randomInt(pool.length)]).join("");
    if (registerSchema.shape.password.safeParse(password).success) return password;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const unknown = Object.keys(args).filter((k) => !["email", "name", "role"].includes(k));
  if (unknown.length > 0) throw new Error(`Unknown option --${unknown[0]}.\n${USAGE}`);

  const password = generatePassword();
  const input = registerSchema.safeParse({
    email: args.email?.trim(),
    fullName: args.name?.trim(),
    role: args.role?.trim() || "user",
    password,
  });
  if (!input.success) {
    const problems = input.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`${problems.join("\n")}\n${USAGE}`);
  }

  // The same path as the API's admin-only register endpoint.
  const { user } = await register(input.data);

  console.log(`✅ Created ${user.fullName} <${user.email}>`);
  console.log(`   Role:     ${user.roleName} (${ROLE_ACCESS[input.data.role]})`);
  console.log(`   Password: ${password}`);
  console.log("   The password is shown only now. Give it to the person.");
}

main()
  .catch((e) => {
    console.error(`❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
