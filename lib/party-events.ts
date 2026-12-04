import type { GameView } from "./bingo-engine";

export type PartyWinner = { id: string; name: string; kind: "digital" | "paper"; winRound: number | null };
export type PartyEvent = {
  key: string;
  round: number;
  eventRound: number;
  number: number | null;
  winners: PartyWinner[];
  hit: boolean;
  reach: boolean;
  host: boolean;
  kind: "draw" | "paper" | "managed";
  name?: string;
};

/** Celebrate only live changes within one round, never reload/catch-up history. */
export function partyEvent(previous: GameView | null, next: GameView): PartyEvent | null {
  if (!previous || previous.code !== next.code || previous.role !== next.role
    || previous.round !== next.round || next.role === "visitor") return null;
  const announcement = next.celebration;
  if (announcement && announcement.id !== previous.celebration?.id
    && announcement.round === next.round
    && next.serverNow >= announcement.at && next.serverNow - announcement.at <= 6000) {
    const visible = next.role === "player" ? next.cards : next.winnerSummaries;
    return {
      key: next.code + ":" + next.round + ":announcement:" + announcement.id,
      round: next.draws.length, eventRound: next.round, number: next.draws.at(-1) ?? null,
      winners: visible.filter(card => announcement.cardIds.includes(card.id)),
      hit: false, reach: false, host: next.role !== "player",
      kind: announcement.kind, name: announcement.name,
    };
  }
  if (next.draws.length !== previous.draws.length + 1
    || next.serverNow - next.drawAt > 6000 || next.serverNow < next.drawAt) return null;
  const round = next.draws.length;
  const number = next.draws[round - 1];
  const winners = next.role === "player"
    ? next.cards.filter(card => card.status === "active" && card.winRound === round)
    : next.winnerSummaries.filter(card => card.winRound === round);
  const own = next.role === "player" ? next.cards[0] : undefined;
  return {
    key: next.code + ":" + next.round + ":draw:" + round, round, eventRound: next.round,
    number, winners, hit: Boolean(own?.cells.includes(number)),
    reach: Boolean(own?.reach && !previous.cards[0]?.reach), host: next.role !== "player", kind: "draw",
  };
}
