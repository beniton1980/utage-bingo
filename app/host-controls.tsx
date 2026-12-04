"use client";
import type { GameView, Command } from "../lib/bingo-engine";
import DrawInterval from "./draw-interval";
export type SendCommand=(body:Partial<Command>&{type:string})=>Promise<boolean>;

export default function HostControls({game,send,canOperate,cooling,onStart,onNext,online,busy,controllerInterrupted=false}:{
  game:GameView;send:SendCommand;canOperate:boolean;cooling:boolean;onStart:()=>void;onNext:()=>void;online:boolean;busy:boolean;controllerInterrupted?:boolean;
}){
  const run=game.continuous,spinning=Boolean(game.spin);
  const controlsHere=!game.controller||game.controller.isCurrent;
  const state=!online?"通信を確認中":game.closed?"イベント終了":game.status==="lobby"?"参加受付中":game.status==="ended"?"この回は終了":controllerInterrupted||game.controllerPause?run||spinning?"停止を確認中":"通信断により停止":run?"連続抽選中":spinning?"抽選中":game.bingoPause?"ビンゴで一時停止":"停止中";
  const stopping=Boolean(run)||spinning;
  const primaryLabel=game.closed?"イベント終了":game.status==="lobby"?"ゲーム開始":game.status==="ended"?"次のゲームへ":stopping?"抽選停止":"連続抽選";
  const primaryDisabled=!canOperate||(!stopping&&!controlsHere)||(game.status==="lobby"?game.counts.digital+game.counts.paper===0:game.status==="playing"&&!stopping?cooling:false);
  function primaryAction(){
    if(game.closed)return;
    if(game.status==="lobby")return onStart();
    if(game.status==="ended")return onNext();
    if(run)return void send({type:"stop-continuous",continuousId:run.id});
    void send({type:spinning?"stop":"start-continuous"});
  }
  return <section className="host-control-dock" aria-label="ゲームの進行操作">
    <div className="host-control-status"><div className="controller-slot" title={game.controller?"抽選担当："+game.controller.name:"操作を開始した端末が抽選を担当します"}>{!controlsHere&&!stopping&&!game.closed?<button className="controller-claim" disabled={!canOperate} onClick={()=>void send({type:"take-control",expectedControllerId:game.controller?.id??null,expectedControllerClaimId:game.controller?.claimId??null})}>この端末で担当</button>:<b role="status">{busy?"操作を反映中…":state}</b>}</div><div className="host-control-detail">{game.status==="lobby"?`${game.counts.digital+game.counts.paper}人が参加`:game.status==="playing"?<DrawInterval value={game.continuousIntervalMs} autoStop={game.autoStopOnBingo} disabled={!canOperate} send={send}/>:`抽選${game.draws.length}回 · ビンゴ${game.winnerSummaries.length}人`}</div></div>
    <div className="host-control-actions">
      <button className="button coral dock-primary" disabled={primaryDisabled} onClick={primaryAction}><span className="dock-label">{primaryLabel}</span></button>
      <button className="button secondary dock-secondary" disabled={!canOperate||!controlsHere||cooling||stopping||game.status!=="playing"} onClick={()=>void send({type:"draw"})}><span className="dock-label">単発抽選</span></button>
    </div>
  </section>;
}
