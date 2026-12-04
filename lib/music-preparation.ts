import { musicTrack, type MusicTrack } from "./party-music.ts";

/** Stream the local licensed recording; never synthesize music or preload it on participant screens. */
export type PrepareMusic = (track: MusicTrack) => HTMLAudioElement;
export const prepareMusic: PrepareMusic = track => {
  const element = new Audio(musicTrack(track).src);
  element.preload = "none";
  element.loop = true;
  return element;
};
