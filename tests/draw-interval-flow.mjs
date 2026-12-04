import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const base=process.argv[2]||'http://127.0.0.1:5179';
if(!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))throw Error('This acceptance test is local-only');
const host=crypto.randomUUID().replaceAll('-','').repeat(2),player=crypto.randomUUID().replaceAll('-','').repeat(2);
const tab=crypto.randomUUID();
let state={code:'',round:1},cookie='',closed=false;
async function api(auth,body){
 const response=await fetch(base+'/api/game'+(body?'':'?code='+state.code+(auth===host?'&role=host':'')),{method:body?'POST':'GET',headers:{authorization:'Bearer '+auth,...(auth===host?{cookie,'X-Bingo-Tab':tab,...(!body&&state?.continuous?{'X-Bingo-Heartbeat':'1','X-Bingo-Run':state.continuous.id,'X-Bingo-Origin':base}:{})}:{}),...(body?{'content-type':'application/json',origin:base}:{})},body:body?JSON.stringify({code:state.code,requestId:crypto.randomUUID(),expectedRound:state.round,expectedDrawCount:state.draws?.length||0,...body}):undefined});
 assert.equal(response.status,200,'interval API '+(body?.type||'poll'));return await response.json();
}
try{
 const login=await fetch(base+'/api/staff',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({password:process.env.BINGO_STAFF_PASSWORD})});
 assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];
 state=await api(host,{type:'create',title:'[検証用] 抽選間隔'});
 const display=state.displayToken;
 await api(player,{type:'join',name:'操作検証'});
 state=await api(host,{type:'set-draw-mode',mode:'auto',durationMs:0});
 state=await api(host,{type:'start'});state=await api(host,{type:'start-continuous'});
 const runId=state.continuous.id;
 state=await api(host,{type:'set-continuous-interval',intervalMs:8000});
 assert.equal(state.continuous.id,runId);assert.equal(state.draws.length,1);assert.equal(state.continuousIntervalMs,8000);
 assert.ok(state.continuous.nextDrawAt-state.serverNow>6000);
 state=await api(host,{type:'set-continuous-interval',intervalMs:3000});
 assert.equal(state.draws.length,1);assert.ok(state.continuous.nextDrawAt-state.serverNow>2000);
 await delay(800);state=await api(display);assert.equal(state.draws.length,1,'tempo change must not immediately draw');
 await delay(Math.max(0,state.continuous.nextDrawAt-state.serverNow)+150);state=await api(host);assert.equal(state.draws.length,2);assert.equal(state.continuousIntervalMs,3000);
 state=await api(host,{type:'stop-continuous',continuousId:runId});
 state=await api(host,{type:'set-continuous-interval',intervalMs:5000});assert.equal(state.continuous,null);
 state=await api(host,{type:'end'});state=await api(host,{type:'close-event'});closed=true;
 console.log(JSON.stringify({passed:true,code:state.code,liveIntervalChange:true,fullNewWait:true,stopPreserved:true,closed}));
}finally{
 if(cookie&&state.code&&!closed){state=await api(host);if(state.continuous)state=await api(host,{type:'stop-continuous',continuousId:state.continuous.id});if(state.spin)state=await api(host,{type:'stop'});if(!state.closed)await api(host,{type:'close-event'});}
 if(cookie)await fetch(base+'/api/staff',{method:'DELETE',headers:{cookie,origin:base}});
}

