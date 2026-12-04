import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const base = process.argv[2] || 'http://127.0.0.1:5179';
assert.match(base, /^(http:\/\/(127\.0\.0\.1|localhost):\d+|https:\/\/utage-bingo(?:-[a-z0-9-]+-onogami)?\.vercel\.app)$/);
const admin = new Map(), a = new Map(), b = new Map(), c = new Map();
const games = [], devices = [];
const key = () => crypto.randomUUID().replaceAll('-', '').repeat(2);
async function api(jar, path, body, expected = 200, token = '') {
  const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: {
    ...(jar ? { cookie: [...jar].map(([k,v]) => k+'='+v).join('; ') } : {}),
    ...(token ? { authorization: 'Bearer '+token } : {}),
    ...(path.startsWith('/api/game') && jar ? { 'X-Bingo-Role': 'host' } : {}),
    ...(body ? { origin: base, 'content-type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined });
  const result = response.status === 204 ? null : await response.json();
  assert.equal(response.status, expected, path + ' ' + (body?.action || body?.type || '') + ': ' + (result?.error || ''));
  if (jar) for (const value of response.headers.getSetCookie()) {
    const pair=value.split(';')[0], i=pair.indexOf('='); if (/Max-Age=0(?:;|$)/.test(value)) jar.delete(pair.slice(0,i)); else jar.set(pair.slice(0,i),pair.slice(i+1));
  }
  return result;
}
const poll = (jar, code, expected=200, previous=null) => api(jar, '/api/game?code='+code+'&role=host'+(previous?'&sinceVersion='+previous.version+'&sinceRole=host':''), null, expected);
const command = (jar, state, type, extra={}, expected=200) => api(jar, '/api/game', {type,code:state.code,requestId:crypto.randomUUID(),expectedRound:state.round,expectedDrawCount:state.draws?.length||0,...extra}, expected);
try {
  await api(null,'/api/devices?view=games',null,401);
  await api(admin,'/api/staff',{password:process.env.BINGO_STAFF_PASSWORD});
  for (const [k,v] of admin) a.set(k,v);
  const first = await api(admin,'/api/game',{type:'create',title:'[検証用] 端末登録・複数端末',requestId:crypto.randomUUID()},200,key()); games.push(first.code);
  const other = await api(admin,'/api/game',{type:'create',title:'[検証用] 端末の範囲確認',requestId:crypto.randomUUID()},200,key()); games.push(other.code);
  const self = await api(a,'/api/devices',{action:'register-self',name:'[検証] 会社タブレットA'}); devices.push(self.device.id);
  const status = await api(a,'/api/staff'); assert.equal(status.access.kind,'company');
  const companyInvite = await api(a,'/api/devices',{action:'invite',kind:'company'});
  const enrolled = await api(b,'/api/devices',{action:'accept',invite:companyInvite.token,name:'[検証] 会社タブレットB'}); devices.push(enrolled.device.id);
  await api(new Map(),'/api/devices',{action:'accept',invite:companyInvite.token,name:'[検証] 再利用'},410);
  await api(b,'/api/devices',null,401);
  await api(b,'/api/devices',{action:'invite',kind:'company'},401);
  const eventInvite = await api(a,'/api/devices',{action:'invite',kind:'event',gameCode:first.code});
  const phone = await api(c,'/api/devices',{action:'accept',invite:eventInvite.token,name:'[検証] 応援スマホ'}); devices.push(phone.device.id);
  const scoped = await api(c,'/api/devices?view=games'); assert.deepEqual(scoped.games.map(g=>g.code),[first.code]);
  await poll(c,other.code,403);
  await api(c,'/api/game',{type:'create',requestId:crypto.randomUUID()},403,key());
  assert.ok((await api(b,'/api/devices?view=games')).games.some(g=>g.code===first.code));
  let state = await poll(b,first.code); assert.equal(state.role,'host');
  await api(null,'/api/game',{type:'join',code:first.code,requestId:crypto.randomUUID(),name:'端末検証の参加者'},200,key());
  state=await command(b,state,'take-control',{expectedControllerId:null});
  assert.equal(state.controller.isCurrent,true);
  await command(a,state,'start',{},409);
  state=await command(b,state,'set-draw-mode',{mode:'auto',durationMs:0});
  state=await command(b,state,'start');
  state=await command(b,state,'start-continuous'); assert.equal(state.draws.length,1);
  await command(a,state,'start-continuous',{},409);
  await command(a,state,'take-control',{expectedControllerId:state.controller.id},409);
  state=await command(a,state,'stop-continuous',{continuousId:state.continuous.id}); assert.equal(state.continuous,null);
  state=await command(a,state,'take-control',{expectedControllerId:state.controller.id}); assert.equal(state.controller.isCurrent,true);
  assert.equal((await poll(b,first.code)).controller.isCurrent,false);
  await delay(750);
  state=await command(a,state,'start-continuous');
  state=await command(c,state,'stop-continuous',{continuousId:state.continuous.id}); assert.equal(state.draws.length,2);
  const lastB=await poll(b,first.code);
  await api(a,'/api/devices',{action:'revoke',id:enrolled.device.id});
  await poll(b,first.code,401,lastB);
  await command(b,state,'set-audio-source',{audioSource:'display'},401);
  assert.equal((await api(b,'/api/staff')).authenticated,false);
  assert.equal((await api(a,'/api/staff')).access.expiresAt,null);
  state=await command(a,state,'close-event'); assert.equal(state.closed,true);
  await poll(c,first.code,401);
  const list=await api(a,'/api/devices'); assert.equal(list.devices.find(d=>d.id===phone.device.id).active,false);
  console.log(JSON.stringify({passed:true,registeredDevices:3,singleUseInvite:true,privateScope:true,adminStepUp:true,multiDeviceSharedGame:true,oneController:true,stopFromOtherDevice:true,handover:true,revokedCookieRejected:true,eventEndExpiresPhone:true,noDeviceDayLimit:true,fixtureGames:games}));
} finally {
  if(admin.size) {
    for(const code of games) {
      let state=await poll(admin,code);
      if(state.closed)continue;
      if(state.continuous)state=await command(admin,state,'stop-continuous',{continuousId:state.continuous.id});
      if(state.spin)state=await command(admin,state,'stop');
      if(state.controller&&!state.controller.isCurrent)state=await command(admin,state,'take-control',{expectedControllerId:state.controller.id});
      await command(admin,state,'close-event');
    }
    for(const id of devices)await api(admin,'/api/devices',{action:'revoke',id});
    console.log(JSON.stringify({cleanup:'test events closed and test devices revoked; no records deleted'}));
  }
}
