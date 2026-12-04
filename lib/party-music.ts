/** Exact author recordings. Provenance and license evidence: docs/AUDIO-LICENSES.md. */
export const MUSIC_TRACKS = [
  {
    id: "lobby",
    title: "Lobby Time",
    label: "ラウンジ",
    description: "ヴィブラフォンとピアノのジャズ",
    src: "/audio/lobby-time.mp3",
    source: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600054",
    seconds: 193.201656,
    sha256: "bc47dc1f1a0b1fe4ff631cee89ca3987b8f7b52f533d06233665d51300331beb",
  },
  {
    id: "carefree",
    title: "Carefree",
    label: "明るいアコースティック",
    description: "ウクレレと軽いパーカッション",
    src: "/audio/carefree.mp3",
    source: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400037",
    seconds: 205.139625,
    sha256: "8433b770a630d9b1594fd484442c677907ece899a4d149954cd2e74fd733e311",
  },
] as const;

export type MusicTrack = typeof MUSIC_TRACKS[number]["id"];
export const DEFAULT_MUSIC_TRACK: MusicTrack = "lobby";
export const MUSIC_AUTHOR = "Kevin MacLeod";
export const MUSIC_LICENSE = "https://creativecommons.org/licenses/by/4.0/";
export function isMusicTrack(value: unknown): value is MusicTrack {
  return MUSIC_TRACKS.some(track => track.id === value);
}
export function musicTrack(id: MusicTrack) {
  return MUSIC_TRACKS.find(track => track.id === id)!;
}
