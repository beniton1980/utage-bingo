import type { GameView } from "./bingo-engine.ts";

// A heartbeat must not replace the snapshot or rebuild unchanged card trees.
export function acceptSnapshot(current: GameView | null, next: GameView): GameView {
  if (!current || current.code !== next.code) return next;
  // An anonymous request may finish after the participant joined, even after
  // another guest has advanced the room version. It must not replace that
  // participant's authenticated card. Revoked credentials are handled by 401,
  // not by silently accepting a public visitor snapshot over a private view.
  if (current.role !== "visitor" && next.role === "visitor") return current;
  if (next.version > current.version ||
      (next.version === current.version && current.role === "visitor" && next.role !== "visitor")) return next;
  return current;
}
