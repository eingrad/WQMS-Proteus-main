-- API keys given to a user account. That account sees its key under "My API
-- Key" in the dashboard, so the key is also stored encrypted (AES-256-GCM,
-- API_KEY_ENCRYPTION_SECRET). key_hash still checks each request.
ALTER TABLE "api_clients" ADD COLUMN "user_id" UUID;
ALTER TABLE "api_clients" ADD COLUMN "key_encrypted" TEXT;

-- CreateIndex
CREATE INDEX "idx_api_clients_user" ON "api_clients"("user_id");

-- AddForeignKey
ALTER TABLE "api_clients" ADD CONSTRAINT "api_clients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
