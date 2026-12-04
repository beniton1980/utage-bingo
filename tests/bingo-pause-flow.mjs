import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {judge} from '../lib/bingo-engine.ts';
const base=process.argv[2]||'http://127.0.0.1:5179';
if(!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))throw Error('This acceptance test is local-only');
const host=crypto.randomUUID().replaceAll('-','').repeat(2),players=Array.from({length:70},()=>crypto.randomUUID().replaceAll('-','').repeat(2));
const tab=crypto.randomUUID();
let state={code:'',round:1},cookie='',closed=false;
async function api(auth,body){
 const res=await fetch(base+'/api/game'+(body?'':'?code='+state.code+(auth===host?'&role=host':'')),{method:body?'POST':'GET',headers:{authorization:'Bearer '+auth,...(auth===host?{cookie,'X-Bingo-Tab':tab,...(!body&&state?.continuous?{'X-Bingo-Heartbeat':'1','X-Bingo-Run':state.continuous.id,'X-Bingo-Origin':base}:{})}:{}),...(body?{'content-type':'application/json',origin:base}:{})},body:body?JSON.stringify({code:state.code,requestId:crypto.randomUUID(),expectedRound:state.round,expectedDrawCount:state.draws?.length||0,...body}):undefined});
 assert.equal(res.status,200,'bingo-pause API '+(body?.type||'poll'));return await res.json();
}
try{
 const login=await fetch(base+'/api/staff',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({password:process.env.BINGO_STAFF_PASSWORD})});
 assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];
 state=await api(host,{type:'create',title:'[検証用] ビンゴ自動停止・70人'});
 const display=state.displayToken;assert.equal(state.autoStopOnBingo,true);
 const joined=await Promise.all(players.map((p,i)=>api(p,{type:'join',name:'自動停止'+(i+1)})));
 state=await api(host,{type:'set-draw-mode',mode:'auto',durationMs:0});state=await api(host,{type:'set-continuous-interval',intervalMs:3000});
 state=await api(host,{type:'start'});state=await api(host,{type:'start-continuous'});
 const deadline=Date.now()+240000;
 while(state.continuous&&Date.now()<deadline){await delay(900);state=await api(host);}
 assert.ok(state.bingoPause,'a real random draw must stop at the first bingo');
 assert.equal(state.spin,null);assert.equal(state.continuous,null);
 const paused=[...state.draws],expected=joined.map(v=>v.cards[0]).filter(c=>judge(c.cells,paused).winRound===paused.length).map(c=>c.id).sort();
 assert.ok(expected.length);assert.deepEqual([...state.bingoPause.cardIds].sort(),expected);
 const fanout=await Promise.all(players.map(p=>api(p)));assert.ok(fanout.every(v=>JSON.stringify(v.draws)===JSON.stringify(paused)&&v.continuous===null&&v.spin===null));
 await delay(4200);state=await api(host);assert.deepEqual(state.draws,paused);
 // Resume makes exactly one fresh draw; old winners alone cannot stop it.
 state=await api(host,{type:'start-continuous'});assert.equal(state.draws.length,paused.length+1);
 const newWinners=joined.filter(v=>judge(v.cards[0].cells,state.draws).winRound===state.draws.length);
 assert.equal(Boolean(state.bingoPause),newWinners.length>0);
 if(state.continuous)state=await api(host,{type:'stop-continuous',continuousId:state.continuous.id});
 state=await api(host,{type:'set-continuous-interval',intervalMs:5000});
 state=await api(host,{type:'end'});state=await api(host,{type:'next-round'});assert.equal(state.bingoPause,null);assert.equal(state.continuous,null);assert.equal(state.counts.digital,70);
 state=await api(host,{type:'close-event'});closed=true;
 console.log(JSON.stringify({passed:true,code:state.code,participants:70,pausedAt:paused.length,tiedWinners:expected.length,deliveries:70,pausePersisted:true,resume:true,nextRound:true,closed:true}));
}finally{
 if(cookie&&state.code&&!closed){state=await api(host);if(state.continuous)state=await api(host,{type:'stop-continuous',continuousId:state.continuous.id});if(state.spin)state=await api(host,{type:'stop'});if(!state.closed)await api(host,{type:'close-event'});}
 if(cookie)await fetch(base+'/api/staff',{method:'DELETE',headers:{cookie,origin:base}});
}

