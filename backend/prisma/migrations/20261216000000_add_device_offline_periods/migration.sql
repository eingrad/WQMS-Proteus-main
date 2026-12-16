-- Stations an admin has switched to "Show as offline" on the Dashboard. One
-- row per period; ended_at is null while the station is still shown offline.
-- Readings observed inside any period are hidden from every role but "admin"
-- (src/services/offline-periods.service.ts), and alerts are paused there.
-- At most one open period per station is kept by the service, which locks the
-- station's devices row while it switches.

-- CreateTable
CREATE TABLE "device_offline_periods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "device_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ,
    "started_by" UUID,
    "ended_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_offline_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_offline_periods_device_time" ON "device_offline_periods"("device_id", "started_at" DESC);

-- AddForeignKey
ALTER TABLE "device_offline_periods" ADD CONSTRAINT "device_offline_periods_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
