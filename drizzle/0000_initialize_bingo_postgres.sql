CREATE TABLE "bingo_games" (
	"code" text PRIMARY KEY NOT NULL,
	"owner_hash" text NOT NULL,
	"data" jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"expires_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "bingo_owner_unique" ON "bingo_games" USING btree ("owner_hash");--> statement-breakpoint
CREATE INDEX "bingo_expiry" ON "bingo_games" USING btree ("expires_at");