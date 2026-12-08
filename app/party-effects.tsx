"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Music2, Volume2, VolumeX, Trophy, X, Play, Square } from "lucide-react";
import type { GameView } from "../lib/bingo-engine";
import { partyEvent, type PartyEvent } from "../lib/party-events";
import { DEFAULT_EFFECTS_LEVEL, PartyAudio } from "../lib/party-audio";
import { DEFAULT_MUSIC_TRACK, MUSIC_TRACKS, MUSIC_AUTHOR, MUSIC_LICENSE, isMusicTrack, type MusicTrack } from "../lib/party-music";

/** handOpen: this participant opens numbers by tapping, so draw hits, reach and personal bingo must not be revealed by the draw itself. */
export function usePartyExperience(game: GameView | null, online: boolean, handOpen = false) {
  const previous = useRef<GameView | null>(null);
  const audio = useRef<PartyAudio | null>(null);
  const musicOn = useRef(false), effectsOn = useRef(false), generation = useRef(0);
  const [music, setMusic] = useState(false), [effects, setEffects] = useState(false);
  const [volume, setVolume] = useState(20), [effectsVolume, setEffectsVolume] = useState(Math.round(DEFAULT_EFFECTS_LEVEL * 100));
  const [loading, setLoading] = useState(false), [audioMessage, setAudioMessage] = useState("");
  const [track, setTrack] = useState<MusicTrack>(DEFAULT_MUSIC_TRACK);
  const [celebration, setCelebration] = useState<PartyEvent | null>(null);
  const [openingNumber, setOpeningNumber] = useState<number | undefined>();
  const [feedback, setFeedback] = useState("");
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const partyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const channel = useRef<BroadcastChannel | null>(null);
  const instance = useRef("");
  const gameRef = useRef(game); gameRef.current = game;
  const sourceRole = game?.audioSource ?? "host";
  const sourceLabel = sourceRole === "display" ? "会場画面" : "抽選担当の端末";
  const allowed = Boolean(game && game.role === sourceRole && (sourceRole !== "host" || !game.controller || game.controller.isCurrent) && game.status !== "ended" && !game.closed && online);
  const allowedRef = useRef(allowed); allowedRef.current = allowed;

  useEffect(() => {
    instance.current = crypto.randomUUID();
    try { const saved = localStorage.getItem("utage.v2.music-track"); if (isMusicTrack(saved)) setTrack(saved); } catch {}
  }, []);

  const stopAudio = useCallback((reason: string) => {
    const wasOn = musicOn.current || effectsOn.current;
    generation.current++; musicOn.current = false; effectsOn.current = false;
    audio.current?.silence(); setMusic(false); setEffects(false); setLoading(false);
    if (wasOn || reason) setAudioMessage(reason);
  }, []);

  useEffect(() => {
    if (!game?.code || typeof BroadcastChannel === "undefined") return;
    const current = new BroadcastChannel("utage.audio." + game.code);
    channel.current = current;
    current.onmessage = event => {
      if (event.data?.type === "claim" && event.data.id !== instance.current)
        stopAudio("同じゲームを開いている別の画面に音の再生を切り替えました。");
    };
    return () => { current.close(); if (channel.current === current) channel.current = null; };
  }, [game?.code, stopAudio]);

  useEffect(() => {
    if (!game) { previous.current = null; return; }
    const old = previous.current;
    const event = partyEvent(old, game); previous.current = game;
    if (old && (old.code !== game.code || old.round !== game.round)) {
      setCelebration(null); setOpeningNumber(undefined); setFeedback("");
      clearTimeout(pulseTimer.current); clearTimeout(partyTimer.current);
    }
    if (!event || !online || document.visibilityState !== "visible") return;
    if (handOpen && !event.host && event.kind === "draw") return;
    clearTimeout(pulseTimer.current);
    setOpeningNumber(event.hit && event.number !== null ? event.number : undefined);
    setFeedback(event.winners.length ? "" : event.reach ? "リーチ！ あとひとつです。" : event.hit ? event.number + " が開きました！" : "");
    pulseTimer.current = setTimeout(() => { setOpeningNumber(undefined); setFeedback(""); }, 1800);
    if (event.winners.length || event.kind !== "draw") {
      setCelebration(event); clearTimeout(partyTimer.current);
      partyTimer.current = setTimeout(() => setCelebration(null), 4800);
    }
    if (allowed && effectsOn.current) audio.current?.cue(event.winners.length || event.kind !== "draw" ? "bingo" : "draw");
  }, [game, online, allowed, handOpen]);

  useEffect(() => {
    if (allowed && effects && game?.spin) audio.current?.startRoll();
    else audio.current?.stopRoll();
  }, [allowed, effects, game?.spin?.id]);

  useEffect(() => {
    // Initial page loading has not interrupted playback. Do not show a false
    // connection warning, while still silencing an existing player on logout.
    if (!game && !audio.current) return;
    if (!allowed) stopAudio(game?.status === "ended" || game?.closed
      ? "ゲームが終了したため音を止めました。"
      : game && game.role !== sourceRole
        ? "音は「" + sourceLabel + "」から再生する設定です。"
        : "接続を確認するため音を止めました。再開するときはオンにしてください。");
  }, [allowed, game?.status, game?.closed, game?.role, sourceRole, sourceLabel, stopAudio]);

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState !== "visible") {
        stopAudio("画面を離れたため音を止めました。再開するときはオンにしてください。");
        setCelebration(null); setOpeningNumber(undefined); setFeedback("");
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide); generation.current++;
      clearTimeout(pulseTimer.current); clearTimeout(partyTimer.current);
      if (audio.current) { audio.current.context.onstatechange = null; audio.current.dispose(); audio.current = null; }
    };
  }, [stopAudio]);

  function getAudio() {
    if (!audio.current) {
      audio.current = new PartyAudio();
      audio.current.context.onstatechange = () => {
        if (audio.current?.context.state !== "running" && (musicOn.current || effectsOn.current))
          stopAudio("音が一時停止しました。再開するときはオンにしてください。");
      };
    }
    audio.current.musicVolume(volume / 100);
    audio.current.effectsVolume(effectsVolume / 100);
    return audio.current;
  }

  function claim() { channel.current?.postMessage({ type: "claim", id: instance.current }); }

  async function toggle(kind: "music" | "effects") {
    const isOn = kind === "music" ? musicOn.current : effectsOn.current;
    if (isOn) {
      if (kind === "music") { audio.current?.stopMusic(); musicOn.current = false; setMusic(false); }
      else { audio.current?.stopEffects(); effectsOn.current = false; setEffects(false); }
      setAudioMessage(""); return;
    }
    if (!allowedRef.current || loading) return;
    const attempt = ++generation.current; setLoading(true); setAudioMessage(""); claim();
    try {
      const current = getAudio();
      if (kind === "music") {
        // startMusic invokes media play immediately from this user gesture.
        const started = await current.startMusic(track);
        if (started && attempt === generation.current && allowedRef.current) { musicOn.current = true; setMusic(true); }
      } else {
        await current.resume();
        if (attempt !== generation.current || !allowedRef.current || document.visibilityState !== "visible") return;
        effectsOn.current = true; setEffects(true);
        if (gameRef.current?.spin) current.startRoll(); else current.cue("draw");
      }
    } catch {
      if (attempt === generation.current) setAudioMessage("音を再生できませんでした。もう一度オンにするか、画面だけで続けられます。");
    } finally { if (attempt === generation.current) setLoading(false); }
  }

  function changeVolume(value: number) { setVolume(value); audio.current?.musicVolume(value / 100); }
  function changeEffectsVolume(value: number) { setEffectsVolume(value); audio.current?.effectsVolume(value / 100); }

  async function selectTrack(next: MusicTrack) {
    if (next === track || loading) return;
    const attempt = ++generation.current;
    try {
      if (musicOn.current) {
        setLoading(true);
        const started = await getAudio().startMusic(next);
        if (!started || attempt !== generation.current) return;
      }
      setTrack(next); setAudioMessage("");
      try { localStorage.setItem("utage.v2.music-track", next); } catch {}
    } catch {
      if (attempt === generation.current) stopAudio("曲を切り替えられませんでした。もう一度BGMをオンにしてください。");
    } finally { if (attempt === generation.current) setLoading(false); }
  }

  async function testSound() {
    if (!allowedRef.current || loading) return;
    const attempt = ++generation.current; setLoading(true); claim();
    try {
      const current = getAudio(); await current.resume();
      if (attempt !== generation.current || !allowedRef.current || document.visibilityState !== "visible") return;
      current.cue("bingo"); setAudioMessage("音の確認です。司会の声を聞きながら、音量を調整してください。");
    } catch { setAudioMessage("音を再生できませんでした。端末とスピーカーの音量をご確認ください。"); }
    finally { if (attempt === generation.current) setLoading(false); }
  }

  return {
    celebration, openingNumber, feedback, closeCelebration: () => setCelebration(null),
    music, effects, volume, effectsVolume, loading, audioMessage, allowed, track, sourceLabel,
    toggle, changeVolume, changeEffectsVolume, selectTrack, testSound,
    mute: () => stopAudio("この端末の音をすべて止めました。"),
  };
}

export function MusicCredits({ compact = false, includeAnnouncement = false }: { compact?: boolean; includeAnnouncement?: boolean }) {
  return <details className={"music-credits " + (compact ? "compact" : "")}>
    <summary>BGMのクレジット</summary>
    <div>
      <p>Music: {MUSIC_AUTHOR} (<a href="https://incompetech.com/" target="_blank" rel="noreferrer">incompetech.com</a>)</p>
      <ul>{MUSIC_TRACKS.map(item => <li key={item.id}><a href={item.source} target="_blank" rel="noreferrer">{item.title}</a> — <a href={MUSIC_LICENSE} target="_blank" rel="noreferrer">CC BY 4.0</a></li>)}</ul>
      <p>原音源を変更せず使用しています。ゲームでの再生時に繰り返し・音量調整を行います。</p>
      <a href="/audio/README.txt" target="_blank" rel="noreferrer">音源・利用条件の詳細</a>
      {includeAnnouncement ? <p className="party-credit-announcement">会場のプログラムに曲名・作者・CC BY 4.0を記載するか、司会からBGMのクレジットをご案内ください。</p> : null}
    </div>
  </details>;
}

export function PartyControls({ party }: { party: ReturnType<typeof usePartyExperience> }) {
  return <section className="party-controls" aria-label="音の設定">
    <div className="party-controls-heading"><Music2 size={21}/><div><h2>会場の音</h2><p>再生元：{party.sourceLabel} · 参加者のスマホは無音です</p></div></div>
    <div className="party-switches">
      <button className={"button secondary " + (party.music ? "sound-on" : "")} aria-pressed={party.music} disabled={!party.allowed || party.loading} onClick={() => party.toggle("music")}><Music2 size={17}/>BGM {party.music ? "オン" : "オフ"}</button>
      <button className={"button secondary " + (party.effects ? "sound-on" : "")} aria-pressed={party.effects} disabled={!party.allowed || party.loading} onClick={() => party.toggle("effects")}>{party.effects ? <Volume2 size={17}/> : <VolumeX size={17}/>}効果音 {party.effects ? "オン" : "オフ"}</button>
      <button className="button secondary" disabled={!party.allowed || party.loading} onClick={party.testSound}><Play size={17}/>音を試す</button>
      <button className="button secondary" disabled={!party.allowed && !party.music && !party.effects && !party.loading} onClick={party.mute}><Square size={16}/>すべて消音</button>
    </div>
    <div className="party-volume-group">
      <label className="party-volume">BGM <input aria-label="BGMの音量" type="range" min="0" max="100" step="5" value={party.volume} onChange={event => party.changeVolume(Number(event.target.value))}/><span>{party.volume}%</span></label>
      <label className="party-volume">効果音 <input aria-label="効果音の音量" type="range" min="0" max="100" step="5" value={party.effectsVolume} onChange={event => party.changeEffectsVolume(Number(event.target.value))}/><span>{party.effectsVolume}%</span></label>
    </div>
    <fieldset className="party-tracks" disabled={party.loading}><legend>BGMを選ぶ</legend><div className="party-track-options">{MUSIC_TRACKS.map(item => <label key={item.id} className={"party-track-option " + (party.track === item.id ? "selected" : "")}>
      <input type="radio" name="bgm-track" value={item.id} checked={party.track === item.id} onChange={() => party.selectTrack(item.id)}/>
      <span><b>{item.label}</b><small>{item.title} · {item.description}</small></span>
    </label>)}</div></fieldset>
    <p className="party-audio-note" role="status">{party.loading ? "音を準備しています… 抽選はそのまま操作できます。" : party.audioMessage || "まず小さな音でお試しください。再生元の画面でBGM・効果音をオンにしてください。"}</p>
    <MusicCredits includeAnnouncement/>
  </section>;
}

export function PartyCelebration({ event, onClose }: { event: PartyEvent | null; onClose: () => void }) {
  if (!event) return null;
  const manual = event.kind !== "draw";
  const personal = !event.host && !manual;
  const heading = event.kind === "paper" ? "紙カードも、ビンゴ！"
    : manual ? "おめでとうございます！"
      : event.host ? event.winners.length > 1 ? event.winners.length + "人が同時にビンゴ！" : "ビンゴが出ました！" : "おめでとうございます！";
  const names = event.winners.slice(0, 4).map(card => card.name + "（" + card.id + "）").join("、") + (event.winners.length > 4 ? " ほか" : "");
  return <div className="party-overlay" key={event.key}>
    <div className="party-confetti" aria-hidden="true">{Array.from({ length: 24 }, (_, i) => <i key={i} style={{ "--x": `${(i * 37) % 100}%`, "--delay": `${(i % 6) * .13}s`, "--turn": `${i % 2 ? 260 : -230}deg`, "--color": ["#eda279", "#e4c678", "#9fbf91", "#f7edd1"][i % 4] } as CSSProperties}/>)}</div>
    <section className="party-banner" role="status" aria-live="polite">
      <button className="icon-button party-close" aria-label="お祝いを閉じる" onClick={onClose}><X size={20}/></button>
      <span className="party-medal"><Trophy size={30}/></span>
      <span className="party-kicker">{event.number !== null ? <>今回の番号 <b>{event.number}</b> · {event.round}回目</> : "みんなで、おめでとう"}</span>
      <strong>BINGO!</strong><h2>{heading}</h2>
      <p>{manual ? event.name || names || "おめでとうございます！" : personal ? "幹事にカード " + event.winners[0]?.id + " を見せてください" : names}</p>
      <small>{event.kind === "paper" ? "司会が確認した紙カードの当選をお祝いしています" : personal ? "そろった列が、あなたのビンゴです" : "拍手でお祝いしましょう"}</small>
    </section>
  </div>;
}
