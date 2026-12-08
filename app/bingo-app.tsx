"use client";
/* Full-page game navigation intentionally resets polling, recovery credentials and document-scoped controller identity. */
/* eslint-disable @next/next/no-html-link-for-pages */
import { memo, useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Check, ChevronDown, Copy, History, Printer, QrCode, Sparkles, Trophy, Users, Wifi, WifiOff, X, RotateCw, Ticket, CircleHelp, LogOut } from "lucide-react";
import type { GameView, CardView } from "../lib/bingo-engine";
import PlayerInvite from "./player-invite";
import { PartyCelebration, PartyControls, MusicCredits, usePartyExperience } from "./party-effects";
import { StaffLogin, fetchStaffStatus, logoutStaff } from "./staff-login";
import StageScreen from "./stage-screen";
import HostSettings, { type HostSettingSection } from "./host-settings";
import ScreenWakeSettings from "./screen-wake-settings";
import StartPreflight from "./start-preflight";
import HostOperationNotice from "./host-operation-notice";
import { useScreenWakeLock } from "./use-screen-wake-lock";
import HostControls, { type SendCommand } from "./host-controls";
import { acceptSnapshot } from "../lib/game-sync";
import { useHandOpen, type HandOpenTap } from "./hand-open";
import { createControllerConnection, subscribeControllerLifecycle } from "../lib/controller-connection";
const NUMBERS = Array.from({ length: 75 }, (_, i) => i + 1);
const SPARKS = [0, 45, 90, 135, 180, 225, 270, 315];
let documentTabId = "";
function getDocumentTabId() { return documentTabId ||= crypto.randomUUID(); }
function secret() { return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join(""); }
function getStored(key: string) { try { return localStorage.getItem(key) || ""; } catch { return ""; } }
function putStored(key: string, value: string) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
function removeStored(key: string) { try { localStorage.removeItem(key); } catch {} }
function keyFor(code: string, role: string) { return "utage.v1." + code + "." + role; }
function dateLabel(date: number) { return new Date(date).toLocaleDateString("ja-JP", { month: "long", day: "numeric" }); }
function letter(n: number) { return "BINGO"[Math.floor((n - 1) / 15)]; }
function callApi(token: string, code: string, body?: object): Promise<GameView>;
function callApi(token: string, code: string, body: undefined, previous: GameView | null, heartbeat?: boolean): Promise<GameView | null>;
async function callApi(token: string, code: string, body?: object, previous?: GameView | null, heartbeat = false): Promise<GameView | null> {
  const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const hostRequest = new URLSearchParams(window.location.search).get("role") === "host";
    const query = "?code=" + code + (hostRequest ? "&role=host" : "") + (previous?.code === code ? "&sinceVersion=" + previous.version + "&sinceRole=" + previous.role : "");
    const renewController = hostRequest && !body && heartbeat && previous?.controller?.isCurrent && previous.continuous && document.visibilityState === "visible" && navigator.onLine;
    const response = await fetch("/api/game" + (body ? "" : query), { method: body ? "POST" : "GET", headers: { ...(hostRequest ? { "X-Bingo-Role": "host", "X-Bingo-Tab": getDocumentTabId() } : {}), ...(renewController ? { "X-Bingo-Heartbeat": "1", "X-Bingo-Run": previous.continuous!.id, "X-Bingo-Origin": window.location.origin } : {}), ...(token ? { Authorization: "Bearer " + token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify({ ...body, code }) : undefined, signal: controller.signal, cache: "no-store" });
    if (response.status === 204 && previous) return null;
    const result = await response.json() as GameView & { error?: string; code?: string };
    if (!response.ok) throw Object.assign(new Error(result.error || "通信を確認してください。"), { status: response.status, code: result.code });
    return result;
  } finally { clearTimeout(timeout); }
}
function Board({ card, draws, compact = false, openingNumber, hand }: { card: CardView; draws: number[]; compact?: boolean; openingNumber?: number; hand?: { winningCells: number[]; tap: HandOpenTap | null; onTap: (n: number) => void } }) {
  const marks = new Set([0, ...draws]);
  const winning = hand ? hand.winningCells : card.winningCells;
  return <div className={"bingo-board " + (compact ? "compact" : "") + (hand ? " hand-open" : "")} aria-label={"カード " + card.id}>
    {"BINGO".split("").map(l => <div key={l} className="board-heading">{l}</div>)}
    {card.cells.map((n, i) => {
      const className = ["cell", marks.has(n) ? "marked" : "", winning.includes(i) ? "winning" : "", n === openingNumber ? "just-opened" : ""].join(" ");
      const label = n === 0 ? "フリー、開いています" : n + (marks.has(n) ? "、開いています" : hand ? "、まだ開いていません" : "、まだ出ていません");
      const content = <><span>{n || "FREE"}</span>{marks.has(n) && n !== 0 ? <Check className="cell-check" size={12} aria-hidden="true"/> : null}</>;
      const tapped = hand?.tap?.number === n ? hand.tap : null;
      if (!hand || n === 0 || marks.has(n)) return tapped?.kind === "hit" && marks.has(n)
        ? <div key={i + ":" + tapped.key} className={className + " hand-pop"} aria-label={label}>{content}<i className="hand-flash" aria-hidden="true"/>{SPARKS.map(a => <i key={a} className="hand-spark" style={{ "--a": a + "deg" } as CSSProperties} aria-hidden="true"/>)}</div>
        : <div key={i} className={className} aria-label={label}>{content}</div>;
      return <button type="button" key={i + ":" + (tapped?.key ?? 0)} className={className + (tapped?.kind === "miss" ? " tap-miss" : "")} aria-label={label} onClick={() => hand.onTap(n)}>{content}</button>;
    })}
  </div>;
}
function NumberHistory({ draws }: { draws: number[] }) {
  const [open, setOpen] = useState(false); const found = new Set(draws);
  return <section className="history-section"><div className="section-heading"><h2><History size={18}/>出た番号</h2><span>{draws.length} / 75</span></div>
    <div className="recent-list">{draws.length ? draws.slice(-8).reverse().map((n, i) => <span key={n} className={i === 0 ? "recent latest" : "recent"}><small>{i === 0 ? "今回" : (draws.length - i) + "回目"}</small><b>{n}</b></span>) : <p className="muted">抽選が始まると、ここに番号が並びます。</p>}</div>
    <button className="text-button history-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "一覧を閉じる" : "すべての番号を見る"}<ChevronDown size={16} className={open ? "rotate" : ""}/></button>
    {open ? <div className="all-numbers">{NUMBERS.map(n => <span key={n} className={found.has(n) ? "drawn" : ""} aria-label={n + (found.has(n) ? " 抽選済み" : " 未抽選")}>{n}{found.has(n) ? <i>✓</i> : null}</span>)}</div> : null}
  </section>;
}
function QR({ value }: { value: string }) {
  const [url, setUrl] = useState(""); const [failed, setFailed] = useState(false);
  useEffect(() => { let live = true; import("qrcode").then(m => m.toDataURL(value, { width: 252, margin: 2, errorCorrectionLevel: "M", color: { dark: "#173f35", light: "#ffffff" } })).then(data => { if (live) setUrl(data); }).catch(() => { if (live) setFailed(true); }); return () => { live = false; }; }, [value]);
  return url ? <img src={url} alt="このゲームに参加するQRコード" width={252} height={252}/> : <div className="qr-placeholder">{failed ? "参加コードから参加できます" : "QRコードを準備中…"}</div>;
}
function Logo() { return <a className="brand" href="/" aria-label="宴のビンゴ ホーム"><span className="brand-mark"><span/><span/><span/><span/></span><span>宴のビンゴ<small>UTAGE BINGO</small></span></a>; }
const PrintPages = memo(function PrintPages({cards,title,code}:{cards:CardView[];title:string;code:string}) {
  return <div className="print-pages">{cards.map(c => <section className="print-card" key={c.id}><div className="print-title"><b>宴のビンゴ</b><span>{title}</span></div><div className="print-id">カード <strong>{c.id}</strong><span>ゲーム {code}</span></div><Board card={{...c,winningCells:[]}} draws={[]}/><p>呼ばれた数字に印をつけよう。タテ・ヨコ・ナナメ、1列でビンゴ！</p><p>同じIDは1人1枚。このゲーム専用のカードです。</p></section>)}</div>;
}, (a,b) => a.title===b.title && a.code===b.code && a.cards.length===b.cards.length && a.cards.every((c,i)=>c.id===b.cards[i].id && c.cells.every((n,j)=>n===b.cards[i].cells[j])));
type Dialog = "start" | "end" | "next-round" | "close-event" | "recovery" | "print" | null;
type ApiFailure = Error & { status?: number; code?: string };

export default function BingoApp() {
  const [code,setCode]=useState(""); const [token,setToken]=useState(""); const [game,setGame]=useState<GameView|null>(null);
  const [booting,setBooting]=useState(true); const [busy,setBusy]=useState(false); const [online,setOnline]=useState(true); const [expired,setExpired]=useState(false);
  const [error,setError]=useState(""); const [notice,setNotice]=useState(""); const [title,setTitle]=useState(""); const [joinCode,setJoinCode]=useState(""); const [name,setName]=useState(""); const [paperCount,setPaperCount]=useState(1); const [paperName,setPaperName]=useState("");
  const [dialog,setDialog]=useState<Dialog>(null); const [lastLink,setLastLink]=useState(""); const [origin,setOrigin]=useState(""); const [createOpen,setCreateOpen]=useState(false);
  const [staffChecking,setStaffChecking]=useState(true);
  const [staffAuthenticated,setStaffAuthenticated]=useState(false); const [staffRequired,setStaffRequired]=useState(false);
  const [staffAdmin,setStaffAdmin]=useState(false);
  const [readyDraw,setReadyDraw]=useState("");
  const [hostView,setHostView]=useState<"draw"|"console">("console");
  const [hostSection,setHostSection]=useState<HostSettingSection>("settings");
  const [wakeEnabled,setWakeEnabled]=useState(true);
  const [controllerInterrupted,setControllerInterrupted]=useState(false);
  function changeHostView(view:"draw"|"console"){setHostView(view);const url=new URL(window.location.href);url.searchParams.set("view",view);history.replaceState({},"",url);window.scrollTo({top:0});}
  function openHostSetting(section:HostSettingSection){setDialog(null);setHostSection(section);changeHostView("console");requestAnimationFrame(()=>{const target=document.getElementById("choose-"+section);target?.focus({preventScroll:true});target?.scrollIntoView({block:"center"});});}
  function changeWakeEnabled(enabled:boolean){setWakeEnabled(enabled);putStored("utage.v1.screen-awake",enabled?"on":"off");}
  const lockRef=useRef(false); const gameRef=useRef<GameView|null>(null); const lastSuccess=useRef(0);
  const [controllerConnection]=useState(createControllerConnection);
  const pendingCommand=useRef<{fingerprint:string; payload:Record<string,unknown>}|null>(null);
  const reading=useRef<Promise<void>|null>(null); const hand=useHandOpen(game); const party=usePartyExperience(game,online&&!expired&&!staffRequired,hand.active); 
  const wake=useScreenWakeLock(wakeEnabled&&!expired&&!staffRequired&&Boolean(game&&(game.role==="host"||game.role==="display")&&!game.closed&&(game.status==="lobby"||game.status==="playing")));
  const pauseHeartbeat=useCallback(()=>{
    controllerConnection.interrupt();
    if(gameRef.current?.continuous&&gameRef.current.controller?.isCurrent)setControllerInterrupted(true);
  },[controllerConnection]);
  const accept=useCallback((next:GameView|null)=>{
    if(next){const accepted=acceptSnapshot(gameRef.current,next);if(accepted!==gameRef.current){gameRef.current=accepted;setGame(accepted);}}
    if(next?.controller&&!next.controller.isCurrent)setControllerInterrupted(false);
    lastSuccess.current=Date.now();controllerConnection.acceptResponse();setOnline(true);setExpired(false);
  },[controllerConnection]);
  const handleFailure=useCallback((failure:ApiFailure)=>{
    pauseHeartbeat();
    if(failure.code==="STAFF_AUTH_REQUIRED"){setStaffRequired(true);setStaffAuthenticated(false);setStaffAdmin(false);setError("");setDialog(null);gameRef.current=null;setGame(null);return;}
    setOnline(false);
    if(failure.status===404||failure.status===410){setExpired(true);setError(failure.message);}
  },[pauseHeartbeat]);
  const reload=useCallback(()=>{
    if(!code)return Promise.resolve();
    if(reading.current)return reading.current;
    const request=(async()=>{
      try{
        const next=await callApi(token,code,undefined,gameRef.current,controllerConnection.canHeartbeat()).catch(async(e:ApiFailure)=>{
          if(e.status===401&&e.code!=="STAFF_AUTH_REQUIRED"&&gameRef.current?.role==="visitor")return callApi("",code,undefined,gameRef.current);
          throw e;
        });accept(next);
      }catch(e){handleFailure(e as ApiFailure);}
    })();
    reading.current=request;void request.finally(()=>{if(reading.current===request)reading.current=null;});return request;
  },[code,token,accept,handleFailure,controllerConnection]);
  useEffect(()=>{
    let live=true;void fetchStaffStatus().then(s=>{if(live){setStaffAuthenticated(s.authenticated);setStaffAdmin(s.authenticated&&s.admin===true);}}).catch(()=>{}).finally(()=>{if(live)setStaffChecking(false);});
    // Hydrate browser-only URL and local preferences once; these are unavailable during server rendering.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    const url=new URL(window.location.href);setOrigin(url.origin);setLastLink(getStored("utage.v1.last"));setWakeEnabled(getStored("utage.v1.screen-awake")!=="off");
    if(url.searchParams.get("create")==="1")setCreateOpen(true);
    const room=(url.searchParams.get("room")||"").toUpperCase();
    const role=url.searchParams.get("role")==="host"?"host":url.searchParams.get("role")==="display"?"display":"player";
    if(!/^[A-Z2-9]{6}$/.test(room)){setBooting(false);return()=>{live=false;};}
    setCode(room);setHostView(url.searchParams.get("view")==="draw"?"draw":"console");
    const incoming=new URLSearchParams(url.hash.slice(1)).get("resume");
    const auth=incoming&&/^[a-zA-Z0-9_-]{43,100}$/.test(incoming)?incoming:getStored(keyFor(room,role));
    if(incoming&&auth){if(putStored(keyFor(room,role),auth)){url.hash="";history.replaceState({},"",url);}else setNotice("復帰リンクを控えてください。この端末には保存できませんでした。");}
    setToken(auth);
    callApi(auth,room).catch(async(e:ApiFailure)=>{
      if(e.status===401&&e.code!=="STAFF_AUTH_REQUIRED"&&role==="player")return callApi("",room);
      throw e;
    }).then(next=>{if(live)accept(next);}).catch((e:ApiFailure)=>{if(live){handleFailure(e);if(e.code!=="STAFF_AUTH_REQUIRED")setError(e.message);}}).finally(()=>{if(live)setBooting(false);});
    return()=>{live=false;};
  },[accept,handleFailure]);
  useEffect(()=>{
    if(!code||booting||expired||staffRequired||game?.closed)return;
    let stopped=false;let timer:ReturnType<typeof setTimeout>;
    const interval=()=>{const current=gameRef.current;return current?.spin?240:current?.status==="lobby"?3000:current?.status==="ended"?5000:1200;};
    const poll=async()=>{if(stopped)return;if(document.visibilityState==="visible")await reload();if(!stopped)timer=setTimeout(poll,interval()+Math.random()*100);};
    const unsubscribe=subscribeControllerLifecycle({
      window,document,isVisible:()=>document.visibilityState==="visible",
      onInterrupt:pauseHeartbeat,
      onReconnect:()=>{controllerConnection.reconnect();setOnline(false);void reload();},
      onOffline:()=>setOnline(false),
    });
    const watchdog=setInterval(()=>{if(document.visibilityState==="visible"&&Date.now()-lastSuccess.current>interval()*2+6000){pauseHeartbeat();setOnline(false);}},2000);
    timer=setTimeout(poll,gameRef.current?.spin?120:600);
    return()=>{stopped=true;clearTimeout(timer);clearInterval(watchdog);unsubscribe();};
  },[code,booting,expired,staffRequired,game?.closed,game?.spin?.id,reload,pauseHeartbeat,controllerConnection]);
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(""),7000);return()=>clearTimeout(timer);},[notice]);
  const drawKey=game?game.code+":"+game.round+":"+game.draws.length:"";
  useEffect(()=>{
    if(!drawKey)return;
    // Leave a short beat after a new number reaches this screen. The server
    // separately enforces its cooldown; this avoids a normal rapid tap failing.
    const timer=setTimeout(()=>setReadyDraw(drawKey),700);
    return()=>clearTimeout(timer);
  },[drawKey]);
  useEffect(()=>{
    if(!dialog)return;const previous=document.activeElement as HTMLElement|null;const el=document.querySelector<HTMLElement>(".modal");
    const items=()=>[...(el?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea, a[href]")||[])];items()[0]?.focus();
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!busy)setDialog(null);if(e.key==="Tab"){const list=items(),first=list[0],last=list.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};
    document.addEventListener("keydown",key);return()=>{document.removeEventListener("keydown",key);previous?.focus();};
  },[dialog,busy]);
  async function copy(value:string,message:string){try{await navigator.clipboard.writeText(value);setNotice(message);}catch{setNotice("コピーできませんでした。リンクを選択してコピーしてください。");}}
  function remember(room:string,role:string,auth:string){
    const path="/?room="+room+(role==="host"?"&role=host":"");
    if(!putStored(keyFor(room,role),auth))setNotice("この端末に保存できません。復帰リンクを控えてください。");
    putStored("utage.v1.last",path);setLastLink(path);history.replaceState({},"",path);window.scrollTo({top:0});
  }
  async function create(e:FormEvent){
    e.preventDefault();if(lockRef.current)return;lockRef.current=true;setBusy(true);setError("");
    const auth=getStored("utage.v1.pending-create")||secret();putStored("utage.v1.pending-create",auth);
    try{const next=await callApi(auth,"",{type:"create",title});removeStored("utage.v1.pending-create");setToken(auth);setCode(next.code);accept(next);remember(next.code,"host",auth);setHostView("console");setCreateOpen(false);}
    catch(e){const failure=e as ApiFailure;if(failure.code==="STAFF_AUTH_REQUIRED")handleFailure(failure);else setError(failure.message||"作成できませんでした。");}
    finally{lockRef.current=false;setBusy(false);}
  }
  const command:SendCommand=async(body)=>{
    if(lockRef.current)return false;lockRef.current=true;setBusy(true);setError("");let auth=token;
    if(body.type==="join"){auth||=secret();putStored(keyFor(code,"player"),auth);setToken(auth);}
    const fingerprint=String(gameRef.current?.round)+JSON.stringify(body),resumeGeneration=controllerConnection.getGeneration();
    if(pendingCommand.current?.fingerprint!==fingerprint)pendingCommand.current={fingerprint,payload:{...body,requestId:secret(),expectedRound:gameRef.current?.round,expectedDrawCount:gameRef.current?.draws.length}};
    try{
      const next=await callApi(auth,code,pendingCommand.current.payload);pendingCommand.current=null;accept(next);
      if(body.type==="start-continuous"){
        if(controllerConnection.confirmExplicitStart(resumeGeneration,document.visibilityState==="visible"&&navigator.onLine)){setControllerInterrupted(false);}
        else if(gameRef.current?.continuous&&gameRef.current.controller?.isCurrent)setControllerInterrupted(true);
      }
      if(["start","next-round","end","close-event","draw","stop","stop-continuous","take-control"].includes(body.type))setControllerInterrupted(false);
      if(body.type==="join")remember(code,"player",auth);
      if(body.type==="start")changeHostView("draw");
      if(body.type==="next-round")changeHostView("console");
      if(["start","end","next-round","close-event"].includes(body.type)){setDialog(null);window.scrollTo({top:0});}
      if(body.type==="paper-celebrate"){setPaperName("");setNotice("紙カードのお客様への祝福を表示しました。");}
      return true;
    }catch(e){
      const failure=e as ApiFailure;
      if(failure.status&&failure.status<500)pendingCommand.current=null;
      if(failure.code==="STAFF_AUTH_REQUIRED")handleFailure(failure);else{if(!failure.status||failure.status>=500)handleFailure(failure);setError(failure.message||"接続を確認しています。");await reload();}
      return false;
    }finally{lockRef.current=false;setBusy(false);}
  };
  function authenticated(){setStaffAuthenticated(true);setStaffAdmin(true);setStaffRequired(false);setError("");if(code)void reload();}
  const host=game?.role==="host",player=game?.role==="player",display=game?.role==="display";
  const ownCard=player?game?.cards[0]:undefined,cardBingo=hand.active?hand.local?.winRound!=null:Boolean(ownCard?.winRound),cardReach=hand.active?Boolean(hand.local?.reach):Boolean(ownCard?.reach),latest=game?.draws.at(-1),spinning=Boolean(game?.spin),continuous=Boolean(game?.continuous);
  const joinUrl=origin+"/?room="+code;
  const recoveryUrl=host ? joinUrl+"&role=host" : joinUrl+(host?"&role=host":display?"&role=display":"")+"#resume="+token;
  const displayUrl=game?.displayToken?joinUrl+"&role=display#resume="+game.displayToken:"";
  const paperCards=game?.cards.filter(c=>c.kind==="paper"&&c.status!=="void")||[];
  const winners=game?.winnerSummaries||[];
  const canOperate=!busy&&online&&!expired&&!staffRequired&&!game?.closed;
  const adminEnd=host&&staffAdmin;
  const forceEnd=adminEnd&&(spinning||continuous||Boolean(game?.controller&&!game.controller.isCurrent));
  const drawCooling=Boolean(game?.draws.length&&readyDraw!==drawKey);
  const needsStaff=staffRequired||(createOpen&&!staffAuthenticated);
  const wakeSettings=<ScreenWakeSettings enabled={wakeEnabled} onEnabledChange={changeWakeEnabled} status={wake.status} onRetry={wake.retry}/>;
  const connectionIssue=host&&game?.status==="playing"&&!game.closed&&(controllerInterrupted||game.controllerPause||!online);
  const operationNotice=connectionIssue?{
    key:`connection:${game?.code}:${game?.round}:${online?game?.continuous||game?.spin?"pending":"paused":"offline"}:${game?.controllerPause?.at||0}`,
    title:!online?"通信を確認しています":game?.continuous||game?.spin?"抽選の停止を確認しています":"抽選は停止中です",
    message:!online?"再接続後に、抽選の停止と最後の番号を確認します。":game?.continuous||game?.spin?"抽選中の番号の確定と停止を確認するまで、そのままお待ちください。":game?.controller&&!game.controller.isCurrent?"「この端末で担当」を選び、最後の番号を確認して再開してください。":"最後の番号を確認し、「連続抽選」で再開してください。",
    settings:false,
  }:host&&wakeEnabled&&(wake.status==="released"||wake.status==="unavailable")?{
    key:`wake:${wake.status}`,title:wake.status==="released"?"画面消灯防止が解除されています":"画面消灯防止を利用できません",
    message:"画面の設定で再試行するか、端末の自動ロック設定をご確認ください。",settings:true,
  }:null;
  const credits=<MusicCredits/>;
  if(display&&game&&!staffRequired)return <><StageScreen game={game} online={online} joinQR={<QR value={joinUrl}/>} onRefresh={()=>void reload()} audio={<PartyControls party={party}/>} screenSettings={wakeSettings} credits={credits}/><PartyCelebration event={party.celebration} onClose={party.closeCelebration}/></>;
  return <><div className={"app-shell "+(host&&!needsStaff?"tablet-host-shell "+(hostView==="draw"?"is-draw-view":""):"")}>
    <header className="site-header"><Logo/>{game?<div className="header-meta">{host?<nav className="host-view-tabs" aria-label="表示の切り替え"><a className="host-home-link" href="/operate" aria-label="ゲーム操作ホーム">ホーム</a><button aria-pressed={hostView==="draw"} onClick={()=>changeHostView("draw")}>抽選</button><button aria-pressed={hostView==="console"} onClick={()=>changeHostView("console")}>司会</button></nav>:<span className="role-tag">参加者の画面</span>}<span className={"connection "+(online?"":"disconnected")}>{online?<Wifi size={15}/>:<WifiOff size={15}/>}<span>{game.closed?"結果保存済み":online?"接続中":"更新停止中"}</span></span></div>:<span className="header-note">魚時会館おさかな亭 · ひとつの番号で、みんながつながる。</span>}</header>
    {notice?<div className="toast" role="status"><Check size={18}/>{notice}<button aria-label="通知を閉じる" onClick={()=>setNotice("")}><X size={16}/></button></div>:null}
    {error?<div className="error-banner" role="alert"><span>{error}</span>{code&&!expired?<button onClick={()=>{setError("");void reload();}}><RotateCw size={16}/>再確認</button>:<button aria-label="エラーを閉じる" onClick={()=>setError("")}><X size={16}/></button>}</div>:null}
    {booting||(createOpen&&staffChecking)?<main className="empty-page"><div className="loading-mark"/><h1>ビンゴを準備しています</h1></main>:needsStaff?<main className="staff-main"><StaffLogin onAuthenticated={authenticated} onCancel={code?undefined:()=>setCreateOpen(false)}/></main>:!code?<main className="home-main">
      <section className="hero"><span className="eyebrow"><span/>みんなで楽しむ、宴会ビンゴ</span><h1>その番号に、<br/>みんなで<span className="accent-word">わくわく。</span></h1><p className="hero-copy">スマホでも、市販の紙カードでも。<br/>ひとつの抽選で、楽しい時間を一緒に。</p><div className="hero-balls" aria-hidden="true"><div className="ball ball-main"><span>B</span><b>7</b></div><div className="ball ball-small ball-mint"><span>G</span><b>56</b></div><div className="ball ball-small ball-cream"><span>I</span><b>24</b></div><i className="confetti c1"/><i className="confetti c2"/><i className="confetti c3"/></div><div className="hero-foot"><span><Users size={16}/>アプリ連動70人</span><span><Ticket size={16}/>市販の紙も一緒に</span></div></section>
      <section className="entry-panel"><div className="entry-intro"><span className="step-label">PARTICIPANTS</span><h2>ビンゴに参加する</h2><p>司会から案内された参加コードを入力</p></div><form onSubmit={e=>{e.preventDefault();if(/^[A-Z2-9]{6}$/.test(joinCode))window.location.href="/?room="+joinCode;}}><label htmlFor="join-code">参加コード</label><input id="join-code" value={joinCode} onChange={e=>setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z2-9]/g,"").slice(0,6))} placeholder="例：ABC234" autoComplete="off" autoCapitalize="characters" maxLength={6}/><button className="button primary wide" disabled={joinCode.length!==6}>参加する</button></form>
      <div className="entry-divider"><span>ゲームを運営する方はこちら</span></div>{createOpen?<form onSubmit={create}><label htmlFor="event-title">イベント名（任意）</label><input id="event-title" value={title} onChange={e=>setTitle(e.target.value)} placeholder="例：みんなの忘年会" maxLength={40}/><button className="button primary wide" disabled={busy}>{busy?"用意しています…":"新しいイベントを作る"}</button><button type="button" className="text-button" onClick={()=>setCreateOpen(false)}>閉じる</button></form>:<a className="button secondary wide" href="/operate"><Sparkles size={18}/>ゲーム操作を開く</a>}
      {lastLink?<a className="text-button recent-game" href={lastLink}><History size={16}/>前回の画面に戻る</a>:null}</section>
    </main>:!game?<main className="empty-page"><h1>ゲームを確認してください</h1><p>{expired?"新しい参加コードでお入りください。":"通信状況と参加コードをご確認ください。"}</p><button className="button primary" onClick={()=>void reload()} disabled={expired}>もう一度確認する</button><a className="text-button" href="/">ホームへ戻る</a></main>:<>
      {!host&&!online&&!game.closed?<div className="offline-banner" role="status"><WifiOff size={18}/><span>最後に確認できた結果を表示しています。接続が戻ると更新します。</span><button className="text-button" onClick={()=>void reload()}>再接続</button></div>:null}
      {game.role==="visitor"?<main className="join-page"><span className="eyebrow">第{game.round}ゲーム</span><h1>{game.title}</h1><div className="join-illustration"><Ticket size={66}/></div>{game.status==="lobby"&&!game.closed?<form onSubmit={e=>{e.preventDefault();void command({type:"join",name});}}><h2>あなたのカードを受け取ろう</h2><label htmlFor="participant-name">お名前・ニックネーム（任意）</label><input id="participant-name" value={name} onChange={e=>setName(e.target.value)} maxLength={24} placeholder="例：ビンゴ太郎"/><p className="fine">当選したとき、司会がこのお名前でお呼びします。</p><button className="button primary wide" disabled={!canOperate||game.counts.total>=70}>{busy?"カードを用意しています…":game.counts.total>=70?"受付がいっぱいです":"このゲームに参加する"}</button></form>:<div className="join-closed"><h2>{game.closed?"このイベントは終了しました":"次のゲームをお待ちください"}</h2><p>{game.closed?"ご参加ありがとうございました。":"この回の受付は終了しました。次のゲームの受付が始まると、この画面から参加できます。"}</p><p className="fine">参加済みの方は同じブラウザか、ご自身の復帰リンクから戻れます。</p><a className="button secondary" href="/">ホームへ戻る</a></div>}</main>:<main className={host?"host-main":"player-main"}>
        {host?<div hidden={hostView!=="draw"}><StageScreen game={game} online={online} joinQR={<QR value={joinUrl}/>} onRefresh={()=>void reload()} audio={null} credits={null} embedded/></div>:null}
        <div className={host?"host-console":""} hidden={host&&hostView!=="console"}>
        <div className="game-title"><div><span className="eyebrow"><span/>第{game.round}ゲーム · {game.closed?"イベント終了":game.status==="lobby"?"ただいま受付中":game.status==="ended"?"この回は終了":"みんなでビンゴ中"}</span><h1>{game.title}</h1></div>{host?<span className="game-code">参加コード <b>{game.code}</b></span>:<span className="card-name">{ownCard?.name}<small>カード {ownCard?.id}</small></span>}</div>
        {player&&game.status==="lobby"?<PlayerInvite title={game.title} code={game.code} joinUrl={joinUrl} online={online&&!expired} total={game.counts.total}><QR value={joinUrl}/></PlayerInvite>:null}
        {host&&game.status==="lobby"?<div className="lobby-layout"><section className="invite-panel"><div className="section-heading"><h2><QrCode size={20}/>スマホで参加</h2><span>アプリ不要</span></div><div className="invite-content"><div className="qr-frame"><QR value={joinUrl}/></div><div className="invite-instructions"><h3>カメラで読み取って<br/>カードを受け取ろう。</h3><p>または、ホーム画面に参加コードを入力</p><div className="big-code">{game.code}</div><button className="text-button" onClick={()=>void copy(joinUrl,"参加用リンクをコピーしました")}><Copy size={16}/>参加リンクをコピー</button><a className="text-button" href={joinUrl} target="_blank" rel="noreferrer">参加画面を開く</a></div></div></section>
          <aside className="lobby-side"><section className="attendance"><span className="step-label">READY TO PLAY</span><h2>みんな、集まった？</h2><div className="attendance-total"><b>{game.counts.digital+game.counts.paper}</b><span>人をアプリで管理</span></div><div className="attendance-breakdown"><span>スマホ <b>{game.counts.digital}人</b></span><span>アプリ発行の紙 <b>{game.counts.paper}人</b></span></div><p className="fine">市販の紙カードの人数は含みません。</p></section><div className="lobby-hint"><CircleHelp size={20}/><p>市販の紙カードは登録不要。司会が番号を読み上げ、当選を確認してください。</p></div></aside>

        </div>:host?<><div className="console-current"><span className="console-number-label">{game.status==="ended"?"最後の番号":"今回の番号"}</span><b className="console-number">{spinning?"？":latest??"—"}</b><span className="console-draw-count">{game.draws.length}回目 · リーチ {game.reachCount}人</span><strong className="console-pause">{game.bingoPause?"ビンゴで一時停止":""}</strong></div><section className="winner-panel"><div className="section-heading"><h2><Trophy size={20}/>ビンゴの確認</h2><span>{winners.length}人</span></div><p className="fine">同じ抽選回は同着です。市販の紙カードは司会が確認してください。</p>
          {winners.length?<><button className="text-button" disabled={!canOperate||spinning||continuous} onClick={()=>void command({type:"present-winners"})}><Sparkles size={17}/>当選者を紹介</button><div className="winner-list">{winners.map(c=><div className={"winner-row "+(c.confirmed?"confirmed":"")} key={c.id}><div className="winner-medal"><Trophy size={18}/></div><div><b>{c.name}</b><small>{c.id} · {c.kind==="paper"?"アプリ発行紙":"スマホ"} · {c.winRound}回目</small></div><button className="confirm-button" disabled={!canOperate||c.confirmed} onClick={()=>void command({type:"confirm",cardId:c.id})}>{c.confirmed?"確認済み":"確認する"}</button></div>)}</div></>:<div className="winner-empty"><Trophy size={44}/><h3>最初のビンゴは、だれ？</h3><p>そろったカードがここに届きます。</p></div>}
          <div className="winner-foot"><Users size={16}/>{game.counts.digital+game.counts.paper}人をアプリで管理</div>
        </section>

        </>:<>
          <div className="player-current"><span>{spinning?"まもなく番号が出ます":game.status==="lobby"?"抽選を待っています":game.status==="ended"?"最後の番号":"今回の番号"}</span><strong aria-live="polite">{spinning?"？":latest??"—"}</strong><small>{spinning?"会場の画面にもご注目ください":latest?letter(latest)+" · "+game.draws.length+"回目":"もうすぐ、はじまるよ"}</small></div>
          <div className="player-reach"><Sparkles size={16}/>アプリ連動のリーチ <b>{game.reachCount}人</b></div>
          <p className="card-feedback" role="status">{(hand.active&&hand.notice?.message)||party.feedback||"\u00a0"}</p><section className="personal-card"><div className={"card-status "+(cardBingo?"bingo":cardReach?"reach":"")} aria-live="polite">{cardBingo&&ownCard?.winRound?<><Sparkles size={23}/><div><b>ビンゴ！ おめでとう！</b><small>{ownCard.winRound}回目で成立 · 司会にカード {ownCard.id} を見せてね</small></div></>:cardReach?<><Sparkles size={21}/><div><b>リーチ！ あとひとつ。</b><small>次の番号が楽しみですね</small></div></>:<><Ticket size={20}/><div><b>あなたのビンゴカード</b><small>{hand.mode==="tap"?"番号が出たら、自分のマスをタップして開けよう":"数字は自動で開きます"}</small></div></>}</div>{ownCard?<Board card={ownCard} draws={hand.active?hand.visibleDraws:game.draws} openingNumber={hand.active?undefined:party.openingNumber} hand={hand.active?{winningCells:hand.local?.winningCells??[],tap:hand.tap,onTap:hand.tapCell}:undefined}/>:null}<div className="card-foot"><span>カード {ownCard?.id}</span><div className="open-mode-switch" role="group" aria-label="カードの開け方"><button type="button" aria-pressed={hand.mode==="tap"} onClick={()=>hand.changeMode("tap")}>自分で開ける</button><button type="button" aria-pressed={hand.mode==="auto"} onClick={()=>hand.changeMode("auto")}>自動で開く</button></div></div></section>
          {game.status==="ended"?<p className="ended-note">{game.closed?"ご参加ありがとうございました。このイベントは終了しました。":"このゲームは終了しました。次のゲームを行う場合は、この画面のままでお待ちください。"}</p>:null}<NumberHistory draws={game.draws}/>
        </>}
        {host?<HostSettings key={game.code} selected={hostSection} onSelect={setHostSection} panels={{
          paper:<><p className="fine">市販の紙カードは登録不要です。当選は司会がカードを見て確認してください。</p>{game.status==="lobby"?<section className="paper-panel"><h3>アプリ発行の紙カード</h3><div className="paper-actions"><p>アプリ発行カードは自動判定に対応。スマホと合わせて70枚までです。配ったIDを「配布済み」にしてください。</p><div className="paper-create"><label htmlFor="paper-count">枚数</label><input id="paper-count" type="number" min={1} max={70} value={paperCount} onChange={e=>setPaperCount(Number(e.target.value))}/><button className="button secondary" disabled={!canOperate} onClick={()=>void command({type:"paper",count:paperCount})}>発行する</button></div></div>
          {paperCards.length?<><div className="paper-list">{paperCards.map(c=><div className="paper-item" key={c.id}><b>{c.id}</b><button className={"paper-status "+(c.status==="active"?"distributed":"")} disabled={!canOperate} onClick={()=>void command({type:"paper-status",cardId:c.id,status:c.status==="active"?"unassigned":"active"})}>{c.status==="active"?<Check size={16}/>:<span className="empty-check"/>}{c.status==="active"?"配布済み":"未配布"}</button><button className="icon-button" aria-label={c.id+"を無効にする"} disabled={!canOperate} onClick={()=>{if(window.confirm(c.id+"を無効にします。配っていないカードですか？"))void command({type:"paper-status",cardId:c.id,status:"void"});}}><X size={15}/></button></div>)}</div><button className="text-button" onClick={()=>setDialog("print")}><Printer size={17}/>紙カードを印刷・再印刷</button></>:<p className="paper-empty">市販の紙カードを使う場合は、ここでの発行・登録は不要です。</p>}</section>:<><form className="paper-celebration" onSubmit={e=>{e.preventDefault();void command({type:"paper-celebrate",name:paperName});}}><div><h2><Ticket size={20}/>市販の紙カード</h2><p>ストップしてカードを確認してからお祝いします。</p></div><input aria-label="紙カードで当選した方のお名前（任意）" placeholder="お名前（任意）" maxLength={24} value={paperName} onChange={e=>setPaperName(e.target.value)}/><button className="button secondary" disabled={!canOperate||spinning||continuous}><Sparkles size={18}/>紙のビンゴを祝う</button></form>{paperCards.length?<button className="text-button" onClick={()=>setDialog("print")}>アプリ発行の紙カードを再印刷</button>:null}</>}</>,
          settings:<div className="draw-settings"><PartyControls party={party}/>          <section className="audio-source-setting"><h2>音を出す端末</h2><div className="segmented-options"><button disabled={!canOperate} className={game.audioSource==="host"?"selected":""} aria-pressed={game.audioSource==="host"} onClick={()=>void command({type:"set-audio-source",audioSource:"host"})}>抽選担当の端末</button><button disabled={!canOperate} className={game.audioSource==="display"?"selected":""} aria-pressed={game.audioSource==="display"} onClick={()=>void command({type:"set-audio-source",audioSource:"display"})}>別の表示端末</button></div><p className="fine">選んだ端末で音をONにしてください。参加者のスマホからは鳴りません。</p></section></div>,
          drawing:<div className="draw-settings"><section className="card-open-setting"><h2>参加者のカードの開け方（最初の設定）</h2><div className="segmented-options"><button disabled={!canOperate||game.status!=="lobby"} className={game.cardOpenMode==="tap"?"selected":""} aria-pressed={game.cardOpenMode==="tap"} onClick={()=>void command({type:"set-card-open",cardOpenMode:"tap"})}>参加者がタップして開ける</button><button disabled={!canOperate||game.status!=="lobby"} className={game.cardOpenMode==="auto"?"selected":""} aria-pressed={game.cardOpenMode==="auto"} onClick={()=>void command({type:"set-card-open",cardOpenMode:"auto"})}>自動で開く</button></div><label htmlFor="tap-auto-open">タップしなかったときに自動で開くまで</label><select id="tap-auto-open" disabled={!canOperate||game.status!=="lobby"} value={game.tapAutoOpenMs} onChange={e=>void command({type:"set-card-open",cardOpenMode:game.cardOpenMode,tapAutoOpenMs:Number(e.target.value) as 5000|8000|12000})}><option value={5000}>5秒</option><option value={8000}>8秒・標準</option><option value={12000}>12秒</option></select><p className="fine">{game.status==="lobby"?"参加者のスマホは最初この開け方になります。参加者は自分のスマホでいつでも切り替えられます。次の番号の抽選が始まると、秒数の途中でも開きます。":"ゲーム中は変更できません。参加者は自分のスマホで切り替えられます。"}</p></section><fieldset disabled={!canOperate||spinning||continuous}>
          <legend>連続抽選</legend><label htmlFor="continuous-interval">番号を表示してから、次の抽選まで</label><select id="continuous-interval" value={game.continuousIntervalMs} onChange={e=>void command({type:"set-continuous-interval",intervalMs:Number(e.target.value) as 3000|5000|8000})}><option value={3000}>3秒・速め</option><option value={5000}>5秒・標準</option><option value={8000}>8秒・ゆっくり</option></select>
          <label className="auto-stop-setting"><span>新しいビンゴで自動停止</span><input type="checkbox" checked={game.autoStopOnBingo} onChange={e=>void command({type:"set-bingo-auto-stop",autoStopOnBingo:e.target.checked})}/></label><p className="fine">スマホとアプリ発行の紙が対象。市販の紙は司会がストップします。</p>
          <label htmlFor="draw-duration">番号が出るまでの演出</label><select id="draw-duration" value={game.drawDurationMs} onChange={e=>void command({type:"set-draw-mode",mode:game.drawMode,durationMs:Number(e.target.value) as 0|700|2000})}><option value={2000}>標準・約2秒</option><option value={700}>短く・約0.7秒</option><option value={0}>演出なし</option></select>
          <p className="fine">「単発抽選」を使うときの止め方</p><div className="segmented-options"><button type="button" aria-pressed={game.drawMode==="auto"} className={game.drawMode==="auto"?"selected":""} onClick={()=>void command({type:"set-draw-mode",mode:"auto"})}>自動で番号を表示</button><button type="button" aria-pressed={game.drawMode==="manual"} className={game.drawMode==="manual"?"selected":""} onClick={()=>void command({type:"set-draw-mode",mode:"manual"})}>司会が番号を止める</button></div>
        </fieldset>
</div>,
          display:<>{wakeSettings}<p className="fine">2台目を使う場合だけ、表示専用リンクを渡してください。操作権限は共有されません。</p><div className="display-share-actions"><button className="button secondary" onClick={()=>void copy(displayUrl,"表示専用リンクをコピーしました")}><Copy size={16}/>リンクをコピー</button><a className="button secondary" href={displayUrl} target="_blank" rel="noreferrer">表示専用画面を開く</a></div></>,
          utility:<><div className="game-tools"><button className="text-button" onClick={()=>setDialog("recovery")}><Copy size={16}/>復帰リンクを控える</button>
        {host&&game.status==="playing"?<button className="text-button danger-text" disabled={!canOperate||(!adminEnd&&(spinning||continuous))} onClick={()=>setDialog("end")}>{forceEnd?"このゲームを強制終了":"このゲームを終了"}</button>:null}
        {host&&(adminEnd||game.status==="ended"||game.status==="lobby")&&!game.closed?<button className="text-button danger-text" disabled={!canOperate} onClick={()=>setDialog("close-event")}>{forceEnd?"イベントを強制終了する":"イベントを終了する"}</button>:null}
        {host?<button className="text-button" disabled={busy} onClick={async()=>{if(!window.confirm("この端末の登録を解除してログアウトします。再利用には登録か管理者ログインが必要です。"))return;try{const response=await fetch("/api/devices",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"forget"})});if(!response.ok)throw new Error("端末の登録を解除できませんでした。");await logoutStaff();setStaffAuthenticated(false);setStaffAdmin(false);setStaffRequired(true);setDialog(null);gameRef.current=null;setGame(null);}catch(e){setError((e as Error).message);}}}><LogOut size={15}/>登録解除・ログアウト</button>:null}
        <span className="expiry">{dateLabel(game.expiresAt)}まで結果を保存</span></div>{game.history.length?<section className="round-history"><h3>前のゲームの結果</h3>{game.history.map(round=><article key={round.round}><h3>第{round.round}ゲーム · 抽選{round.draws.length}回</h3><p>{round.winners.length?round.winners.map(w=>w.name+"（"+w.winRound+"回目）").join("、"):"アプリ連動のビンゴはありませんでした。"}</p><small>紙カードの祝福操作：{round.paperCelebrations}回</small></article>)}</section>:null}</>
        }}/>:<details className="host-details utility-details"><summary>復帰リンク</summary><button className="text-button" onClick={()=>setDialog("recovery")}><Copy size={16}/>復帰リンクを控える</button><p className="fine">{dateLabel(game.expiresAt)}まで結果を保存</p></details>}
        </div>
        {host?<HostControls game={game} send={command} canOperate={canOperate} cooling={drawCooling} onStart={()=>setDialog("start")} onNext={()=>setDialog("next-round")} online={online} busy={busy} controllerInterrupted={controllerInterrupted}/>:null}
      </main>}
    </>}
    {!host?<><footer className="site-footer"><span>宴のビンゴ</span><span>1〜75 / 同じ抽選回は同着 / 紙もスマホも一緒に</span></footer>{credits}</>:null}
  </div>{!needsStaff?<PartyCelebration event={(hand.active?hand.notice?.event:null)??party.celebration} onClose={()=>{hand.dismiss();party.closeCelebration();}}/>:null}
  {operationNotice&&!needsStaff?<HostOperationNotice key={operationNotice.key} title={operationNotice.title} message={operationNotice.message} hidden={Boolean(dialog)} onSettings={operationNotice.settings?()=>openHostSetting("display"):undefined}/>:null}
  {dialog&&game&&!needsStaff?<div className="modal-backdrop" onClick={()=>!busy&&setDialog(null)}><section className={"modal "+(dialog==="print"?"print-modal":dialog==="start"?"start-modal":"")} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onClick={e=>e.stopPropagation()}><button className="modal-close icon-button" onClick={()=>setDialog(null)} disabled={busy} aria-label="閉じる"><X size={22}/></button>
    {dialog==="start"?<StartPreflight game={game} music={party.music} effects={party.effects} wakeEnabled={wakeEnabled} wakeStatus={wake.status} onWakeRetry={wake.retry} onSoundSettings={()=>openHostSetting("settings")} onStart={()=>void command({type:"start"})} disabled={!canOperate}/>:dialog==="end"?<><h2 id="dialog-title">{forceEnd?"このゲームを強制終了しますか？":"このゲームを終了しますか？"}</h2><p>この回の抽選を終え、結果を保存します。同じメンバーで次のゲームを始められます。</p>{adminEnd?<p className="warning-text">抽選担当の端末が停止中でも終了できます。抽選中の番号は確定して保存し、連続抽選と担当を解除します。</p>:null}<button className="button primary wide" disabled={!canOperate} onClick={()=>void command({type:"end"})}>{forceEnd?"このゲームを強制終了する":"このゲームを終了する"}</button></>:dialog==="next-round"?<><h2 id="dialog-title">次のゲームを用意しますか？</h2><p>スマホ参加者に新しいカードを配り、受付画面に戻ります。参加URLはそのままです。</p><p className="warning-text">市販紙・アプリ発行紙とも、次の回には新しい紙カードを用意してください。前のカードは使えません。</p><button className="button primary wide" disabled={!canOperate} onClick={()=>void command({type:"next-round"})}>新しいカードで次のゲームへ</button></>:dialog==="close-event"?<><h2 id="dialog-title">{forceEnd?"イベントを強制終了しますか？":"イベントを終了しますか？"}</h2><p>すべてのゲームを終え、音と自動更新を停止します。このイベントでは次のゲームを開始できなくなります。</p>{adminEnd?<p className="warning-text">抽選担当の端末が停止中でも終了できます。抽選中の番号は確定して保存し、連続抽選と担当を解除します。</p>:null}<button className="button primary wide" disabled={!canOperate} onClick={()=>void command({type:"close-event"})}>{forceEnd?"イベントを強制終了する":"イベントを終了する"}</button></>:dialog==="recovery"?<><h2 id="dialog-title">同じ画面に戻るために</h2><p>このリンクで{host?"司会の画面":"あなたのカード"}に戻れます。{host?"登録済みの社内端末で開いてください。":"ご自身のメモなどに控えてください。"}</p><label htmlFor="recovery-link">あなた専用の復帰リンク</label><textarea id="recovery-link" value={recoveryUrl} readOnly onFocus={e=>e.target.select()}/><p className="fine">ほかの方には渡さないでください。参加案内には参加用QRを、会場表示には表示専用リンクを使います。</p><button className="button primary wide" onClick={()=>void copy(recoveryUrl,"復帰リンクをコピーしました")}><Copy size={17}/>リンクをコピー</button></>:<><h2 id="dialog-title">紙カードを印刷する</h2><p>有効な紙カード{paperCards.length}枚をA4に2枚ずつ印刷します。同じIDは1人にだけ配ってください。</p><button className="button primary wide" onClick={()=>window.print()}><Printer size={18}/>印刷画面を開く</button><div className="print-preview"><span>{paperCards[0]?.id}</span>{paperCards[0]?<Board card={{...paperCards[0],winningCells:[]}} draws={[]} compact/>:null}</div></>}
    <button className="text-button modal-cancel" disabled={busy} onClick={()=>setDialog(null)}>閉じる</button>
  </section></div>:null}
  {host&&game&&!needsStaff?<PrintPages cards={paperCards} title={game.title+" 第"+game.round+"ゲーム"} code={game.code}/>:null}
  </>;
}
