import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

const base = process.argv[2] || 'http://localhost:5179';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base)) throw Error('This acceptance test is local-only');
if (!process.env.BINGO_STAFF_PASSWORD) throw Error('Set a staff password for the verification');
const token = () => crypto.randomUUID().replaceAll('-', '').repeat(2);
const host = token(), players = Array.from({length:70},token);
const tab=crypto.randomUUID();
let cookie='',state,displayToken,closed=false;
const started=performance.now();
async function api(auth,body,expected=200,prior) {
  const query='?code='+state.code+(auth===host?'&role=host':'')+(prior?'&sinceVersion='+prior.version+'&sinceRole='+prior.role:'');
  const res=await fetch(base+'/api/game'+(body?'':query),{
    method:body?'POST':'GET',headers:{authorization:'Bearer '+auth,...(auth===host?{cookie,'X-Bingo-Tab':tab,...(!body&&state?.continuous?{'X-Bingo-Heartbeat':'1','X-Bingo-Run':state.continuous.id,'X-Bingo-Origin':base}:{})}:{}),...(body?{'content-type':'application/json',origin:base}:{})},
    body:body?JSON.stringify({code:state?.code||'',requestId:crypto.randomUUID(),expectedRound:state?.round||1,...body}):undefined,
  });
  assert.equal(res.status,expected,'continuous API '+(body?.type||'poll'));
  return res.status===204?null:await res.json();
}
try {
  const login=await fetch(base+'/api/staff',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({password:process.env.BINGO_STAFF_PASSWORD})});
  assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];
  state={code:'',round:1};state=await api(host,{type:'create',title:'[検証用] 連続抽選・70人'});displayToken=state.displayToken;
  assert.equal(state.continuousIntervalMs,5000);assert.equal(state.continuous,null);
  const joined=await Promise.all(players.map((p,i)=>api(p,{type:'join',name:'連続検証'+(i+1)})));
  state=await api(host,{type:'start'});
  await api(players[0],{type:'start-continuous',expectedDrawCount:0},401);
  state=await api(host,{type:'start-continuous',expectedDrawCount:0});
  const runId=state.continuous.id;
  console.log(JSON.stringify({phase:'continuous-start',code:state.code,participants:70,intervalMs:5000}));
  let seen=0,deliveries=0,lastVersion=state.version;
  const deadline=performance.now()+45000;
  // Only the controlling host poll starts a new number; venue reads publish the same result.
  while(seen<3 && performance.now()<deadline) {
    await api(host);
    const view=await api(displayToken);
    assert.ok(view.version>=lastVersion);lastVersion=view.version;
    assert.equal(view.cards.length,0);assert.equal(view.continuous.id,runId);
    if(view.spin)assert.equal('number' in view.spin,false);
    if(view.draws.length>seen) {
      assert.equal(view.draws.length,seen+1,'no missed or batched draws');
      assert.equal(view.spin,null);
      assert.ok(view.continuous.nextDrawAt-view.serverNow>4500,'the number gets a full display interval');
      const fanout=await Promise.all(players.map(p=>api(p)));
      for(let i=0;i<fanout.length;i++) {
        assert.deepEqual(fanout[i].draws,view.draws);
        assert.deepEqual(fanout[i].cards[0].cells,joined[i].cards[0].cells);
        assert.equal(fanout[i].reachCount,view.reachCount);
      }
      deliveries+=fanout.length;seen=view.draws.length;
      console.log(JSON.stringify({phase:'continuous-reveal',draws:seen,deliveries}));
    }
    if(seen<3)await delay(300);
  }
  assert.equal(seen,3);
  // Keep the host's intentionally stale expected count. Stop must still work.
  state=await api(host,{type:'stop-continuous',continuousId:runId,expectedDrawCount:0});
  assert.equal(state.continuous,null);assert.equal(state.spin,null);assert.equal(state.draws.length,3);
  const stopped=[...state.draws];
  await delay(7500);
  const after=await api(displayToken);assert.deepEqual(after.draws,stopped);assert.equal(after.spin,null);assert.equal(after.continuous,null);
  state=await api(host,{type:'start-continuous',expectedDrawCount:3});const resumedId=state.continuous.id;
  assert.notEqual(resumedId,runId);
  await api(host,{type:'stop-continuous',continuousId:runId},409);
  state=await api(host,{type:'stop-continuous',continuousId:resumedId,expectedDrawCount:0});
  assert.equal(state.draws.length,4);assert.equal(state.continuous,null);assert.equal(state.spin,null);
  const resumed=[...state.draws];await delay(7500);
  assert.deepEqual((await api(displayToken)).draws,resumed);
  state=await api(host,{type:'end'});state=await api(host,{type:'next-round'});
  assert.equal(state.round,2);assert.equal(state.continuous,null);assert.equal(state.counts.digital,70);assert.equal(state.draws.length,0);
  state=await api(host,{type:'close-event'});closed=true;
  console.log(JSON.stringify({passed:true,participants:70,automaticReveals:3,deliveries,defaultDisplayIntervalMs:5000,controllerHeartbeatProgress:true,staleCountStop:true,stopDuringDisplay:true,stopDuringSpin:true,noRestartAfterStop:true,resume:true,oldRunStopRejected:true,nextRoundPaused:true,closed:state.closed,elapsedMs:Math.round(performance.now()-started)}));
} finally {
  if(cookie && state?.code && !closed) {
    try {
      state=await api(host);
      if(state.continuous)state=await api(host,{type:'stop-continuous',continuousId:state.continuous.id});
      if(state.spin)state=await api(host,{type:'stop',expectedDrawCount:state.draws.length});
      if(!state.closed)await api(host,{type:'close-event'});
      console.log(JSON.stringify({phase:'cleanup',closed:true}));
    } catch(error) { console.error('Fixture cleanup requires follow-up:',state.code,error.message); }
  }
  if(cookie)await fetch(base+'/api/staff',{method:'DELETE',headers:{cookie,origin:base}});
}
