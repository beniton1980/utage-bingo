"use client";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Maximize2, Minimize2, Sparkles, Trophy, WifiOff } from "lucide-react";
import type { GameView } from "../lib/bingo-engine";
import { installFullscreenViewport } from "../lib/fullscreen-viewport";

function subscribeFullscreen(onChange: () => void) {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
}
const getFullscreen = () => Boolean(document.fullscreenElement);
const getServerFullscreen = () => false;
const homeScreenHelp = "iPadではSafariの共有メニューから「ホーム画面に追加」し、「Webアプリとして開く」がある場合はオンにして、追加したアイコンから開いてください。";

export default function StageScreen({game,online,joinQR,onRefresh,audio,credits,screenSettings,embedded=false}:{
  game:GameView;online:boolean;joinQR:ReactNode;onRefresh:()=>void;audio:ReactNode;credits:ReactNode;screenSettings?:ReactNode;embedded?:boolean;
}) {
  const full=useSyncExternalStore(subscribeFullscreen,getFullscreen,getServerFullscreen);
  // Let the screen reach the edges only while in full screen (see lib/fullscreen-viewport).
  useEffect(()=>installFullscreenViewport(),[]);
  const [screenError,setScreenError]=useState("");
  const latest=game.draws.at(-1);const spinning=Boolean(game.spin);
  const winRound=Math.max(0,...game.winnerSummaries.map(w=>w.winRound));
  const recentWinners=game.winnerSummaries.filter(w=>w.winRound===winRound);
  const presented=game.celebration?.kind==="managed"?game.winnerSummaries.filter(w=>game.celebration?.cardIds.includes(w.id)):recentWinners;
  const paper=game.celebration?.kind==="paper"&&game.celebration.at>=game.drawAt?game.celebration:null;
  const numbers=new Set(game.draws);
  async function fullscreen(){
    setScreenError("");
    try{
      if(document.fullscreenElement){await document.exitFullscreen();}
      else if(document.documentElement.requestFullscreen){await document.documentElement.requestFullscreen();}
      else setScreenError("このブラウザでは全画面ボタンを利用できません。"+homeScreenHelp);
    }catch{setScreenError("全画面に切り替えられませんでした。"+homeScreenHelp);}
  }
  return <div className={"venue-screen "+(embedded?"venue-embedded ":"")+(spinning?"is-spinning":"")}>
    <header className="venue-header"><div>{!embedded?<span className="venue-brand">宴のビンゴ</span>:null}<h1>{game.title}</h1></div><div className="venue-header-actions"><span className="venue-round">第{game.round}ゲーム</span>{embedded?<button className="venue-fullscreen" aria-label={full?"全画面を解除":"全画面にする"} onClick={()=>void fullscreen()}>{full?<Minimize2 size={20}/>:<Maximize2 size={20}/>}</button>:null}</div></header>
    {!embedded&&!online&&!game.closed?<div className="venue-connection" role="status"><WifiOff size={22}/>接続を確認しています。最後に届いた番号を表示中です。<button onClick={onRefresh}>再確認</button></div>:null}
    {game.status==="lobby"?<main className="venue-lobby"><section><span className="venue-eyebrow">みんな、準備はいいですか？</span><h2>同じ番号に、<br/>みんなでわくわく。</h2><p>スマホはQRからカードを受け取ろう。<br/>紙のカードも、一緒に参加できます。</p><div className="venue-attendance"><strong>{game.counts.digital+game.counts.paper}</strong><span>人がアプリ連動で参加</span></div><p className="venue-paper-note">紙のカードは司会が番号を読み上げ、当選を確認します。</p></section><aside className="venue-join">{joinQR}<span>参加コード</span><b>{game.code}</b><p>アプリのインストールは不要です</p></aside></main>:<main className="venue-main">
      <section className="venue-number-panel"><span className="venue-eyebrow">{spinning?"どの番号が、出るかな？":game.status==="ended"?"最後の番号":"今回の番号"}</span><div className="venue-number" key={String(game.round)+"-"+(spinning?"spin":latest)}><small>{spinning?"B I N G O":latest?"BINGO"[Math.floor((latest-1)/15)]:"READY"}</small><strong aria-live="polite">{spinning?"？":latest??"—"}</strong></div><p className="venue-caption">{spinning?"もう少し、お楽しみに。":game.closed?"ご参加ありがとうございました。":game.status==="ended"?"このゲームは終了しました。":latest?"お手元のカードを、チェック！":"さあ、はじめましょう。"}</p>
        <div className="venue-counters"><div><Sparkles size={23}/><span>アプリ連動のリーチ</span><b>{game.reachCount}<small>人</small></b></div><div><Trophy size={23}/><span>アプリ連動のビンゴ</span><b>{game.winnerSummaries.length}<small>人</small></b></div></div><p className="venue-count-note">市販の紙カードの人数は含みません</p>
      </section><aside className="venue-side">
        <section className="venue-winners"><h2><Trophy size={24}/>{paper?"紙カードでビンゴ！":"直近のビンゴ"}</h2>{paper?<><p className="venue-paper-winner">{paper.name||"紙カードのお客様"}</p><p>おめでとうございます！</p></>:presented.length?<><div className="venue-winner-names">{presented.slice(0,8).map(w=><span key={w.id}>{w.name}</span>)}</div>{presented.length>8?<p>ほか{presented.length-8}名 · 合計{presented.length}名</p>:null}<p>同じ抽選回は、みなさん同着です</p></>:<p className="venue-winner-wait">最初のビンゴは、だれ？</p>}</section>
        <section className="venue-recent"><h2>最近出た番号</h2><div>{game.draws.slice(-6).reverse().map((n,i)=><span key={n} className={i===0?"latest":""}><small>{i===0?"今回":(game.draws.length-i)+"回目"}</small><b>{n}</b></span>)}</div></section>
      </aside>
      <section className="venue-history" aria-label="出た番号の一覧">{Array.from({length:75},(_,i)=>i+1).map(n=><span className={numbers.has(n)?"drawn":""} key={n}>{n}</span>)}</section>
    </main>}
    {!embedded?<footer className="venue-footer"><span>魚時会館おさかな亭 · 紙もスマホも、同じわくわくを。</span><button onClick={()=>void fullscreen()}>{full?<Minimize2 size={18}/>:<Maximize2 size={18}/>}全画面</button></footer>:null}
    {screenError?<p className="venue-screen-error" role="status">{screenError}</p>:null}
    {!embedded?<><details className="venue-sound"><summary>{screenSettings?"この画面の設定":"この画面の音を設定する"}</summary>{screenSettings}{audio}</details><div className="venue-credits">{credits}</div></>:null}
  </div>;
}
