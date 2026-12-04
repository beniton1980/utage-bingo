"use client";
import { useEffect, useMemo, useState } from "react";
import { judge, type CardOpenMode, type GameView } from "../lib/bingo-engine";
import type { PartyEvent } from "../lib/party-events";

/**
 * Hand-open card (1.7.16). A participant opens drawn numbers on their own phone.
 * Only the display on this phone changes: the server draw, judge and auto-stop are untouched.
 * A number not tapped opens by itself after the host's seconds, or when the next draw starts.
 */
const modeKey = (code: string) => "utage.v1." + code + ".open-mode";
const openedKey = (code: string, round: number) => "utage.v1." + code + ".opened." + round;
function read(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
function write(key: string, value: string) { try { localStorage.setItem(key, value); } catch {} }

function addOpened(current: { key: string; numbers: number[] }, key: string, n: number) {
  if (current.key !== key || current.numbers.includes(n)) return current;
  const numbers = [...current.numbers, n];
  write(key, JSON.stringify(numbers));
  return { key, numbers };
}

export type HandOpenTap = { number: number; key: number; kind: "hit" | "miss" };
export type HandNotice = { id: string; event: PartyEvent | null; message: string };

export function useHandOpen(game: GameView | null) {
  const card = game?.role === "player" ? game.cards[0] : undefined;
  const code = game?.code ?? "", round = game?.round ?? 0, storeKey = code ? openedKey(code, round) : "";
  const [choice, setChoice] = useState<{ code: string; mode: CardOpenMode | null }>({ code: "", mode: null });
  const [opened, setOpened] = useState<{ key: string; numbers: number[] }>({ key: "", numbers: [] });
  const [tap, setTap] = useState<HandOpenTap | null>(null);
  const [notice, setNotice] = useState<HandNotice | null>(null);

  // Load this phone's own choice and opened squares when the game or round changes.
  if (code && choice.code !== code) {
    const saved = read(modeKey(code));
    setChoice({ code, mode: saved === "auto" || saved === "tap" ? saved : null });
  }
  if (storeKey && opened.key !== storeKey) {
    let numbers: number[] = [];
    try { const parsed = JSON.parse(read(storeKey) || "[]"); if (Array.isArray(parsed)) numbers = parsed.filter(n => Number.isInteger(n)); } catch {}
    setOpened({ key: storeKey, numbers });
  }

  const mode: CardOpenMode = (choice.code === code ? choice.mode : null) ?? game?.cardOpenMode ?? "tap";
  const loaded = opened.key === storeKey && Boolean(storeKey);
  const active = Boolean(card) && mode === "tap" && game?.status !== "lobby";
  const draws = useMemo(() => game?.draws ?? [], [game?.draws]);
  const latest = draws.at(-1);
  const pendingLatest = active && loaded && latest !== undefined && Boolean(card?.cells.includes(latest))
    && !opened.numbers.includes(latest) && !game?.spin && game?.status === "playing";

  function openNumber(n: number) { setOpened(current => addOpened(current, storeKey, n)); }

  // The latest number waits for a tap, then opens quietly after the host's seconds.
  const drawAt = game?.drawAt ?? 0, serverNow = game?.serverNow ?? 0, wait = game?.tapAutoOpenMs ?? 8000;
  useEffect(() => {
    if (!pendingLatest || latest === undefined) return;
    const timer = setTimeout(() => setOpened(current => addOpened(current, storeKey, latest)), Math.max(0, wait - Math.max(0, serverNow - drawAt)));
    return () => clearTimeout(timer);
  }, [pendingLatest, latest, drawAt, serverNow, wait, storeKey]);

  // A notice disappears by itself; the celebration stays a little longer.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.event ? 4800 : 1800);
    return () => clearTimeout(timer);
  }, [notice]);

  // Everything except a still-waiting latest number counts as open.
  const visibleDraws = useMemo(() => !active ? draws : draws.filter(n => !(pendingLatest && n === latest)), [active, draws, pendingLatest, latest]);
  const local = useMemo(() => card ? judge(card.cells, visibleDraws) : null, [card, visibleDraws]);

  // Reach and bingo are announced only when the player's own card shows them.
  const [shown, setShown] = useState<{ key: string; reach: boolean; bingo: boolean } | null>(null);
  if (card && local && loaded) {
    const key = storeKey + ":" + card.id;
    const now = { key, reach: local.reach, bingo: local.winRound !== null };
    if (!shown || shown.key !== key || shown.reach !== now.reach || shown.bingo !== now.bingo) {
      setShown(now);
      if (active && shown?.key === key) {
        if (now.bingo && !shown.bingo) setNotice({ id: key + ":bingo", message: "", event: {
          key: key + ":hand-bingo", round: draws.length, eventRound: round, number: latest ?? null,
          winners: [{ id: card.id, name: card.name, kind: card.kind, winRound: card.winRound }],
          hit: false, reach: false, host: false, kind: "draw",
        } });
        else if (now.reach && !shown.reach) setNotice({ id: key + ":reach:" + draws.length, event: null, message: "リーチ！ あとひとつです。" });
      }
    }
  }

  function tapCell(n: number) {
    if (!active || n === 0) return;
    if (pendingLatest && n === latest) { openNumber(n); setTap({ number: n, key: Date.now(), kind: "hit" }); }
    else if (!draws.includes(n)) setTap({ number: n, key: Date.now(), kind: "miss" });
  }
  function changeMode(next: CardOpenMode) {
    write(modeKey(code), next);
    setChoice({ code, mode: next });
    // Returning to hand mode must never close a square that is already shown open.
    if (next === "tap" && storeKey) { setOpened({ key: storeKey, numbers: [...draws] }); write(storeKey, JSON.stringify(draws)); }
  }

  return { mode, active, visibleDraws, local, tap, tapCell, changeMode, notice, dismiss: () => setNotice(null) };
}
