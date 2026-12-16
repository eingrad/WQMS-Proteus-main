import type { Prisma } from "@prisma/client";
import prisma from "../config/database";
import logger from "../config/logger";
import { ConflictError, NotFoundError } from "../utils/errors";
import { AuditAction, createAuditLog } from "./audit.service";

/**
 * "Show as offline": the admin role (not mbip_admin) can make a station look
 * offline to everyone else from the Dashboard.
 *
 * Each switch opens a period in device_offline_periods; "Bring back online"
 * closes it. Readings keep being stored throughout, but a reading observed
 * inside any period, open or closed, is hidden from every role except
 * "admin": from the readings, charts and averages, live values, device
 * status, alert history, approval lists, reports and the third-party API. So
 * the station's history keeps a gap there, as after a real outage. While a
 * period is open the station reads as offline right away, and its alerts and
 * notifications are paused (alert-evaluation.service.ts).
 */

/**
 * Whose view a read is for. "all": the admin role, which sees every stored
 * reading. "public": everyone else, and the reports and the third-party API,
 * which never see readings inside an offline period.
 */
export type ReadingView = "all" | "public";

/** "all" for the admin role, "public" for every other caller. */
export const readingViewFor = (
  user?: { role?: string } | null,
): ReadingView => (user?.role === "admin" ? "all" : "public");

export interface OfflinePeriod {
  deviceId: string;
  startedAt: Date;
  /** null while the station is still shown as offline */
  endedAt: Date | null;
}

const PERIOD_SELECT = {
  deviceId: true,
  startedAt: true,
  endedAt: true,
} as const;

/** The offline periods of these stations (every station when omitted). */
export const offlinePeriods = (deviceIds?: string[]): Promise<OfflinePeriod[]> =>
  prisma.deviceOfflinePeriod.findMany({
    where: deviceIds ? { deviceId: { in: deviceIds } } : {},
    select: PERIOD_SELECT,
    orderBy: { startedAt: "asc" },
  });

/** The periods to hide for this view: none for "all". */
export const periodsToHide = async (
  view: ReadingView,
  deviceIds?: string[],
): Promise<OfflinePeriod[]> =>
  view === "all" ? [] : offlinePeriods(deviceIds);

/** The station's open period (shown as offline now), if any. */
export const openPeriodOf = (
  periods: OfflinePeriod[],
  deviceId: string,
): OfflinePeriod | null =>
  periods.find((p) => p.deviceId === deviceId && p.endedAt === null) ?? null;

/** Whether a reading of this station observed at `at` falls in a period. */
export const isHiddenAt = (
  periods: OfflinePeriod[],
  deviceId: string,
  at: Date,
): boolean =>
  periods.some(
    (p) =>
      p.deviceId === deviceId &&
      at >= p.startedAt &&
      (p.endedAt === null || at < p.endedAt),
  );

/**
 * Prisma filter for rows (readings, alerts) outside every period: works on
 * any model with deviceId and observedAt. Combine it with AND, so it can't
 * clash with the query's own NOT.
 */
export const outsidePeriods = (periods: OfflinePeriod[]) =>
  periods.length === 0
    ? {}
    : {
        NOT: periods.map((p) => ({
          deviceId: p.deviceId,
          observedAt: p.endedAt
            ? { gte: p.startedAt, lt: p.endedAt }
            : { gte: p.startedAt },
        })),
      };

/**
 * Prisma filter for one station's visible readings. Same as outsidePeriods,
 * plus an explicit upper bound while the station is shown as offline, so a
 * "latest reading" lookup starts at the right place in the index instead of
 * skipping every hidden reading.
 */
export const visibleReadingsOf = (periods: OfflinePeriod[], deviceId: string) => {
  const open = openPeriodOf(periods, deviceId);
  return {
    AND: [
      { deviceId },
      outsidePeriods(periods.filter((p) => p.deviceId === deviceId)),
      ...(open ? [{ observedAt: { lt: open.startedAt } }] : []),
    ],
  };
};

/**
 * SQL condition: the telemetry_processed row `alias` is not inside any
 * offline period of its station. `alias` is always a fixed name from code.
 */
export const notInOfflinePeriodSql = (alias: string): string => `NOT EXISTS (
        SELECT 1 FROM device_offline_periods op
        WHERE op.device_id = ${alias}.device_id
          AND ${alias}.observed_at >= op.started_at
          AND (op.ended_at IS NULL OR ${alias}.observed_at < op.ended_at)
      )`;

/**
 * A short tag that changes whenever a station's periods change, for cache
 * keys: a cached "public" result never outlives a switch.
 */
export const periodsTag = (periods: OfflinePeriod[]): string => {
  if (periods.length === 0) return "public";
  const lastChange = Math.max(
    ...periods.map((p) => (p.endedAt ?? p.startedAt).getTime()),
  );
  return `public-${periods.length}-${lastChange}`;
};

/**
 * Whether the station is shown as offline at `at`: its alerts are paused
 * then. Checked for every reading, so it reads the table directly.
 */
export const isOfflineAt = async (deviceId: string, at: Date): Promise<boolean> => {
  const period = await prisma.deviceOfflinePeriod.findFirst({
    where: {
      deviceId,
      startedAt: { lte: at },
      OR: [{ endedAt: null }, { endedAt: { gt: at } }],
    },
    select: { startedAt: true },
  });
  return period !== null;
};

// ─── The switch (admin role only: device.routes.ts) ─────────────────────────

export interface OfflineState {
  deviceId: string;
  /** Shown as offline to everyone but the admin role right now. */
  offline: boolean;
  /** When the open period started (ISO), or null. */
  since: string | null;
  /** Who switched it off, or null. */
  startedBy: { name: string | null; email: string } | null;
  /** The station's periods, newest first (at most 20). */
  periods: { startedAt: string; endedAt: string | null }[];
}

const HISTORY_LIMIT = 20;

/** The station's offline state, for the admin's Dashboard. */
export const getOfflineState = async (deviceId: string): Promise<OfflineState> => {
  const device = await prisma.device.findUnique({
    where: { id: deviceId },
    select: { id: true },
  });
  if (!device) throw new NotFoundError("Station not found");

  const periods = await prisma.deviceOfflinePeriod.findMany({
    where: { deviceId },
    orderBy: { startedAt: "desc" },
    take: HISTORY_LIMIT,
  });
  const open = periods.find((p) => p.endedAt === null) ?? null;
  const starter = open?.startedBy
    ? await prisma.user.findUnique({
        where: { id: open.startedBy },
        select: { fullName: true, email: true },
      })
    : null;

  return {
    deviceId,
    offline: open !== null,
    since: open ? open.startedAt.toISOString() : null,
    startedBy: starter ? { name: starter.fullName, email: starter.email } : null,
    periods: periods.map((p) => ({
      startedAt: p.startedAt.toISOString(),
      endedAt: p.endedAt ? p.endedAt.toISOString() : null,
    })),
  };
};

/**
 * Records a switch in the audit log. A failure there is logged but doesn't
 * undo the switch, as elsewhere in the app.
 */
const audit = async (
  action: AuditAction,
  performedBy: string,
  deviceId: string,
  reason: string,
  shownOffline: boolean,
): Promise<void> => {
  try {
    await createAuditLog({
      action,
      performedBy,
      actionCategory: "DEVICE_MANAGEMENT",
      entityType: "DEVICE",
      entityId: deviceId,
      changes: [
        { field: "shownOffline", oldValue: !shownOffline, newValue: shownOffline },
      ],
      metadata: { reason },
    });
  } catch (error) {
    logger.warn(
      `Could not write the audit log for station ${deviceId}: ${
        error instanceof Error ? error.message : error
      }`,
    );
  }
};

/** Malaysian date and time for audit reasons, e.g. "16 Dec 2026, 10:32". */
const myt = (at: Date): string =>
  at.toLocaleString("en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/**
 * Runs `work` with the station's devices row locked, so two admins switching
 * the same station at once can't both open (or close) a period.
 */
const withStationLocked = <T>(
  deviceId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> =>
  prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ name: string }[]>`
      SELECT name FROM devices WHERE id = ${deviceId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new NotFoundError("Station not found");
    return work(tx);
  });

/** "Show as offline": opens a period starting now. */
export const showAsOffline = async (
  deviceId: string,
  performedBy: string,
): Promise<OfflineState> => {
  const period = await withStationLocked(deviceId, async (tx) => {
    const open = await tx.deviceOfflinePeriod.findFirst({
      where: { deviceId, endedAt: null },
      select: { id: true },
    });
    if (open) throw new ConflictError("This station is already shown as offline");
    return tx.deviceOfflinePeriod.create({
      data: { deviceId, startedBy: performedBy },
    });
  });

  logger.info(`Station ${deviceId} shown as offline by user ${performedBy}`);
  await audit(
    AuditAction.DEVICE_SHOWN_OFFLINE,
    performedBy,
    deviceId,
    `Shown as offline to other users from ${myt(period.startedAt)}`,
    true,
  );
  return getOfflineState(deviceId);
};

/**
 * "Bring back online": closes the open period now. Its readings stay hidden
 * from everyone but the admin role.
 */
export const bringBackOnline = async (
  deviceId: string,
  performedBy: string,
): Promise<OfflineState> => {
  const period = await withStationLocked(deviceId, async (tx) => {
    const open = await tx.deviceOfflinePeriod.findFirst({
      where: { deviceId, endedAt: null },
      select: { id: true },
    });
    if (!open) throw new ConflictError("This station isn't shown as offline");
    return tx.deviceOfflinePeriod.update({
      where: { id: open.id },
      data: { endedAt: new Date(), endedBy: performedBy },
    });
  });

  logger.info(`Station ${deviceId} back online, by user ${performedBy}`);
  await audit(
    AuditAction.DEVICE_BACK_ONLINE,
    performedBy,
    deviceId,
    `Back online for other users. Readings from ${myt(period.startedAt)} to ${myt(
      period.endedAt ?? new Date(),
    )} stay hidden from them`,
    false,
  );
  return getOfflineState(deviceId);
};
