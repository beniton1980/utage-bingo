CREATE TABLE "bingo_device_audit" (
	"id" text PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"actor_id" text NOT NULL,
	"target_id" text NOT NULL,
	"at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bingo_device_invites" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"credential_tag" text NOT NULL,
	"kind" text NOT NULL,
	"game_code" text,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL,
	"used_at" bigint
);
--> statement-breakpoint
CREATE TABLE "bingo_staff_devices" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"credential_tag" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"game_code" text,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL,
	"last_seen_at" bigint NOT NULL,
	"revoked_at" bigint
);
--> statement-breakpoint
CREATE UNIQUE INDEX "bingo_invite_token_unique" ON "bingo_device_invites" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "bingo_device_token_unique" ON "bingo_staff_devices" USING btree ("token_hash");