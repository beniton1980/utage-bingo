CREATE TABLE "bingo_admin_credentials" (
	"id" text PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"version" text NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bingo_staff_devices" ALTER COLUMN "expires_at" DROP NOT NULL;