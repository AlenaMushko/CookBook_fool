-- Allow accounts without a password, link Google identities and store sign-in attempts.
ALTER TABLE "users" ALTER COLUMN "password" DROP NOT NULL;
ALTER TABLE "users" ADD COLUMN "googleSub" TEXT;

CREATE UNIQUE INDEX "users_googleSub_key" ON "users"("googleSub");

CREATE TABLE "google-sign-in-attempts" (
    "id" UUID NOT NULL,
    "created" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "stateHash" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "codeVerifier" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "redirect" TEXT,

    CONSTRAINT "google-sign-in-attempts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "google-sign-in-attempts_stateHash_key" ON "google-sign-in-attempts"("stateHash");
CREATE INDEX "google-sign-in-attempts_expiresAt_idx" ON "google-sign-in-attempts"("expiresAt");
