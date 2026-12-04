import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hashToken, CONTROLLER_LEASE_MS } from '../lib/bingo-engine.ts';
import { createGame, commandGame as commandStoredGame, readGame, cleanup, pollGame } from '../lib/bingo-store.ts';

// Default: embedded, real Postgres via PGlite. Set this explicit TEST variable
// only for a dedicated Neon verification branch, never the production database.
const connectionString = process.env.BINGO_TEST_DATABASE_URL;
let db, close, lastResult;
const token = () => crypto.randomUUID().replaceAll('-', '').repeat(2);
const request = (type, extra = {}) => ({ type, requestId: crypto.randomUUID(), expectedRound: 1, ...extra });
const operator = { id: 'store-controller', name: 'Store controller', tabId: crypto.randomUUID() };
function commandGame(db, code, actor, cmd, who=operator) { return commandStoredGame(db, code, actor, cmd, who); }

before(async () => {
  const journal = JSON.parse(await readFile(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8'));
  const migration = (await Promise.all(journal.entries.map(entry=>readFile(new URL('../drizzle/'+entry.tag+'.sql',import.meta.url),'utf8')))).join('\n');
  if (connectionString) {
    const { Pool } = await import('pg');
    const schema = 'bingo_test_' + crypto.randomUUID().replaceAll('-', '');
    const pool = new Pool({ connectionString, max: 20, options: '-c search_path=' + schema, connectionTimeoutMillis: 10_000 });
    await pool.query('CREATE SCHEMA "' + schema + '"');
    await pool.query(migration);
    db = { async query(sql, args) { const result = await pool.query(sql, args); lastResult = result.rows; return result; } };
    close = async () => {
      // This randomly named schema was created by this run and contains only fixtures.
      try { await pool.query('DROP SCHEMA "' + schema + '" CASCADE'); }
      finally { await pool.end(); }
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite();
    await pg.exec(migration);
    db = { async query(sql, args) {
      const result = await pg.query(sql, args);
      lastResult = result.rows;
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    } };
    close = () => pg.close();
  }
});
after(async () => { await close?.(); });

test('admin closure racing a controller heartbeat preserves one result, archives once, and clears the lease', async () => {
 const owner=token(),player=token();
 const created=await createGame(db,owner,'Admin end CAS');
 await commandGame(db,created.code,player,request('join'));
 await commandGame(db,created.code,owner,request('start'));
 const active=await commandGame(db,created.code,owner,request('start-continuous',{expectedDrawCount:0}));
 const pending=(await readGame(db,created.code)).game.pending.number;
 const admin={id:'admin:end',name:'Admin',tabId:crypto.randomUUID(),isAdmin:true};
 const closeRequest=request('close-event');
 await Promise.all([
   commandGame(db,created.code,owner,closeRequest,admin),
   commandGame(db,created.code,owner,closeRequest,admin),
   pollGame(db,created.code,owner,null,'host',true,operator.id,operator.tabId,active.continuous.id),
 ]);
 const {game,row}=await readGame(db,created.code);
 assert.equal(game.closed,true);assert.equal(game.controller,null);assert.equal(game.continuous,null);assert.equal(game.pending,null);
 assert.deepEqual(game.draws,[pending]);assert.deepEqual(game.history[0].draws,[pending]);assert.equal(game.history.length,1);
 assert.equal(row.controller_heartbeat_at,null);
 const replay=await commandGame(db,created.code,owner,closeRequest,admin);
 assert.equal(replay.version,game.version);
 const late=await pollGame(db,created.code,owner,null,'host',true,operator.id,operator.tabId,active.continuous.id);
 assert.deepEqual(late.draws,[pending]);assert.equal(late.closed,true);
});

test('concurrent Postgres polls commit a bingo pause once and never enqueue the next draw',async()=>{
 const owner=token(),player=token();
 const created=await createGame(db,owner,'Bingo auto-pause CAS');
 await commandGame(db,created.code,player,request('join'));
 await commandGame(db,created.code,owner,request('start'));
 const {game:g}=await readGame(db,created.code);
 const line=g.cards[0].cells.slice(0,5);g.draws=line.slice(0,4);
 g.continuous={id:'pause-cas',nextDrawAt:null,controllerId:operator.id,tabId:operator.tabId};
 g.pending={id:'winning-draw',number:line[4],mode:'auto',startedAt:Date.now()-3000,revealAt:Date.now()-1000};
 await db.query('UPDATE bingo_games SET data=$1::jsonb,controller_heartbeat_at=$3 WHERE code=$2',[JSON.stringify(g),created.code,Date.now()]);
 const replies=await Promise.all(Array.from({length:16},()=>pollGame(db,created.code,owner,null,null)));
 assert.ok(replies.every(v=>v.draws.length===5&&v.continuous===null&&v.spin===null&&v.bingoPause?.drawCount===5));
 const saved=await readGame(db,created.code);
 assert.equal(saved.game.version,g.version+1);assert.equal(saved.game.draws.length,5);
 assert.deepEqual(saved.game.bingoPause.cardIds,[g.cards[0].id]);
 const unchanged=await pollGame(db,created.code,owner,String(saved.game.version),'host');
 assert.equal(unchanged,null);assert.equal(lastResult[0].needs_advance,false);
 const resumed=await commandGame(db,created.code,owner,request('start-continuous',{expectedDrawCount:5}));
 assert.equal(resumed.bingoPause,null);assert.ok(resumed.continuous);assert.ok(resumed.spin);
});

test('Postgres capacity, concurrent joins and retried creation preserve 70 unique cards', { timeout: 120_000 }, async () => {
  const owner = token(), players = Array.from({ length: 71 }, token);
  const creations = await Promise.all([createGame(db, owner, 'Concurrent'), createGame(db, owner, 'Duplicate')]);
  assert.equal(creations[0].code, creations[1].code);
  const game = creations[0];
  const replies = await Promise.allSettled(players.map((player, i) => commandGame(db, game.code, player, request('join', { name: 'Guest ' + i }))));
  assert.equal(replies.filter(result => result.status === 'fulfilled').length, 70);
  assert.equal(replies.filter(result => result.status === 'rejected').length, 1);
  assert.equal(replies.find(result => result.status === 'rejected').reason.status, 409);
  const stored = (await readGame(db, game.code)).game;
  assert.equal(stored.cards.length, 70);
  assert.equal(new Set(stored.cards.map(card => card.id)).size, 70);
  assert.equal(new Set(stored.cards.map(card => JSON.stringify(card.cells))).size, 70);
  const acceptedPlayer = players[replies.findIndex(result => result.status === 'fulfilled')];
  const repeat = await commandGame(db, game.code, acceptedPlayer, request('join'));
  assert.equal(repeat.cards.length, 1);
  assert.equal((await readGame(db, game.code)).game.cards.length, 70);
});

test('Postgres competing draws advance once and the winning request survives a retry', async () => {
  const owner = token(), player = token();
  const game = await createGame(db, owner, 'Draw race');
  await commandGame(db, game.code, player, request('join'));
  await commandGame(db, game.code, owner, request('start'));
  const requests = [request('draw', { expectedDrawCount: 0 }), request('draw', { expectedDrawCount: 0 })];
  const replies = await Promise.allSettled(requests.map(cmd => commandGame(db, game.code, owner, cmd)));
  assert.equal(replies.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(replies.find(result => result.status === 'rejected').reason.status, 409);
  assert.equal((await readGame(db, game.code)).game.draws.length, 0);
  await db.query("UPDATE bingo_games SET data = jsonb_set(data, '{pending,revealAt}', to_jsonb($1::bigint)) WHERE code = $2", [Date.now() - 1, game.code]);
  const polls = await Promise.all(Array.from({length: 8}, () => pollGame(db, game.code, player, null, null)));
  assert.ok(polls.every(view => view.draws.length === 1));
  assert.equal((await readGame(db, game.code)).game.draws.length, 1);
  const winningRequest = requests[replies.findIndex(result => result.status === 'fulfilled')];
  const replayed = await commandGame(db, game.code, owner, winningRequest);
  assert.equal(replayed.draws.length, 1);
});

test('Postgres polls authenticate before unchanged responses and omit unchanged game JSON', async () => {
  const owner = token(), player = token(), invalid = token();
  const game = await createGame(db, owner, 'Poll permissions');
  const joined = await commandGame(db, game.code, player, request('join'));
  const state = (await readGame(db, game.code)).game;
  for (const [actor, role] of [[owner, 'host'], [player, 'player'], ['', 'visitor']]) {
    assert.equal(await pollGame(db, game.code, actor, String(state.version), role), null);
    assert.equal(lastResult[0].data, null, 'unchanged JSON must stay inside Postgres');
    assert.ok(Buffer.byteLength(JSON.stringify(lastResult)) < 512);
  }
  await assert.rejects(() => pollGame(db, game.code, invalid, String(state.version), 'host'), error => error.status === 401);
  assert.equal(lastResult[0].data, null, 'invalid tokens receive no DB payload');
  const visitor = await pollGame(db, game.code, '', String(state.version), 'host');
  assert.equal(visitor.role, 'visitor');
  assert.equal(visitor.cards.length, 0);
  assert.equal(visitor.draws.length, 0);
  const changedRole = await pollGame(db, game.code, player, String(state.version), 'visitor');
  assert.equal(changedRole.role, 'player');
  assert.equal(changedRole.cards[0].id, joined.cards[0].id);
  assert.equal('tokenHash' in changedRole.cards[0], false);
  assert.equal('ownerHash' in changedRole, false);
  await commandGame(db, game.code, owner, request('start'));
  const updated = await pollGame(db, game.code, player, String(state.version), 'player');
  assert.equal(updated.status, 'playing');
  assert.ok(updated.version > state.version);
});

test('Postgres keeps millisecond expiry, denies expired polls, removes records, and reuses an expired owner', async () => {
  const owner = token();
  const game = await createGame(db, owner, 'Expiry');
  assert.ok(game.expiresAt > 2 ** 31, 'expiry requires a Postgres bigint');
  const saved = await readGame(db, game.code);
  assert.equal(Number(saved.row.expires_at), game.expiresAt);
  await db.query('UPDATE bingo_games SET expires_at = $1 WHERE code = $2', [Date.now() - 1, game.code]);
  await assert.rejects(() => pollGame(db, game.code, owner, '0', 'host'), error => error.status === 410);
  assert.equal((await db.query('SELECT code FROM bingo_games WHERE code = $1', [game.code])).rows.length, 0);
  const second = await createGame(db, owner, 'Expiry 2');
  await db.query('UPDATE bingo_games SET expires_at = $1 WHERE code = $2', [0, second.code]);
  const fresh = await createGame(db, owner, 'Fresh');
  assert.notEqual(fresh.code, second.code);
  const expired = await createGame(db, token(), 'Cleanup');
  await db.query('UPDATE bingo_games SET expires_at = $1 WHERE code = $2', [0, expired.code]);
  await cleanup(db);
  assert.equal((await db.query('SELECT code FROM bingo_games WHERE code = $1', [expired.code])).rows.length, 0);
  assert.equal((await readGame(db, fresh.code)).game.code, fresh.code);
});

test('Postgres display credentials and host session gate are enforced even for unchanged polls', async () => {
 const owner=token(),player=token(),game=await createGame(db,owner,'Display gate');
 await commandGame(db,game.code,player,request('join'));
 const display=await hashToken(game.displayToken);
 const view=await pollGame(db,game.code,display,null,null,false);
 assert.equal(view.role,'display');assert.equal(view.cards.length,0);assert.equal(view.displayToken,undefined);
 assert.equal(await pollGame(db,game.code,display,String(view.version),'display',false),null);
 await assert.rejects(()=>pollGame(db,game.code,owner,String(view.version),'host',false),e=>e.status===401&&e.message==='幹事としてログインしてください。');
 assert.equal(lastResult[0].data,null,'a logged-out host must not receive JSON even on a changed snapshot');
 await assert.rejects(()=>commandGame(db,game.code,display,request('join')),e=>e.status===403);
 await assert.rejects(()=>commandGame(db,game.code,display,request('start')),e=>e.status===403);
 const allowed=await pollGame(db,game.code,owner,null,null,true);assert.equal(allowed.displayToken,game.displayToken);
});

test('Postgres migrates existing saved JSON without losing results or participants', async () => {
 const owner=token(),player=token(),game=await createGame(db,owner,'Legacy');
 await commandGame(db,game.code,player,request('join'));
 const before=(await readGame(db,game.code)).game;
 const legacy=structuredClone(before);
 for(const key of ['round','closed','drawMode','drawDurationMs','audioSource','pending','displayToken','displayHash','prizes','featuredPrizeId','celebration','paperCelebrations','history'])delete legacy[key];
 await db.query('UPDATE bingo_games SET data=$1::jsonb WHERE code=$2',[JSON.stringify(legacy),game.code]);
 const migrated=await pollGame(db,game.code,owner,String(legacy.version),'host');
 assert.equal(migrated.round,1);assert.ok(migrated.displayToken.length>=43);
 assert.deepEqual(migrated.cards.map(c=>c.cells),before.cards.map(c=>c.cells));
 assert.equal(migrated.expiresAt,before.expiresAt);
 const display=await pollGame(db,game.code,await hashToken(migrated.displayToken),null,null,false);
 assert.equal(display.role,'display');
 assert.equal((await readGame(db,game.code)).game.displayToken,migrated.displayToken);
});

test('Postgres omits legacy prize data and history before transferring snapshots', async () => {
 const owner=token(),player=token(),game=await createGame(db,owner,'Lean snapshots');
 await commandGame(db,game.code,player,request('join'));
 // Games saved by 1.7.14 or earlier may still hold prize data, including images.
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP1kAAAAASUVORK5CYII=';
 await db.query(`UPDATE bingo_games SET data = data || jsonb_build_object('prizes', jsonb_build_array(jsonb_build_object('id','prize-old','name','旧景品','image',$2::text)), 'featuredPrizeId', 'prize-old') WHERE code = $1`,[game.code,image]);
 const participant=await pollGame(db,game.code,player,null,null,false);
 assert.equal('featuredPrize' in participant,false);assert.equal('prizes' in participant,false);
 assert.equal(lastResult[0].data.prizes,undefined);assert.equal(lastResult[0].data.featuredPrizeId,undefined);
 assert.deepEqual(lastResult[0].data.history,[]);
 const display=await pollGame(db,game.code,await hashToken(game.displayToken),null,null,false);
 assert.equal(JSON.stringify(display).includes('旧景品'),false);assert.equal(lastResult[0].data.prizes,undefined);
 assert.equal((await readGame(db,game.code)).game.prizes.length,1,'stored legacy data is left untouched');
});

test('Postgres continuous polls advance once; a stop cancels an overdue next draw without starting it',async()=>{
 const owner=token(),player=token(),game=await createGame(db,owner,'Continuous race');
 await commandGame(db,game.code,player,request('join'));await commandGame(db,game.code,owner,request('start'));
 const started=await commandGame(db,game.code,owner,request('start-continuous',{expectedDrawCount:0}));
 await db.query("UPDATE bingo_games SET data=jsonb_set(data,'{pending,revealAt}',to_jsonb($1::bigint)) WHERE code=$2",[Date.now()-1,game.code]);
 const reveals=await Promise.all(Array.from({length:8},()=>pollGame(db,game.code,player,String(started.version),'player')));
 assert.ok(reveals.every(v=>v.draws.length===1&&v.spin===null));
 assert.equal(new Set(reveals.map(v=>v.continuous.nextDrawAt)).size,1);
 await db.query("UPDATE bingo_games SET data=jsonb_set(data,'{continuous,nextDrawAt}',to_jsonb($1::bigint)) WHERE code=$2",[Date.now()-1,game.code]);
 const stopped=await commandGame(db,game.code,owner,request('stop-continuous',{continuousId:started.continuous.id,expectedDrawCount:0}));
 assert.equal(stopped.continuous,null);assert.equal(stopped.spin,null);assert.equal(stopped.draws.length,1);
 assert.equal(await pollGame(db,game.code,player,String(stopped.version),'player'),null);
 assert.equal((await readGame(db,game.code)).game.draws.length,1);
});

test('Postgres concurrent next-draw polls and stop are serialized and cannot restart after acknowledgment',async()=>{
 const owner=token(),player=token(),game=await createGame(db,owner,'Continuous stop race');
 await commandGame(db,game.code,player,request('join'));await commandGame(db,game.code,owner,request('start'));
 const start=await commandGame(db,game.code,owner,request('start-continuous',{expectedDrawCount:0}));
 await db.query("UPDATE bingo_games SET data=jsonb_set(data,'{pending,revealAt}',to_jsonb($1::bigint)) WHERE code=$2",[Date.now()-1000,game.code]);
 const first=await pollGame(db,game.code,player,null,null);
 await db.query("UPDATE bingo_games SET data=jsonb_set(data,'{continuous,nextDrawAt}',to_jsonb($1::bigint)) WHERE code=$2",[Date.now()-1,game.code]);
 const next=await Promise.all(Array.from({length:8},()=>pollGame(db,game.code,owner,String(first.version),'host',true,operator.id,operator.tabId,start.continuous.id)));
 assert.equal(new Set(next.map(v=>v.spin.id)).size,1);assert.ok(next.every(v=>v.draws.length===1));
 const stop=request('stop-continuous',{continuousId:start.continuous.id,expectedDrawCount:0});
 const race=await Promise.all([commandGame(db,game.code,owner,stop),...Array.from({length:8},()=>pollGame(db,game.code,player,null,null))]);
 const acknowledged=race[0];assert.equal(acknowledged.continuous,null);assert.equal(acknowledged.draws.length,2);
 const repeated=await commandGame(db,game.code,owner,stop);assert.deepEqual(repeated.draws,acknowledged.draws);
 const final=(await readGame(db,game.code)).game;assert.equal(final.continuous,null);assert.equal(final.pending,null);assert.equal(final.draws.length,2);
});

test('Postgres upgrades 1.2.0 snapshots even when a client requests an unchanged version',async()=>{
 const owner=token(),player=token(),game=await createGame(db,owner,'1.2.0 continuity');
 await commandGame(db,game.code,player,request('join'));
 const saved=(await readGame(db,game.code)).game;
 await db.query("UPDATE bingo_games SET data=data-'continuous'-'continuousIntervalMs' WHERE code=$1",[game.code]);
 const updated=await pollGame(db,game.code,player,String(saved.version),'player');
 assert.equal(updated.continuous,null);assert.equal(updated.continuousIntervalMs,5000);assert.ok(updated.version>saved.version);
 assert.deepEqual(updated.cards[0].cells,saved.cards[0].cells);
 assert.equal(await pollGame(db,game.code,player,String(updated.version),'player'),null);
});

async function connectedFixture(durationMs=0) {
 const owner=token(),player=token(),game=await createGame(db,owner,'Controller connection');
 await commandGame(db,game.code,player,request('join'));
 await commandGame(db,game.code,owner,request('set-draw-mode',{mode:'auto',durationMs}));
 await commandGame(db,game.code,owner,request('set-bingo-auto-stop',{autoStopOnBingo:false}));
 await commandGame(db,game.code,owner,request('start'));
 const state=await commandGame(db,game.code,owner,request('start-continuous',{expectedDrawCount:0}));
 return {owner,player,game,state,run:state.continuous.id};
}
async function stored(code) { return (await db.query('SELECT data,revision,controller_heartbeat_at FROM bingo_games WHERE code=$1',[code])).rows[0]; }
const controllerPoll=(fixture,tabId=operator.tabId,run=fixture.run)=>pollGame(db,fixture.game.code,fixture.owner,String(fixture.state.version),'host',true,operator.id,tabId,run);

test('controller heartbeat updates only its small column once per five seconds, without rewriting game JSON or changing view version',async()=>{
 const f=await connectedFixture();
 await db.query("UPDATE bingo_games SET controller_heartbeat_at=$2, data=jsonb_set(data,'{continuous,nextDrawAt}',to_jsonb($3::bigint)) WHERE code=$1",[f.game.code,Date.now()-6000,Date.now()+60000]);
 const before=await stored(f.game.code);
 const results=await Promise.all(Array.from({length:20},()=>controllerPoll(f)));
 assert.ok(results.every(value=>value===null),'heartbeats keep the compact 204 path');
 const after=await stored(f.game.code);
 assert.equal(after.revision,before.revision+1,'concurrent polls coalesce one heartbeat update');
 assert.deepEqual(after.data,before.data,'no JSON write');
 assert.equal(after.data.version,before.data.version,'no participant snapshot fanout');
 assert.ok(Number(after.controller_heartbeat_at)>Number(before.controller_heartbeat_at));
 await controllerPoll(f);assert.equal((await stored(f.game.code)).revision,after.revision);
});

test('participants, displays, other tabs, ordinary host polls and stale runs neither renew the lease nor begin a due draw',async()=>{
 const f=await connectedFixture();
 await db.query("UPDATE bingo_games SET controller_heartbeat_at=$2,data=jsonb_set(data,'{continuous,nextDrawAt}',to_jsonb($3::bigint)) WHERE code=$1",[f.game.code,Date.now()-6000,Date.now()-1]);
 const before=await stored(f.game.code),version=String(before.data.version),display=await hashToken(f.game.displayToken);
 for(const operation of [
  ()=>pollGame(db,f.game.code,f.player,version,'player'),
  ()=>pollGame(db,f.game.code,display,version,'display',false),
  ()=>pollGame(db,f.game.code,f.owner,version,'host',true,operator.id,operator.tabId),
  ()=>controllerPoll(f,crypto.randomUUID()),
  ()=>controllerPoll(f,operator.tabId,crypto.randomUUID()),
  ()=>pollGame(db,f.game.code,f.player,version,'player',true,operator.id,operator.tabId,f.run),
 ]) { assert.equal(await operation(),null);assert.equal(lastResult[0].needs_advance,false);assert.equal(lastResult[0].data,null); }
 const after=await stored(f.game.code);assert.deepEqual(after,before);
 // Even an unrelated command and readGame's default must not choose a number.
 await readGame(db,f.game.code);
 const modified=await commandGame(db,f.game.code,f.owner,request('set-audio-source',{audioSource:'display'}));
 assert.deepEqual(modified.draws,f.state.draws);assert.equal(modified.spin,null);
 const next=await controllerPoll(f);assert.equal(next.draws.length,f.state.draws.length+1);
});

test('an expired heartbeat cannot revive a run, even when its controller returns first with an unchanged snapshot',async()=>{
 const f=await connectedFixture();
 await db.query("UPDATE bingo_games SET controller_heartbeat_at=$2,data=jsonb_set(data,'{continuous,nextDrawAt}',to_jsonb($3::bigint)) WHERE code=$1",[f.game.code,Date.now()-CONTROLLER_LEASE_MS-1,Date.now()-1]);
 const before=await stored(f.game.code),selected=[...before.data.draws];
 const view=await controllerPoll(f);
 assert.equal(view.continuous,null);assert.equal(view.spin,null);assert.equal(view.status,'playing');
 assert.equal(view.controllerPause.reason,'controller-disconnected');assert.deepEqual(view.draws,selected);
 assert.ok(view.version>before.data.version);
 const after=await stored(f.game.code);assert.equal(after.controller_heartbeat_at,null);
 assert.equal(await pollGame(db,f.game.code,f.owner,String(view.version),'host',true,operator.id,operator.tabId,f.run),null);
 assert.deepEqual((await stored(f.game.code)).data.draws,selected);
});

test('expiry preserves a selected number until its planned reveal and concurrent spectators commit that result only once',async()=>{
 const f=await connectedFixture(2000),before=await stored(f.game.code),selected=before.data.pending.number;
 await db.query('UPDATE bingo_games SET controller_heartbeat_at=$2 WHERE code=$1',[f.game.code,Date.now()-CONTROLLER_LEASE_MS-1]);
 const paused=await pollGame(db,f.game.code,f.player,String(f.state.version),'player');
 assert.equal(paused.continuous,null);assert.equal(paused.draws.length,0);assert.equal(paused.spin.id,f.state.spin.id);
 assert.equal(paused.spin.revealAt,before.data.pending.revealAt);
 const revealAt=Date.now()-1;
 await db.query("UPDATE bingo_games SET data=jsonb_set(data,'{pending,revealAt}',to_jsonb($2::bigint)) WHERE code=$1",[f.game.code,revealAt]);
 const views=await Promise.all(Array.from({length:16},()=>pollGame(db,f.game.code,f.player,String(paused.version),'player')));
 assert.ok(views.every(view=>view.draws.length===1&&view.draws[0]===selected&&view.spin===null&&view.continuous===null));
 const saved=await stored(f.game.code);assert.deepEqual(saved.data.draws,[selected]);assert.equal(saved.data.drawAt,revealAt);
});

test('old JSON without a lease safely stops and keeps participants, prior results and the selected number',async()=>{
 const f=await connectedFixture(2000),before=await stored(f.game.code),selected=before.data.pending.number;
 const legacy={...before.data,continuous:{id:f.run,nextDrawAt:null}};
 delete legacy.controllerPause;
 await db.query('UPDATE bingo_games SET data=$2::jsonb,controller_heartbeat_at=NULL WHERE code=$1',[f.game.code,JSON.stringify(legacy)]);
 const view=await pollGame(db,f.game.code,f.owner,String(f.state.version),'host',true,operator.id,operator.tabId,f.run);
 assert.equal(view.continuous,null);assert.equal(view.controllerPause.reason,'controller-disconnected');
 const saved=await stored(f.game.code);assert.deepEqual(saved.data.cards,before.data.cards);
 assert.deepEqual(saved.data.draws,before.data.draws);assert.equal(saved.data.pending.number,selected);assert.equal(saved.controller_heartbeat_at,null);
});

test('same-cookie tabs require a current claim generation; concurrent handovers have one winner and stale heartbeats stay inert',async()=>{
 const f=await connectedFixture();
 const stopped=await commandGame(db,f.game.code,f.owner,request('stop-continuous',{continuousId:f.run}));
 const tabs=[{...operator,tabId:crypto.randomUUID()},{...operator,tabId:crypto.randomUUID()}];
 const claims=await Promise.allSettled(tabs.map(tab=>commandGame(db,f.game.code,f.owner,request('take-control',{expectedControllerId:operator.id,expectedControllerClaimId:stopped.controller.claimId}),tab)));
 assert.equal(claims.filter(result=>result.status==='fulfilled').length,1);
 assert.equal(claims.find(result=>result.status==='rejected').reason.status,409);
 const winningIndex=claims.findIndex(result=>result.status==='fulfilled'),winner=tabs[winningIndex],claim=claims[winningIndex].value;
 assert.equal(claim.controller.isCurrent,true);assert.notEqual(claim.controller.claimId,stopped.controller.claimId);
 await db.query("UPDATE bingo_games SET data=jsonb_set(data,'{drawAt}',to_jsonb($2::bigint)) WHERE code=$1",[f.game.code,Date.now()-1000]);
 const resumed=await commandGame(db,f.game.code,f.owner,request('start-continuous',{expectedDrawCount:stopped.draws.length}),winner);
 await db.query("UPDATE bingo_games SET controller_heartbeat_at=$2,data=jsonb_set(data,'{continuous,nextDrawAt}',to_jsonb($3::bigint)) WHERE code=$1",[f.game.code,Date.now()-6000,Date.now()+60000]);
 const before=await stored(f.game.code);
 await pollGame(db,f.game.code,f.owner,String(resumed.version),'host',true,operator.id,operator.tabId,f.run);
 await pollGame(db,f.game.code,f.owner,String(resumed.version),'host',true,operator.id,operator.tabId,resumed.continuous.id);
 assert.deepEqual(await stored(f.game.code),before,'old tab and old run cannot renew after handover');
});

test('a racing heartbeat cannot undo an acknowledged stop or restart after a delayed old run request',async()=>{
 const f=await connectedFixture();
 await db.query('UPDATE bingo_games SET controller_heartbeat_at=$2 WHERE code=$1',[f.game.code,Date.now()-6000]);
 const stop=request('stop-continuous',{continuousId:f.run});
 const race=await Promise.all([commandGame(db,f.game.code,f.owner,stop),...Array.from({length:16},()=>controllerPoll(f))]);
 assert.equal(race[0].continuous,null);
 const saved=await stored(f.game.code);assert.equal(saved.data.continuous,null);assert.equal(saved.controller_heartbeat_at,null);
 await controllerPoll(f);const later=await stored(f.game.code);
 assert.equal(later.data.continuous,null);assert.equal(later.controller_heartbeat_at,null);assert.deepEqual(later.data.draws,race[0].draws);
});
