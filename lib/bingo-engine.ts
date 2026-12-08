export const CAPACITY = 70;
export const DRAW_MS = 2000;
export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_ROUNDS = 20;
export const CONTROLLER_LEASE_MS = 15_000;
export const CONTROLLER_HEARTBEAT_MS = 5_000;
// isAdmin is supplied by server-side authentication, never by a command payload.
export type GameOperator = { id: string; name: string; tabId?: string; isAdmin?: boolean };
export type ControllerPoll = { id: string; tabId: string; runId: string };
export function validTabId(value: unknown): value is string { return typeof value === "string" && /^[a-zA-Z0-9_-]{16,100}$/.test(value); }
export type DrawMode = "auto" | "manual";
export type DrawDuration = 0 | 700 | 2000;
export type ContinuousInterval = 3000 | 5000 | 8000;
/** How participant phones open drawn numbers. "tap" lets players open them by hand; the server judge is unchanged. */
export type CardOpenMode = "auto" | "tap";
export type TapAutoOpen = 5000 | 8000 | 12000;
export type Card = { id: string; kind: "digital" | "paper"; name: string; cells: number[]; tokenHash?: string; status: "active" | "unassigned" | "void"; confirmed: boolean };
export type WinnerSummary = { id: string; name: string; kind: Card["kind"]; winRound: number; confirmed: boolean };
export type Celebration = { id: string; kind: "paper" | "managed"; name: string; at: number; cardIds: string[]; round: number };
export type RoundHistory = { round: number; draws: number[]; endedAt: number; winners: WinnerSummary[]; paperCelebrations: number };
type PendingDraw = { id: string; number: number; mode: DrawMode; startedAt: number; revealAt: number | null };
export type Game = {
  controller: (GameOperator & { claimId?: string }) | null;
  controllerPause: { reason: "controller-disconnected"; at: number } | null;
  version: number; code: string; title: string; ownerHash: string; createdAt: number; expiresAt: number;
  status: "lobby" | "playing" | "ended"; cards: Card[]; draws: number[]; drawAt: number; serial: number; requests: string[];
  round: number; closed: boolean; drawMode: DrawMode; drawDurationMs: DrawDuration; audioSource: "host" | "display";
  pending: PendingDraw | null; displayToken: string; displayHash: string;
  continuous: { id: string; nextDrawAt: number | null; controllerId: string; tabId: string } | null; continuousIntervalMs: ContinuousInterval;
  autoStopOnBingo: boolean; bingoPause: { drawCount: number; cardIds: string[] } | null;
  cardOpenMode: CardOpenMode; tapAutoOpenMs: TapAutoOpen;
  celebration: Celebration | null; paperCelebrations: number; history: RoundHistory[];
};
export class GameError extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status; } }
export function randomInt(max: number) {
  if (!Number.isInteger(max) || max <= 0 || max > 0x100000000) throw new Error("Invalid random range");
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % max;
}
export function secretToken() { return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join(""); }
export function createCells(): number[] {
  const result = Array<number>(25);
  for (let col = 0; col < 5; col++) {
    const pool = Array.from({ length: 15 }, (_, i) => col * 15 + i + 1);
    for (let row = 0; row < 5; row++) result[row * 5 + col] = pool.splice(randomInt(pool.length), 1)[0];
  }
  result[12] = 0;
  return result;
}
export const LINES: number[][] = [
  ...Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (_, c) => r * 5 + c)),
  ...Array.from({ length: 5 }, (_, c) => Array.from({ length: 5 }, (_, r) => r * 5 + c)),
  [0, 6, 12, 18, 24], [4, 8, 12, 16, 20],
];
export function judge(cells: number[], draws: number[]) {
  const order = new Map(draws.map((n, i) => [n, i + 1])); order.set(0, 0);
  const complete = LINES.filter(line => line.every(i => order.has(cells[i])));
  const winRound = complete.length ? Math.min(...complete.map(line => Math.max(...line.map(i => order.get(cells[i])!)))) : null;
  const reach = winRound === null && LINES.some(line => line.filter(i => !order.has(cells[i])).length === 1);
  return { winRound, reach, winningCells: [...new Set(complete.flat())] };
}
function cardFor(g: Game, kind: Card["kind"], name: string, tokenHash?: string): Card {
  let cells = createCells();
  while (g.cards.some(c => c.cells.join(",") === cells.join(","))) cells = createCells();
  const id = `${kind === "paper" ? "P" : "S"}${String(++g.serial).padStart(3, "0")}`;
  return { id, kind, name: name.trim().slice(0, 24) || id, cells, tokenHash, status: kind === "paper" ? "unassigned" : "active", confirmed: false };
}
export function initialGame(code: string, title: string, ownerHash: string, now: number): Game {
  return {
    controller: null, controllerPause: null,
    version: 0, code, title: title.trim().slice(0, 40) || "みんなのビンゴ", ownerHash, createdAt: now, expiresAt: now + RETENTION_MS,
    status: "lobby", cards: [], draws: [], drawAt: 0, serial: 0, requests: [], round: 1, closed: false,
    drawMode: "auto", drawDurationMs: DRAW_MS, audioSource: "host", pending: null, displayToken: secretToken(), displayHash: "",
    continuous: null, continuousIntervalMs: 5000, autoStopOnBingo: true, bingoPause: null, cardOpenMode: "tap", tapAutoOpenMs: 8000,
    celebration: null, paperCelebrations: 0, history: [],
  };
}
/** Upgrade stored v1 JSON without changing participants, results, or retention. Store persists it under CAS. */
export function normalizeGame(g: Game): boolean {
  let changed = false;
  if (g.controller === undefined) { g.controller = null; changed = true; }
  const defaults = { round: 1, closed: false, drawMode: "auto", drawDurationMs: DRAW_MS, audioSource: "host", pending: null, continuous: null, continuousIntervalMs: 5000, autoStopOnBingo: true, bingoPause: null, cardOpenMode: "tap", tapAutoOpenMs: 8000, controllerPause: null, displayHash: "", celebration: null, paperCelebrations: 0, history: [] };
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in g)) { (g as unknown as Record<string, unknown>)[key] = value; changed = true; }
  }
  if (!g.displayToken) { g.displayToken = secretToken(); changed = true; }
  return changed;
}
function revealDraw(g: Game, now: number) {
  const pending = g.pending;
  if (!pending) return;
  g.draws.push(pending.number);
  g.pending = null;
  g.drawAt = now;
  // Judge only first-time winners on this committed draw. Existing winners
  // must not immediately stop a resumed run; all ties pause together.
  if (g.continuous && g.autoStopOnBingo) {
    const cardIds = g.cards.filter(c => c.status === "active" && judge(c.cells, g.draws).winRound === g.draws.length).map(c => c.id);
    if (cardIds.length) { g.continuous = null; g.bingoPause = { drawCount: g.draws.length, cardIds }; }
  }
  if (g.draws.length === 75) { g.status = "ended"; g.continuous = null; }
}
function beginDraw(g: Game, id: string, mode: DrawMode, now: number) {
  const remaining = Array.from({ length: 75 }, (_, i) => i + 1).filter(n => !g.draws.includes(n));
  g.pending = { id, number: remaining[randomInt(remaining.length)], mode, startedAt: now, revealAt: mode === "auto" ? now + g.drawDurationMs : null };
  g.celebration = null;
  g.bingoPause = null;
  if (g.continuous) g.continuous.nextDrawAt = null;
  if (g.pending.revealAt === now) {
    revealDraw(g, now);
    if (g.continuous) g.continuous.nextDrawAt = now + g.continuousIntervalMs;
  }
}
/** Only the persisted server state reveals a number. Views never reveal by client time. */
export function advanceGame(g: Game, now = Date.now(), controllerPoll?: ControllerPoll, heartbeatAt: number | null = null): boolean {
  if (g.closed || g.status !== "playing" || now >= g.expiresAt) return false;
  let changed = false;
  if (g.continuous && (!validTabId(g.continuous.tabId) || g.continuous.controllerId !== g.controller?.id
    || g.continuous.tabId !== g.controller?.tabId || heartbeatAt === null || !Number.isSafeInteger(heartbeatAt)
    || heartbeatAt > now + 1000 || now - heartbeatAt >= CONTROLLER_LEASE_MS)) {
    // Missing metadata in an old open game is never upgraded into a live lease.
    // Keep an already selected number and its reveal time; only its successor is cancelled.
    g.continuous = null;
    g.controllerPause = { reason: "controller-disconnected", at: now };
    changed = true;
  }
  const pending = g.pending;
  if (pending && pending.revealAt !== null && now >= pending.revealAt) {
    // Preserve its scheduled time even if every browser was temporarily away;
    // reconnecting later must not turn an old result into a fresh celebration.
    revealDraw(g, pending.revealAt);
    // Always leave a full reading interval after this commit. Reconnection
    // advances one transition, never a backlog of unseen numbers.
    if (g.continuous) g.continuous.nextDrawAt = now + g.continuousIntervalMs;
    g.version++;
    return true;
  }
  if (controllerPoll && g.controller?.id === controllerPoll.id && g.controller.tabId === controllerPoll.tabId
    && g.continuous?.controllerId === controllerPoll.id && g.continuous.tabId === controllerPoll.tabId
    && g.continuous.id === controllerPoll.runId && !pending && g.continuous.nextDrawAt != null && now >= g.continuous.nextDrawAt) {
    beginDraw(g, `continuous-${g.continuous.id}-${g.draws.length}`, "auto", now);
    g.version++;
    return true;
  }
  if (changed) g.version++;
  return changed;
}
function winnerSummaries(g: Game): WinnerSummary[] {
  return g.cards.filter(c => c.status === "active").flatMap(c => {
    const result = judge(c.cells, g.draws);
    return result.winRound === null ? [] : [{ id: c.id, name: c.name, kind: c.kind, winRound: result.winRound, confirmed: c.confirmed }];
  }).sort((a, b) => a.winRound - b.winRound || a.id.localeCompare(b.id));
}
function archiveRound(g: Game, now: number) {
  const record = { round: g.round, draws: [...g.draws], endedAt: now, winners: winnerSummaries(g), paperCelebrations: g.paperCelebrations };
  const previous = g.history.findIndex(h => h.round === g.round);
  if (previous >= 0) g.history[previous] = record;
  else g.history.push(record);
}
function ensureNoSpin(g: Game) { if (g.pending) throw new GameError("抽選中です。ストップして番号を確認してください。", 409); }
function ensureNotContinuous(g: Game) { if (g.continuous) throw new GameError("連続抽選をストップしてから操作してください。", 409); }
function stopForAdminEnd(g: Game, now: number) {
  g.continuous = null;
  // Keep the number already selected, including a manual/held draw. Never redraw.
  if (g.pending) revealDraw(g, now);
  g.controller = null; g.controllerPause = null; g.bingoPause = null; g.celebration = null;
}
export type Command = {
  type: string; requestId: string; expectedRound?: number; expectedDrawCount?: number;
  name?: string; count?: number; cardId?: string; cardIds?: string[]; status?: string;
  mode?: DrawMode; durationMs?: DrawDuration; audioSource?: "host" | "display";
  intervalMs?: ContinuousInterval; continuousId?: string; autoStopOnBingo?: boolean;
  cardOpenMode?: CardOpenMode; tapAutoOpenMs?: TapAutoOpen;
  expectedControllerId?: string | null;
  expectedControllerClaimId?: string | null;
};
export function applyCommand(g: Game, actor: string, cmd: Command, now = Date.now(), operator?: GameOperator): boolean {
  normalizeGame(g);
  if (now >= g.expiresAt) throw new GameError("このゲームは保存期限を過ぎています。", 410);
  const host = Boolean(actor) && actor === g.ownerHash;
  if (cmd.type !== "join" && !host) throw new GameError("幹事の操作権限が必要です。", 403);
  if (typeof cmd.requestId !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(cmd.requestId)) throw new GameError("操作を確認できません。画面を開き直してください。");
  if (g.requests.includes(cmd.requestId)) return false;
  if (cmd.type !== "join" && cmd.expectedRound !== g.round) throw new GameError("ラウンドが更新されました。最新の画面を確認してください。", 409);
  if (g.closed) throw new GameError("このイベントは終了しています。結果をご確認ください。", 409);
  const adminEnd = host && operator?.isAdmin === true && (cmd.type === "end" || cmd.type === "close-event");
  if (host && operator && !adminEnd && ["start", "start-continuous", "draw", "set-draw-mode", "end", "next-round", "close-event"].includes(cmd.type)) {
    if (g.controller && (g.controller.id !== operator.id || g.controller.tabId !== operator.tabId)) throw new GameError("別の端末・画面が抽選を担当しています。停止中に「この端末で担当」を押してください。", 409);
    g.controller ||= { id: operator.id, name: operator.name, claimId: cmd.requestId, ...(operator.tabId ? { tabId: operator.tabId } : {}) };
  }
  if (cmd.type === "take-control") {
    if (!operator || !validTabId(operator.tabId)) throw new GameError("画面を開き直してから、抽選担当を選んでください。", 409);
    ensureNotContinuous(g); ensureNoSpin(g);
    if (cmd.expectedControllerId !== (g.controller?.id ?? null) || (cmd.expectedControllerClaimId ?? null) !== (g.controller?.claimId ?? null)) throw new GameError("抽選担当が変わりました。最新の画面で確認してください。", 409);
    g.controller = { id: operator.id, name: operator.name, tabId: operator.tabId, claimId: cmd.requestId };
  } else if (cmd.type === "join") {
    if (!actor || host || actor === g.displayHash) throw new GameError("参加者用の画面から参加してください。", 403);
    if (g.cards.some(c => c.tokenHash === actor && c.status === "active")) return false;
    if (g.status !== "lobby") throw new GameError("このラウンドの受付は終了しました。次のラウンドの受付をお待ちください。", 409);
    if (g.cards.filter(c => c.status !== "void").length >= CAPACITY) throw new GameError("70人分のカードが発行済みです。幹事にお知らせください。", 409);
    g.cards.push(cardFor(g, "digital", String(cmd.name || ""), actor));
  } else if (cmd.type === "paper") {
    if (g.status !== "lobby") throw new GameError("紙カードの発行は開始前に行ってください。", 409);
    if (!Number.isInteger(cmd.count) || cmd.count! < 1 || cmd.count! > CAPACITY) throw new GameError("枚数は1〜70で指定してください。");
    if (g.cards.filter(c => c.status !== "void").length + cmd.count! > CAPACITY) throw new GameError("スマホとアプリ発行の紙を合わせて70枚まで発行できます。", 409);
    if (g.serial + cmd.count! > g.round * 280) throw new GameError("このラウンドの再発行回数の上限です。", 409);
    for (let i = 0; i < cmd.count!; i++) g.cards.push(cardFor(g, "paper", ""));
  } else if (cmd.type === "paper-status") {
    if (g.status !== "lobby") throw new GameError("配布登録は開始前に行ってください。", 409);
    const card = g.cards.find(c => c.id === cmd.cardId && c.kind === "paper");
    if (!card || card.status === "void") throw new GameError("有効な紙カードが見つかりません。", 404);
    if (!["active", "unassigned", "void"].includes(cmd.status || "")) throw new GameError("配布状態が不正です。");
    card.status = cmd.status as Card["status"];
  } else if (cmd.type === "start") {
    if (g.status !== "lobby") throw new GameError("このラウンドはすでに開始・終了しています。", 409);
    if (!g.cards.some(c => c.status === "active")) throw new GameError("参加者の受付、またはアプリ発行紙の配布登録をしてください。");
    g.cards.forEach(c => { if (c.status === "unassigned") c.status = "void"; });
    g.status = "playing";
  } else if (cmd.type === "set-draw-mode") {
    ensureNotContinuous(g);
    ensureNoSpin(g);
    if (cmd.mode !== "auto" && cmd.mode !== "manual") throw new GameError("抽選の止め方を選んでください。");
    if (cmd.durationMs !== undefined && ![0, 700, 2000].includes(cmd.durationMs)) throw new GameError("演出時間を確認してください。");
    g.drawMode = cmd.mode;
    if (cmd.durationMs !== undefined) g.drawDurationMs = cmd.durationMs;
  } else if (cmd.type === "set-continuous-interval") {
    if (![3000, 5000, 8000].includes(cmd.intervalMs!)) throw new GameError("次の抽選までの間隔を選んでください。");
    g.continuousIntervalMs = cmd.intervalMs!;
    // Restart the visible-number wait; changing tempo must not immediately draw.
    if (g.continuous?.nextDrawAt != null) g.continuous.nextDrawAt = now + cmd.intervalMs!;
  } else if (cmd.type === "start-continuous") {
    if (!operator || !validTabId(operator.tabId)) throw new GameError("連続抽選の画面を更新してから、もう一度開始してください。", 409);
    if (g.status !== "playing" || g.draws.length >= 75) throw new GameError("現在は抽選できません。", 409);
    if (g.continuous) return false;
    ensureNoSpin(g);
    if (cmd.expectedDrawCount !== g.draws.length) throw new GameError("抽選結果が更新されました。今回の番号を確認してください。", 409);
    if (g.drawAt && now - g.drawAt < 700) throw new GameError("今回の番号を確認してから次へ進めてください。", 409);
    g.controllerPause = null;
    g.continuous = { id: cmd.requestId, nextDrawAt: null, controllerId: operator.id, tabId: operator.tabId };
    beginDraw(g, `continuous-${cmd.requestId}-${g.draws.length}`, "auto", now);
  } else if (cmd.type === "set-bingo-auto-stop") {
    ensureNotContinuous(g); ensureNoSpin(g);
    if (typeof cmd.autoStopOnBingo !== "boolean") throw new GameError("ビンゴ時の停止設定を確認してください。");
    g.autoStopOnBingo = cmd.autoStopOnBingo;
  } else if (cmd.type === "set-card-open") {
    // Initial setting for participant phones. Fixed while a round is played; players may still switch on their own phone.
    if (g.status !== "lobby") throw new GameError("カードの開け方はゲーム開始前に設定してください。", 409);
    if (cmd.cardOpenMode !== "auto" && cmd.cardOpenMode !== "tap") throw new GameError("カードの開け方を選んでください。");
    if (cmd.tapAutoOpenMs !== undefined && ![5000, 8000, 12000].includes(cmd.tapAutoOpenMs)) throw new GameError("自動で開くまでの秒数を選んでください。");
    g.cardOpenMode = cmd.cardOpenMode;
    if (cmd.tapAutoOpenMs !== undefined) g.tapAutoOpenMs = cmd.tapAutoOpenMs;
  } else if (cmd.type === "stop-continuous") {
    if (!g.continuous) return false;
    if (cmd.continuousId !== g.continuous.id) throw new GameError("連続抽選が再開されています。最新の画面からストップしてください。", 409);
    // A stop must work even when the host's draw count lags behind the venue.
    // Finish only the draw already selected; cancel the next one atomically.
    g.continuous = null;
    if (g.pending) revealDraw(g, now);
  } else if (cmd.type === "set-audio-source") {
    if (cmd.audioSource !== "host" && cmd.audioSource !== "display") throw new GameError("音を出す画面を選んでください。");
    g.audioSource = cmd.audioSource;
  } else if (cmd.type === "draw") {
    ensureNotContinuous(g);
    if (g.status !== "playing" || g.draws.length >= 75) throw new GameError("現在は抽選できません。", 409);
    ensureNoSpin(g);
    if (cmd.expectedDrawCount !== g.draws.length) throw new GameError("抽選結果が更新されました。今回の番号を確認してください。", 409);
    if (g.drawAt && now - g.drawAt < 700) throw new GameError("今回の番号を確認してから次へ進めてください。", 409);
    g.controllerPause = null;
    beginDraw(g, cmd.requestId, g.drawMode, now);
  } else if (cmd.type === "hold" || cmd.type === "stop") {
    // A tap can reach the server just after its automatic reveal. Refresh the
    // already committed result without treating that harmless race as a failure.
    if (!g.pending && cmd.expectedDrawCount === g.draws.length - 1 && g.draws.length > 0) return false;
    if (g.status !== "playing" || !g.pending) throw new GameError("抽選中の番号はありません。最新の画面をご確認ください。", 409);
    if (cmd.expectedDrawCount !== g.draws.length) throw new GameError("抽選結果が更新されました。今回の番号を確認してください。", 409);
    if (cmd.type === "hold") { ensureNotContinuous(g); g.pending.mode = "manual"; g.pending.revealAt = null; }
    else { g.continuous = null; revealDraw(g, now); }
  } else if (cmd.type === "confirm") {
    const card = g.cards.find(c => c.id === cmd.cardId && c.status === "active");
    if (!card || judge(card.cells, g.draws).winRound === null) throw new GameError("ビンゴ成立済みのカードを選んでください。");
    card.confirmed = true;
  } else if (cmd.type === "paper-celebrate") {
    ensureNotContinuous(g);
    if (g.status === "lobby") throw new GameError("ゲームを始めてからお祝いできます。", 409);
    ensureNoSpin(g);
    if (g.paperCelebrations >= 500) throw new GameError("このラウンドのお祝い回数の上限です。", 409);
    g.celebration = { id: cmd.requestId, kind: "paper", name: String(cmd.name || "").trim().slice(0, 24) || "紙カードのお客様", at: now, cardIds: [], round: g.round };
    g.paperCelebrations++;
  } else if (cmd.type === "present-winners") {
    ensureNotContinuous(g);
    ensureNoSpin(g);
    const all = winnerSummaries(g);
    if (cmd.cardIds !== undefined && (!Array.isArray(cmd.cardIds) || cmd.cardIds.length > CAPACITY || cmd.cardIds.some(id => typeof id !== "string"))) throw new GameError("紹介する当選者をご確認ください。");
    const latestWinningDraw = Math.max(0, ...all.map(c => c.winRound));
    const selected = cmd.cardIds ? all.filter(c => cmd.cardIds!.includes(c.id)) : all.filter(c => c.winRound === latestWinningDraw);
    if (!selected.length || (cmd.cardIds && selected.length !== new Set(cmd.cardIds).size)) throw new GameError("ビンゴ成立済みの方を選んでください。");
    const name = selected.slice(0, 4).map(c => c.name).join("、") + (selected.length > 4 ? ` ほか${selected.length - 4}人` : "");
    g.celebration = { id: cmd.requestId, kind: "managed", name, at: now, cardIds: selected.map(c => c.id), round: g.round };
  } else if (cmd.type === "end") {
    if (g.status === "ended") return false;
    if (g.status !== "playing") throw new GameError("開始しているラウンドを終了してください。", 409);
    if (adminEnd) stopForAdminEnd(g, now);
    else { ensureNotContinuous(g); ensureNoSpin(g); }
    g.status = "ended";
  } else if (cmd.type === "next-round") {
    if (g.status !== "ended") throw new GameError("現在のラウンドを終了してから次へ進んでください。", 409);
    if (g.round >= MAX_ROUNDS) throw new GameError("1イベントは20ラウンドまでです。新しいイベントをご用意ください。", 409);
    archiveRound(g, now);
    const players = g.cards.filter(c => c.kind === "digital" && c.status === "active");
    g.round++; g.status = "lobby"; g.draws = []; g.drawAt = 0; g.pending = null; g.continuous = null; g.bingoPause = null; g.controllerPause = null; g.celebration = null; g.paperCelebrations = 0;
    g.cards = [];
    for (const player of players) {
      const fresh = cardFor(g, "digital", player.name, player.tokenHash);
      g.cards.push(fresh);
    }
  } else if (cmd.type === "close-event") {
    if (adminEnd) stopForAdminEnd(g, now);
    else { ensureNotContinuous(g); ensureNoSpin(g); }
    if (g.status !== "lobby") archiveRound(g, now);
    g.status = "ended"; g.closed = true;
  } else throw new GameError("この操作には対応していません。");
  g.version++; g.requests.push(cmd.requestId); g.requests = g.requests.slice(-600);
  return true;
}
export function roleFor(g: Game, actor: string): "host" | "display" | "player" | "visitor" {
  if (actor && actor === g.ownerHash) return "host";
  if (actor && actor === g.displayHash) return "display";
  return g.cards.some(c => c.tokenHash === actor && c.status === "active") ? "player" : "visitor";
}
export function viewGame(g: Game, actor: string, now = Date.now(), operatorId?: string, operatorTabId?: string) {
  normalizeGame(g);
  const role = roleFor(g, actor);
  const active = g.cards.filter(c => c.status === "active");
  const visible = role === "host" ? g.cards : role === "player" ? active.filter(c => c.tokenHash === actor) : [];
  const cards = visible.map(({ tokenHash: _secret, ...card }) => ({ ...card, ...judge(card.cells, g.draws) }));
  const informed = role !== "visitor";
  const presenters = role === "host" || role === "display";
  return {
    controller: role === "host" && g.controller ? { id: g.controller.id, name: g.controller.name, claimId: g.controller.claimId ?? null, isCurrent: validTabId(operatorTabId) && g.controller.id === operatorId && g.controller.tabId === operatorTabId } : null,
    controllerPause: presenters && g.controllerPause ? { ...g.controllerPause } : null,
    version: g.version, code: g.code, title: g.title, createdAt: g.createdAt, expiresAt: g.expiresAt, status: g.status,
    round: g.round, closed: g.closed, drawMode: g.drawMode, drawDurationMs: g.drawDurationMs, audioSource: g.audioSource,
    continuous: informed && g.continuous ? { id: g.continuous.id, nextDrawAt: g.continuous.nextDrawAt } : null, continuousIntervalMs: g.continuousIntervalMs,
    autoStopOnBingo: g.autoStopOnBingo, cardOpenMode: g.cardOpenMode, tapAutoOpenMs: g.tapAutoOpenMs,
    bingoPause: presenters && g.bingoPause ? { ...g.bingoPause, cardIds: [...g.bingoPause.cardIds] } : null,
    draws: informed ? [...g.draws] : [], drawAt: informed ? g.drawAt : 0, serverNow: now, role, cards,
    spin: informed && g.pending ? { id: g.pending.id, mode: g.pending.mode, startedAt: g.pending.startedAt, revealAt: g.pending.revealAt } : null,
    counts: { digital: active.filter(c => c.kind === "digital").length, paper: active.filter(c => c.kind === "paper").length, reserved: g.cards.filter(c => c.status === "unassigned").length, total: g.cards.filter(c => c.status !== "void").length },
    reachCount: informed ? active.filter(c => judge(c.cells, g.draws).reach).length : 0,
    winners: presenters ? winnerSummaries(g).length : undefined,
    winnerSummaries: presenters ? winnerSummaries(g) : [],
    displayToken: role === "host" ? g.displayToken : undefined,
    celebration: informed && g.celebration ? { ...g.celebration, cardIds: [...g.celebration.cardIds] } : null,
    history: role === "host" ? structuredClone(g.history) : [],
  };
}
export type GameView = ReturnType<typeof viewGame>;
export function pollView(g: Game, actor: string, version: string | null, role: string | null) {
  if (actor && actor !== g.ownerHash && actor !== g.displayHash && !g.cards.some(c => c.tokenHash === actor)) throw new GameError("この復帰情報はこのゲームでは使えません。", 401);
  return version === String(g.version) && role === roleFor(g, actor) ? null : viewGame(g, actor);
}
export type CardView = GameView["cards"][number];
export async function hashToken(token: string) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map(n => n.toString(16).padStart(2, "0")).join(""); }
