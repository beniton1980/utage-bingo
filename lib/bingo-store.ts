import { advanceGame, applyCommand, CONTROLLER_HEARTBEAT_MS, CONTROLLER_LEASE_MS, GameError, hashToken, initialGame, normalizeGame, randomInt, validTabId, viewGame, type Command, type ControllerPoll, type Game, type GameOperator } from "./bingo-engine.ts";

/** Narrow SQL interface shared by node-postgres and isolated integration tests. */
export interface BingoDatabase {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: Row[]; rowCount: number | null }>;
}

type RecordRow = { code: string; data: Game; revision: number; expires_at: string | number; controller_heartbeat_at: string | number | null };
type PollRow = { expires_at: string | number; authorized: boolean; role: string; needs_advance: boolean; data: Game | null };
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export async function cleanup(db: BingoDatabase) {
  await db.query("DELETE FROM bingo_games WHERE expires_at <= $1", [Date.now()]);
}

async function checkExpiry(db: BingoDatabase, code: string, expiresAt: string | number) {
  if (Number(expiresAt) <= Date.now()) {
    await db.query("DELETE FROM bingo_games WHERE code = $1 AND expires_at <= $2", [code, Date.now()]);
    throw new GameError("このゲームは保存期限を過ぎています。", 410);
  }
}

async function persist(db: BingoDatabase, row: RecordRow, game: Game, heartbeatAt = row.controller_heartbeat_at) {
  const result = await db.query<{ revision: number }>(
    "UPDATE bingo_games SET data = $1::jsonb, revision = revision + 1, controller_heartbeat_at = $5 WHERE code = $2 AND revision = $3 AND expires_at > $4 RETURNING revision",
    [JSON.stringify(game), row.code, row.revision, Date.now(), game.continuous ? heartbeatAt : null],
  );
  return result.rowCount ? result.rows[0].revision : null;
}

/** Reads resolve elapsed automatic spins under the same CAS used for commands. */
export async function readGame(db: BingoDatabase, code: string, controllerPoll?: ControllerPoll) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const { rows: [row] } = await db.query<RecordRow>(
      "SELECT code, data, revision, expires_at, controller_heartbeat_at FROM bingo_games WHERE code = $1", [code],
    );
    if (!row) throw new GameError("ゲームが見つかりません。参加コードをご確認ください。", 404);
    await checkExpiry(db, code, row.expires_at);
    const game = row.data;
    let upgraded = normalizeGame(game);
    if (!game.displayHash) { game.displayHash = await hashToken(game.displayToken); upgraded = true; }
    if (upgraded) game.version++;
    const advanced = advanceGame(game, Date.now(), controllerPoll, row.controller_heartbeat_at === null ? null : Number(row.controller_heartbeat_at));
    if (!upgraded && !advanced) return { row, game };
    const revision = await persist(db, row, game);
    if (revision !== null) return { row: { ...row, data: game, revision, controller_heartbeat_at: game.continuous ? row.controller_heartbeat_at : null }, game };
    await new Promise(resolve => setTimeout(resolve, 5 + randomInt(20)));
  }
  throw new GameError("更新が集中しています。少し待ってからもう一度お試しください。", 503);
}

/**
 * Authenticate and compare the client snapshot before transferring the game JSON.
 * Unchanged polls use one compact SQL result. Elapsed draws are committed once;
 * the selected number never appears in a response before that commit.
 */
export async function pollGame(db: BingoDatabase, code: string, actor: string, version: string | null, role: string | null, allowHost = true, operatorId?: string, operatorTabId?: string, heartbeatRunId?: string) {
  const controllerPoll = allowHost && operatorId && validTabId(operatorTabId) && validTabId(heartbeatRunId)
    ? { id: operatorId, tabId: operatorTabId, runId: heartbeatRunId } : undefined;
  const { rows: [row] } = await db.query<PollRow>(`
    WITH heartbeat AS (
      UPDATE bingo_games SET controller_heartbeat_at = $5, revision = revision + 1
      WHERE code = $1 AND expires_at > $5 AND owner_hash = $2 AND $6
        AND $7 <> '' AND $8 <> '' AND $9 <> ''
        AND data->>'status' = 'playing' AND NOT COALESCE((data->>'closed')::boolean, false)
        AND data#>>'{controller,id}' = $7 AND data#>>'{controller,tabId}' = $8
        AND data#>>'{continuous,id}' = $9 AND data#>>'{continuous,controllerId}' = $7 AND data#>>'{continuous,tabId}' = $8
        AND controller_heartbeat_at > $5 - $10::bigint AND controller_heartbeat_at <= $5 - $11::bigint
      RETURNING revision
    ), state AS (
      SELECT expires_at, data,
        CASE
          WHEN owner_hash = $2 AND $2 <> '' THEN 'host'
          WHEN data->>'displayHash' = $2 AND $2 <> '' THEN 'display'
          WHEN EXISTS (
            SELECT 1 FROM jsonb_array_elements(data->'cards') AS card
            WHERE card->>'tokenHash' = $2 AND card->>'status' = 'active'
          ) THEN 'player'
          ELSE 'visitor'
        END AS role,
        ($2 = '' OR (owner_hash = $2 AND $6) OR (data->>'displayHash' = $2 AND $2 <> '') OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(data->'cards') AS card
          WHERE card->>'tokenHash' = $2
        )) AS authorized,
        (COALESCE((data->'pending'->>'revealAt')::bigint <= $5, false)
          OR (data->'continuous' IS NOT NULL AND data->'continuous' <> 'null'::jsonb AND (
            controller_heartbeat_at IS NULL OR controller_heartbeat_at <= $5 - $10::bigint OR controller_heartbeat_at > $5 + 1000
            OR NOT COALESCE(data#>>'{continuous,tabId}' ~ '^[a-zA-Z0-9_-]{16,100}$'
              AND data#>>'{continuous,tabId}' = data#>>'{controller,tabId}'
              AND data#>>'{continuous,controllerId}' = data#>>'{controller,id}', false)
          ))
          OR (owner_hash = $2 AND $6 AND $7 <> '' AND $8 <> '' AND $9 <> ''
            AND data#>>'{controller,id}' = $7 AND data#>>'{controller,tabId}' = $8
            AND data#>>'{continuous,id}' = $9 AND data#>>'{continuous,controllerId}' = $7 AND data#>>'{continuous,tabId}' = $8
            AND COALESCE((data->'continuous'->>'nextDrawAt')::bigint <= $5, false))
          OR NOT (data ? 'autoStopOnBingo') OR NOT (data ? 'continuous') OR NOT (data ? 'controllerPause') OR NOT (data ? 'round') OR COALESCE(data->>'displayHash', '') = '') AS needs_advance
      FROM bingo_games WHERE code = $1
    )
    SELECT expires_at, authorized, role, needs_advance,
      CASE WHEN expires_at > $5 AND authorized
        AND (needs_advance OR NOT COALESCE(data->>'version' = $3 AND role = $4, false))
        -- 1.7.15: prize display was removed. Games saved earlier may still hold prize data
        -- (including images); it is left in storage but never transferred.
        THEN CASE WHEN role = 'host' OR needs_advance THEN data - 'prizes' - 'featuredPrizeId' ELSE
          (data - 'prizes' - 'featuredPrizeId') || jsonb_build_object('history', '[]'::jsonb) END
        ELSE NULL END AS data
    FROM state
  `, [code, actor, version, role, Date.now(), allowHost, controllerPoll?.id ?? "", controllerPoll?.tabId ?? "", controllerPoll?.runId ?? "", CONTROLLER_LEASE_MS, CONTROLLER_HEARTBEAT_MS]);
  if (!row) throw new GameError("ゲームが見つかりません。参加コードをご確認ください。", 404);
  await checkExpiry(db, code, row.expires_at);
  if (row.role === "host" && !allowHost) throw new GameError("幹事としてログインしてください。", 401);
  if (!row.authorized) throw new GameError("この復帰情報はこのゲームでは使えません。", 401);
  if (!row.data) return null;
  const game = row.needs_advance ? (await readGame(db, code, row.role === "host" ? controllerPoll : undefined)).game : row.data;
  return viewGame(game, actor, Date.now(), operatorId, operatorTabId);
}

export async function createGame(db: BingoDatabase, ownerHash: string, title: string) {
  const { rows: [old] } = await db.query<{ code: string }>(
    "SELECT code FROM bingo_games WHERE owner_hash = $1 AND expires_at > $2", [ownerHash, Date.now()],
  );
  if (old) return viewGame((await readGame(db, old.code)).game, ownerHash);
  // A retried creation may reuse the browser's token after an old game expired.
  await db.query("DELETE FROM bingo_games WHERE owner_hash = $1 AND expires_at <= $2", [ownerHash, Date.now()]);
  for (let i = 0; i < 8; i++) {
    const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join("");
    const game = initialGame(code, title, ownerHash, Date.now());
    game.displayHash = await hashToken(game.displayToken);
    const result = await db.query(
      "INSERT INTO bingo_games (code, owner_hash, data, revision, expires_at) VALUES ($1, $2, $3::jsonb, 0, $4) ON CONFLICT DO NOTHING RETURNING code",
      [code, ownerHash, JSON.stringify(game), game.expiresAt],
    );
    if (result.rowCount) return viewGame(game, ownerHash);
    const { rows: [existing] } = await db.query<{ code: string }>(
      "SELECT code FROM bingo_games WHERE owner_hash = $1", [ownerHash],
    );
    if (existing) return viewGame((await readGame(db, existing.code)).game, ownerHash);
  }
  throw new GameError("ゲームの作成が混み合っています。もう一度お試しください。", 503);
}

export async function commandGame(db: BingoDatabase, code: string, actor: string, cmd: Command, operator?: GameOperator) {
  // Re-read on a lost CAS. Round/draw preconditions and request IDs reject stale
  // controls and keep retries from picking or publishing another number.
  for (let attempt = 0; attempt < 80; attempt++) {
    // A stop arriving during the display interval must not start another draw
    // simply because its scheduled start is now due. Concurrent starts use CAS.
    const { row, game } = await readGame(db, code);
    const previousRun = game.continuous?.id;
    const now = Date.now();
    if (!applyCommand(game, actor, cmd, now, operator)) return viewGame(game, actor, now, operator?.id, operator?.tabId);
    const heartbeatAt = game.continuous && game.continuous.id !== previousRun ? now : row.controller_heartbeat_at;
    const revision = await persist(db, row, game, heartbeatAt);
    if (revision !== null) return viewGame(game, actor, Date.now(), operator?.id, operator?.tabId);
    await new Promise(resolve => setTimeout(resolve, 15 + randomInt(50)));
  }
  throw new GameError("参加が集中しています。同じ画面でもう一度お試しください。", 503);
}
