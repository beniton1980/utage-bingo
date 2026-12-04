import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { initialGame, applyCommand, viewGame } from '../lib/bingo-engine.ts';
import { partyEvent } from '../lib/party-events.ts';
import { MUSIC_TRACKS, isMusicTrack } from '../lib/party-music.ts';
import { DEFAULT_EFFECTS_LEVEL, PartyAudio } from '../lib/party-audio.ts';
const owner='host',actor='player';
function snapshot(g,actor){return structuredClone(viewGame(g,actor));}
function fixture(){
 const g=initialGame('ABC234','演出確認',owner,Date.now());
 applyCommand(g,actor,{type:'join',requestId:crypto.randomUUID()});
 applyCommand(g,owner,{type:'paper',count:1,expectedRound:g.round,requestId:crypto.randomUUID()});
 g.cards[1].status='active';g.cards[1].cells=[...g.cards[0].cells];g.status='playing';
 g.displayHash='display';
 return g;
}
function next(g,n){g.draws.push(n);g.drawAt=Date.now();g.version++;}
test('opening effects only accompany a fresh next result; no replay on reload, duplicate, catch-up or stale response',()=>{
 const g=fixture();const before=snapshot(g,actor);assert.equal(partyEvent(null,before),null);
 next(g,g.cards[0].cells[0]);const after=snapshot(g,actor);assert.equal(partyEvent(before,after).hit,true);
 assert.equal(partyEvent(after,after),null);assert.equal(partyEvent(null,after),null);
 assert.equal(partyEvent(before,{...after,serverNow:after.drawAt+6001}),null);
 next(g,g.cards[0].cells[1]);assert.equal(partyEvent(before,snapshot(g,actor)),null);
 assert.equal(partyEvent(before,{...after,code:'XYZ234'}),null);
 assert.equal(partyEvent(before,{...after,round:before.round+1}),null);
 assert.equal(partyEvent(snapshot(g,''),snapshot(g,'')),null);
});
test('first bingo celebrates ties on host and display without exposing display card layouts; later lines do not replay',()=>{
 const g=fixture();g.draws=g.cards[0].cells.slice(0,4);g.drawAt=Date.now();
 const beforeHost=snapshot(g,owner),beforePlayer=snapshot(g,actor),beforeDisplay=snapshot(g,'display');
 next(g,g.cards[0].cells[4]);const wonHost=snapshot(g,owner),wonPlayer=snapshot(g,actor),wonDisplay=snapshot(g,'display');
 assert.equal(partyEvent(beforeHost,wonHost).winners.length,2);
 assert.equal(partyEvent(beforeDisplay,wonDisplay).winners.length,2);
 assert.equal(wonDisplay.cards.length,0);
 assert.equal(partyEvent(beforePlayer,wonPlayer).winners.length,1);
 assert.equal(partyEvent(beforePlayer,wonPlayer).hit,true);assert.equal(partyEvent(null,wonPlayer),null);
 next(g,g.cards[0].cells[5]);assert.equal(partyEvent(wonHost,snapshot(g,owner)).winners.length,0);
});
test('manual paper celebration is separate from managed winners and does not replay after reload or next round',()=>{
 const g=fixture();const before=snapshot(g,'display');
 applyCommand(g,owner,{type:'paper-celebrate',name:'紙のお客様',expectedRound:g.round,requestId:crypto.randomUUID()});
 const after=snapshot(g,'display');
 const event=partyEvent(before,after);
 assert.equal(event.kind,'paper');assert.equal(event.name,'紙のお客様');assert.equal(event.winners.length,0);
 assert.equal(after.winnerSummaries.length,0);
 assert.equal(partyEvent(null,after),null);assert.equal(partyEvent(after,after),null);
 assert.equal(partyEvent(before,{...after,serverNow:after.celebration.at+6001}),null);
 assert.equal(partyEvent(before,{...after,round:after.round+1}),null);
});
test('bundled music consists of the exact licensed recordings with readable credits',async()=>{
 assert.equal(MUSIC_TRACKS.length,2);
 assert.equal(isMusicTrack('calm'),false);assert.equal(isMusicTrack('pop'),false);
 for(const track of MUSIC_TRACKS){
   const bytes=await readFile(new URL('../public'+track.src,import.meta.url));
   assert.equal(createHash('sha256').update(bytes).digest('hex'),track.sha256);
   assert.ok(bytes.length>1_000_000);
   assert.ok(track.seconds>180);
 }
 const credits=await readFile(new URL('../public/audio/README.txt',import.meta.url),'utf8');
 for(const track of MUSIC_TRACKS) assert.ok(credits.includes(track.title));
 assert.ok(credits.includes('Kevin MacLeod'));
 assert.ok(credits.includes('https://creativecommons.org/licenses/by/4.0/'));
});

function fakeAudioEnvironment(behavior=()=>Promise.resolve()){
 const active=new Set(),elements=new Map(),gains=[];
 class Context{
   state='running';currentTime=0;destination={};
   createGain(){
     const gain={value:1,setTargetAtTime(value){this.value=value;},setValueAtTime(value){this.value=value;},cancelScheduledValues(){}};
     gains.push(gain);return{gain,connect(){},disconnect(){}};
   }
   createMediaElementSource(){return{connect(){},disconnect(){}};}
   resume(){this.state='running';return Promise.resolve();}
   close(){this.state='closed';return Promise.resolve();}
 }
 const prepare=track=>{
   const element={
     paused:true,
     play(){this.paused=false;active.add(this);assert.equal(active.size,1,'recordings must not overlap');return behavior(track,this,active);},
     pause(){this.paused=true;active.delete(this);},
     removeAttribute(){},
     load(){},
   };
   elements.set(track,element);return element;
 };
 return{Context,prepare,active,elements,gains};
}

test('changing licensed recordings stops the previous one, reuses media elements, and preserves independent levels',async()=>{
 const prior=globalThis.window,env=fakeAudioEnvironment();
 globalThis.window={AudioContext:env.Context};
 try{
   const audio=new PartyAudio(env.prepare);
   audio.musicVolume(.2);audio.effectsVolume(.4);
   assert.equal(await audio.startMusic('lobby'),true);
   const first=env.elements.get('lobby');
   assert.equal(await audio.startMusic('lobby'),true);assert.equal(env.elements.size,1);
   assert.equal(await audio.startMusic('carefree'),true);assert.equal(first.paused,true);assert.equal(env.active.size,1);
   assert.equal(env.gains[1].value,.2);assert.equal(env.gains[2].value,.4);
   await audio.startMusic('lobby');assert.equal(env.elements.size,2);assert.equal([...env.active][0],first);
   audio.stopMusic();assert.equal(env.active.size,0);audio.dispose();
 }finally{if(prior===undefined)delete globalThis.window;else globalThis.window=prior;}
});
test('muting during media preparation stays silent when the late play promise resolves',async()=>{
 const prior=globalThis.window,pending=new Map();
 const env=fakeAudioEnvironment((track,element,active)=>new Promise(resolve=>pending.set(track,()=>{element.paused=false;active.add(element);resolve();})));
 globalThis.window={AudioContext:env.Context};
 try{
   const audio=new PartyAudio(env.prepare);
   const delayed=audio.startMusic('lobby');audio.silence();assert.equal(env.active.size,0);
   pending.get('lobby')();assert.equal(await delayed,false);assert.equal(env.active.size,0);
   audio.dispose();
 }finally{if(prior===undefined)delete globalThis.window;else globalThis.window=prior;}
});
test('a stale music selection cannot replace or stop the newer recording',async()=>{
 const prior=globalThis.window,pending=new Map();
 const env=fakeAudioEnvironment(track=>new Promise(resolve=>pending.set(track,resolve)));
 globalThis.window={AudioContext:env.Context};
 try{
   const audio=new PartyAudio(env.prepare);
   const old=audio.startMusic('lobby');
   const newer=audio.startMusic('carefree');
   pending.get('carefree')();assert.equal(await newer,true);
   pending.get('lobby')();assert.equal(await old,false);
   assert.equal(env.active.size,1);assert.equal([...env.active][0],env.elements.get('carefree'));
   audio.dispose();assert.equal(env.active.size,0);
 }finally{if(prior===undefined)delete globalThis.window;else globalThis.window=prior;}
});
test('effects start at 70% and pass through a limiter when the browser provides one',()=>{
 const prior=globalThis.window,env=fakeAudioEnvironment(),connections=[];
 class Context extends env.Context{
   createDynamicsCompressor(){const param=()=>({value:0});const node={threshold:param(),knee:param(),ratio:param(),attack:param(),release:param(),connect(target){connections.push(['limiter',target]);}};return node;}
 }
 globalThis.window={AudioContext:Context};
 try{
   const audio=new PartyAudio(env.prepare);
   assert.equal(DEFAULT_EFFECTS_LEVEL,.7);assert.equal(env.gains[2].value,.7);
   assert.equal(connections.length,1,'the limiter feeds the master output');
   audio.dispose();
   const plainEnv=fakeAudioEnvironment();globalThis.window={AudioContext:plainEnv.Context};
   const plain=new PartyAudio(plainEnv.prepare);assert.equal(plainEnv.gains[2].value,.7,'browsers without a limiter still play effects');plain.dispose();
 }finally{if(prior===undefined)delete globalThis.window;else globalThis.window=prior;}
});
