-- Widen the Proteus fluorescence columns from DECIMAL(7,3) (max 9,999.999)
-- to DECIMAL(10,3), so every value in their 0–100,000 valid range can be
-- stored. Before this, a larger value made the INSERT fail and the whole
-- minute's reading (all parameters) was lost. Existing values are unchanged.
-- AlterTable
ALTER TABLE "telemetry_processed" ALTER COLUMN "TYRP_value" SET DATA TYPE DECIMAL(10,3),
ALTER COLUMN "CDOM_value" SET DATA TYPE DECIMAL(10,3),
ALTER COLUMN "CDOMtemp_value" SET DATA TYPE DECIMAL(10,3),
ALTER COLUMN "TYRPppb_value" SET DATA TYPE DECIMAL(10,3);
