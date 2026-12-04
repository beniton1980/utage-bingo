import { pgTable, text, integer, bigint, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import type { Game } from "../lib/bingo-engine";

export const games = pgTable("bingo_games", {
  code: text("code").primaryKey(),
  ownerHash: text("owner_hash").notNull(),
  data: jsonb("data").$type<Game>().notNull(),
  revision: integer("revision").notNull().default(0),
  controllerHeartbeatAt: bigint("controller_heartbeat_at", { mode: "number" }),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
}, (table) => [
  uniqueIndex("bingo_owner_unique").on(table.ownerHash),
  index("bingo_expiry").on(table.expiresAt),
]);

export const staffLoginLimits = pgTable("bingo_staff_login_limits", {
  bucket: text("bucket").primaryKey(),
  windowStarted: bigint("window_started", { mode: "number" }).notNull(),
  attempts: integer("attempts").notNull(),
});

export const staffDevices = pgTable("bingo_staff_devices", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  credentialTag: text("credential_tag").notNull(),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  gameCode: text("game_code"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  expiresAt: bigint("expires_at", { mode: "number" }),
  lastSeenAt: bigint("last_seen_at", { mode: "number" }).notNull(),
  revokedAt: bigint("revoked_at", { mode: "number" }),
}, table => [uniqueIndex("bingo_device_token_unique").on(table.tokenHash)]);

export const deviceInvites = pgTable("bingo_device_invites", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  credentialTag: text("credential_tag").notNull(),
  kind: text("kind").notNull(),
  gameCode: text("game_code"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  usedAt: bigint("used_at", { mode: "number" }),
}, table => [uniqueIndex("bingo_invite_token_unique").on(table.tokenHash)]);

export const deviceAudit = pgTable("bingo_device_audit", {
  id: text("id").primaryKey(),
  action: text("action").notNull(),
  actorId: text("actor_id").notNull(),
  targetId: text("target_id").notNull(),
  at: bigint("at", { mode: "number" }).notNull(),
});

export const adminCredentials = pgTable("bingo_admin_credentials", {
  id: text("id").primaryKey(),
  passwordHash: text("password_hash").notNull(),
  version: text("version").notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});
