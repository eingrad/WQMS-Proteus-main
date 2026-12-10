-- Add the "mbip_admin" role: the council's administrator, with the same access
-- as "admin" except Calibration (backend/src/utils/roles.ts). Data only, no
-- schema change. A role row that already exists is left as it is.
INSERT INTO "roles" ("role_id", "role_name", "description")
VALUES (
  'mbip_admin',
  'MBIP Administrator',
  'Council administrator: the same access as an Administrator except Calibration'
)
ON CONFLICT ("role_id") DO NOTHING;
