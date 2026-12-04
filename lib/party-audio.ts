import { DEFAULT_MUSIC_TRACK, type MusicTrack } from "./party-music.ts";
import { prepareMusic, type PrepareMusic } from "./music-preparation.ts";

type Recording = { element: HTMLAudioElement; node: MediaElementAudioSourceNode };
const clamp = (value: number) => Math.max(0, Math.min(1, value));
/** 1.7.16: effects default 35% -> 70% and cue tones about twice as loud (about +12dB in total). */
export const DEFAULT_EFFECTS_LEVEL = .7;
const CUE_LEVEL = .45, ROLL_LEVEL = .33;

export class PartyAudio {
  readonly context: AudioContext;
  private master: GainNode;
  private music: GainNode;
  private effects: GainNode;
  private source: Recording | null = null;
  private recordings = new Map<MusicTrack, Recording>();
  private track: MusicTrack = DEFAULT_MUSIC_TRACK;
  private musicRequest = 0;
  private musicLevel = .2;
  private disposed = false;
  private prepare: PrepareMusic;
  private cues = new Set<OscillatorNode>();
  private rollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(prepare: PrepareMusic = prepareMusic) {
    this.prepare = prepare;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.context = new Ctx();
    this.master = this.context.createGain(); this.master.gain.value = 1; this.master.connect(this.context.destination);
    this.music = this.context.createGain(); this.music.gain.value = this.musicLevel; this.music.connect(this.master);
    this.effects = this.context.createGain(); this.effects.gain.value = DEFAULT_EFFECTS_LEVEL;
    // Effects are loud enough for a venue speaker; a limiter keeps overlapping cues from clipping.
    const limiter = this.context.createDynamicsCompressor?.();
    if (limiter) {
      limiter.threshold.value = -6; limiter.knee.value = 0; limiter.ratio.value = 20;
      limiter.attack.value = .002; limiter.release.value = .1;
      this.effects.connect(limiter); limiter.connect(this.master);
    } else this.effects.connect(this.master);
  }

  async resume() {
    await this.context.resume();
    if (this.context.state !== "running" || this.disposed) throw Error("Audio unavailable");
  }

  volume(value: number) { this.musicVolume(value); }
  musicVolume(value: number) {
    this.musicLevel = clamp(value);
    this.music.gain.cancelScheduledValues(this.context.currentTime);
    this.music.gain.setTargetAtTime(this.musicLevel, this.context.currentTime, .04);
  }
  effectsVolume(value: number) {
    this.effects.gain.setTargetAtTime(clamp(value), this.context.currentTime, .04);
  }

  async startMusic(track: MusicTrack = DEFAULT_MUSIC_TRACK) {
    const request = ++this.musicRequest;
    if (this.disposed) return false;
    if (this.source && this.track === track && !this.source.element.paused) return true;
    let recording = this.recordings.get(track);
    if (!recording) {
      const element = this.prepare(track);
      const node = this.context.createMediaElementSource(element);
      node.connect(this.music);
      recording = { element, node };
      this.recordings.set(track, recording);
    }
    // Keep play() inside the click's call stack for mobile media permission.
    this.source?.element.pause();
    this.source = recording; this.track = track;
    this.music.gain.cancelScheduledValues(this.context.currentTime);
    this.music.gain.setValueAtTime(this.musicLevel, this.context.currentTime);
    try {
      const resumed = this.context.resume();
      const playing = recording.element.play();
      await Promise.all([resumed, playing]);
    } catch (error) {
      if (request === this.musicRequest) { recording.element.pause(); this.source = null; }
      throw error;
    }
    if (request !== this.musicRequest || this.disposed || this.context.state !== "running") {
      if (this.source !== recording || this.disposed) recording.element.pause();
      return false;
    }
    return true;
  }

  stopMusic() {
    this.musicRequest++;
    this.source?.element.pause();
    this.source = null;
  }

  /** Short functional cues, not songs or recreations of an existing melody. */
  cue(kind: "draw" | "bingo") {
    if (this.context.state !== "running" || this.disposed) return;
    this.stopRoll();
    const now = this.context.currentTime;
    const notes = kind === "bingo" ? [72, 76, 79, 84, 79, 84] : [76, 79];
    if (kind === "bingo") {
      this.music.gain.cancelScheduledValues(now);
      this.music.gain.setTargetAtTime(this.musicLevel * .2, now, .04);
      this.music.gain.setTargetAtTime(this.musicLevel, now + 1.6, .2);
    }
    notes.forEach((m, i) => this.tone(440 * 2 ** ((m - 69) / 12), now + i * (kind === "bingo" ? .15 : .12), CUE_LEVEL, .45));
  }

  startRoll() {
    if (this.rollTimer || this.context.state !== "running" || this.disposed) return;
    const beat = () => {
      if (this.context.state === "running") this.tone(105, this.context.currentTime, ROLL_LEVEL, .035);
    };
    beat(); this.rollTimer = setInterval(beat, 85);
  }
  stopRoll() { if (this.rollTimer) clearInterval(this.rollTimer); this.rollTimer = null; }

  private tone(hz: number, at: number, level: number, duration: number) {
    const osc = this.context.createOscillator(), gain = this.context.createGain();
    osc.frequency.value = hz; osc.type = "sine"; osc.connect(gain); gain.connect(this.effects);
    gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(level, at + .008);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    this.cues.add(osc);
    osc.onended = () => { this.cues.delete(osc); osc.disconnect(); gain.disconnect(); };
    osc.start(at); osc.stop(at + duration + .01);
  }

  stopEffects() {
    this.stopRoll();
    for (const osc of this.cues) { try { osc.stop(); } catch {} }
    this.cues.clear();
    this.music.gain.cancelScheduledValues(this.context.currentTime);
    this.music.gain.setTargetAtTime(this.musicLevel, this.context.currentTime, .04);
  }
  silence() { this.stopMusic(); this.stopEffects(); }
  dispose() {
    this.silence(); this.disposed = true;
    for (const { element, node } of this.recordings.values()) {
      element.pause(); element.removeAttribute("src"); element.load(); node.disconnect();
    }
    this.recordings.clear(); void this.context.close().catch(() => {});
  }
}
