import test from 'node:test';
import assert from 'node:assert/strict';
import { initialGame, createCells, applyCommand as applyStoredCommand, judge, LINES, viewGame, pollView, DRAW_MS, GameError, advanceGame as advanceStoredGame, hashToken, normalizeGame, CONTROLLER_LEASE_MS } from '../lib/bingo-engine.ts';
import { acceptSnapshot } from '../lib/game-sync.ts';
const owner = 'h'.repeat(64), actor = 'p'.repeat(64);
const id = () => crypto.randomUUID();
const operator = { id: 'unit-controller', name: 'Unit controller', tabId: crypto.randomUUID() };
// Existing gameplay cases model an authenticated, connected controller. Dedicated
// lease cases below call the engine directly to exercise absent/stale/wrong proof.
function applyCommand(g, who, cmd, now=Date.now()) { return applyStoredCommand(g, who, cmd, now, who === owner ? operator : undefined); }
function advanceGame(g, now=Date.now()) { return advanceStoredGame(g, now, g.continuous ? { ...operator, runId: g.continuous.id } : undefined, g.continuous ? now : null); }

test('unchanged polls preserve UI identity and authorization while updates and roles stay fresh',()=>{
 const g=initialGame('ABC234','Sync',owner,Date.now());
 command(g,actor,'join');const host=viewGame(g,owner),player=viewGame(g,actor),visitor=viewGame(g,'');
 for(const [who,view] of [[owner,host],[actor,player],['',visitor]]){
  assert.equal(pollView(g,who,String(g.version),view.role),null);
  assert.equal(acceptSnapshot(view,{...view,serverNow:view.serverNow+5000}),view);
 }
 assert.throws(()=>pollView(g,'invalid',String(g.version),'host'),e=>e.status===401);
 assert.equal(pollView(g,'',String(g.version),'host').cards.length,0);
 assert.equal(pollView(g,actor,String(g.version),'visitor').role,'player');
 assert.equal(acceptSnapshot(visitor,player),player);
 assert.equal(acceptSnapshot(player,{...visitor,version:player.version}),player,'an equal-version public response must not hide a joined card');
 assert.equal(acceptSnapshot(player,{...visitor,version:player.version+1}),player,'a later public read is still not an authenticated card snapshot');
 assert.equal(acceptSnapshot(player,{...player,version:player.version+1,round:player.round+1}).round,player.round+1,'authenticated next-round snapshots remain monotonic');
 command(g,owner,'start');const update=pollView(g,actor,String(player.version),'player');
 assert.equal(update.status,'playing');assert.equal(acceptSnapshot(player,update),update);
 assert.equal(acceptSnapshot(update,visitor),update,'a late visitor response must not downgrade the card');
});
function command(g, who, type, extra={}, now=Date.now()) { return applyCommand(g,who,{type,requestId:id(),expectedRound:g.round,...extra},now); }
test('cards respect column ranges, unique numbers and FREE; every winning line and reach', () => {
 for(let n=0;n<1000;n++) { const c=createCells(); assert.equal(c.length,25);assert.equal(c[12],0);assert.equal(new Set(c).size,25);c.forEach((v,i)=>{if(i!==12)assert.ok(v>15*(i%5)&&v<=15*(i%5+1));}); }
 const c=createCells();
 for(const line of LINES) { const numbers=line.map(i=>c[i]).filter(Boolean);assert.equal(judge(c,numbers).winRound,numbers.length);assert.equal(judge(c,numbers.slice(0,-1)).reach,true);assert.equal(judge(c,numbers.slice(0,-1)).winRound,null); }
});
test('75 automatic draws: hidden until reveal, unique, retries idempotent, cooldown and stale commands rejected', () => {
 const now=Date.now(),g=initialGame('ABC234','Test',owner,now);
 command(g,actor,'join');command(g,owner,'start');
 for(let i=0;i<75;i++) {
  const cmd={type:'draw',requestId:id(),expectedRound:g.round,expectedDrawCount:i};
  const at=now+3000*(i+1);applyCommand(g,owner,cmd,at);
  const selected=g.pending.number;
  assert.equal(g.draws.length,i);assert.equal('number' in viewGame(g,owner,at).spin,false);
  assert.equal(applyCommand(g,owner,cmd,at),false);
  assert.equal(advanceGame(g,at+DRAW_MS-1),false);
  assert.equal(advanceGame(g,at+DRAW_MS),true);
  assert.equal(g.draws.at(-1),selected);assert.equal(advanceGame(g,at+DRAW_MS+1),false);
  const saved=[...g.draws];assert.equal(applyCommand(g,owner,cmd,at+DRAW_MS),false);assert.deepEqual(g.draws,saved);
  if(i<74) assert.throws(()=>command(g,owner,'draw',{expectedDrawCount:i+1},at+DRAW_MS+100),GameError);
 }
 assert.equal(new Set(g.draws).size,75);assert.equal(g.status,'ended');
 assert.throws(()=>command(g,owner,'draw',{expectedDrawCount:75},now+300000));
});
test('paper distribution, same-draw ties, first win, private views, authorization, late joins',()=>{
 const g=initialGame('ABC234','Test',owner,Date.now());command(g,actor,'join',{name:'参加者'});command(g,owner,'paper',{count:2});
 command(g,owner,'paper-status',{cardId:g.cards[1].id,status:'active'});command(g,owner,'start');assert.equal(g.cards[2].status,'void');
 g.cards[1].cells=[...g.cards[0].cells];g.draws=g.cards[0].cells.slice(0,5);
 const host=viewGame(g,owner);assert.equal(host.winners,2);assert.equal(host.cards[0].winRound,host.cards[1].winRound);
 command(g,owner,'confirm',{cardId:g.cards[1].id});assert.equal(g.cards[1].confirmed,true);
 assert.equal(viewGame(g,actor).cards.length,1);assert.equal(viewGame(g,'').cards.length,0);assert.equal('ownerHash' in host,false);assert.equal('tokenHash' in host.cards[0],false);
 assert.throws(()=>command(g,actor,'draw',{expectedDrawCount:5}),e=>e.status===403);
 assert.throws(()=>command(g,'new','join'),e=>e.status===409);
 const round=judge(g.cards[0].cells,g.draws).winRound;g.draws=Array.from({length:75},(_,i)=>i+1);assert.equal(judge(g.cards[0].cells,[...g.cards[0].cells.slice(0,5),...g.draws.filter(n=>!g.cards[0].cells.slice(0,5).includes(n))]).winRound,round);
});

test('manual stop and holding an automatic spin preserve the number selected at start', async () => {
 const at=Date.now(),g=initialGame('ABC234','Manual',owner,at);
 command(g,actor,'join');command(g,owner,'start');
 command(g,owner,'set-draw-mode',{mode:'manual'});
 command(g,owner,'draw',{expectedDrawCount:0},at+3000);
 const selected=g.pending.number,firstSpin=g.pending.id;
 assert.equal(advanceGame(g,at+1_000_000),false);
 for(const who of [owner,actor,'']) {
  const v=viewGame(g,who,at+1_000_000);
  assert.deepEqual(v.draws,[]);assert.equal(v.cards.some(c=>c.winRound!==null),false);
  assert.equal(JSON.stringify(v).includes('"pending"'),false);
  assert.equal(Boolean(v.spin && 'number' in v.spin),false);
 }
 assert.throws(()=>command(g,owner,'draw',{expectedDrawCount:0},at+4000),e=>e.status===409);
 command(g,owner,'stop',{expectedDrawCount:0},at+5000);
 assert.deepEqual(g.draws,[selected]);assert.equal(g.pending,null);
 assert.equal(command(g,owner,'stop',{expectedDrawCount:0},at+5001),false);
 command(g,owner,'set-draw-mode',{mode:'auto'});
 command(g,owner,'draw',{expectedDrawCount:1},at+6000);
 const second=g.pending.number;assert.notEqual(g.pending.id,firstSpin);
 command(g,owner,'hold',{expectedDrawCount:1},at+6500);
 assert.equal(g.pending.mode,'manual');assert.equal(g.pending.revealAt,null);
 assert.equal(advanceGame(g,at+20_000),false);
 command(g,owner,'stop',{expectedDrawCount:1},at+21_000);
 assert.deepEqual(g.draws,[selected,second]);
});

test('an automatic draw resolved after reconnect keeps its scheduled time and handles a late stop safely', () => {
 const at=Date.now(),g=initialGame('ABC234','Reconnect',owner,at);
 command(g,actor,'join');command(g,owner,'start');command(g,owner,'draw',{expectedDrawCount:0},at+3000);
 const selected=g.pending.number,scheduled=g.pending.revealAt;
 assert.equal(advanceGame(g,at+60_000),true);
 assert.equal(g.drawAt,scheduled);assert.deepEqual(g.draws,[selected]);
 assert.equal(command(g,owner,'stop',{expectedDrawCount:0},at+60_001),false);
 assert.equal(g.draws.length,1);
});

test('display is read-only, never receives card secrets, and reach counts exclude bingo and inactive cards', async () => {
 const g=initialGame('ABC234','Display',owner,Date.now());g.displayHash=await hashToken(g.displayToken);
 command(g,actor,'join');command(g,owner,'paper',{count:2});
 g.cards[1].status='active';g.cards[1].cells=[...g.cards[0].cells];g.cards[2].cells=[...g.cards[0].cells];
 g.draws=g.cards[0].cells.slice(0,4);
 for(const who of [owner,g.displayHash,actor])assert.equal(viewGame(g,who).reachCount,2);
 const display=viewGame(g,g.displayHash);assert.equal(display.role,'display');assert.deepEqual(display.cards,[]);
 const text=JSON.stringify(display);for(const secret of [g.displayToken,g.displayHash,g.ownerHash,actor])assert.equal(text.includes(secret),false);
 assert.equal(pollView(g,g.displayHash,String(g.version),'display'),null);
 for(const type of ['join','draw','end','next-round','paper-celebrate','present-winners'])assert.throws(()=>command(g,g.displayHash,type,{expectedDrawCount:4}),e=>e.status===403);
 g.draws.push(g.cards[0].cells[4]);
 assert.equal(viewGame(g,owner).reachCount,0);assert.equal(viewGame(g,g.displayHash).winnerSummaries.length,2);
 assert.equal(viewGame(g,actor).winnerSummaries.length,0);
});

test('next round retains digital participants and display access, rotates cards, archives results, rejects stale controls', async () => {
 const at=Date.now(),g=initialGame('ABC234','Rounds',owner,at);g.displayHash=await hashToken(g.displayToken);
 command(g,actor,'join',{name:'本人'});command(g,owner,'paper',{count:1});
 command(g,owner,'paper-status',{cardId:g.cards[1].id,status:'active'});command(g,owner,'start');
 const previous=structuredClone(g.cards[0]),oldToken=g.displayToken;
 g.draws=g.cards[0].cells.slice(0,5);
 command(g,owner,'confirm',{cardId:previous.id});
 command(g,owner,'paper-celebrate',{name:'紙のお客様'});
 assert.equal(g.celebration.kind,'paper');assert.equal(g.cards.length,2);
 command(g,owner,'end');const reset={type:'next-round',requestId:id(),expectedRound:1};
 applyCommand(g,owner,reset,at+5000);
 assert.equal(g.round,2);assert.equal(g.status,'lobby');assert.deepEqual(g.draws,[]);
 assert.equal(g.cards.length,1);assert.equal(g.cards[0].tokenHash,actor);assert.equal(g.cards[0].name,'本人');
 assert.notDeepEqual(g.cards[0].cells,previous.cells);assert.notEqual(g.cards[0].id,previous.id);
 assert.equal(g.history[0].winners[0].confirmed,true);assert.equal(g.history[0].paperCelebrations,1);
 assert.equal(g.displayToken,oldToken);assert.equal(viewGame(g,g.displayHash).role,'display');
 assert.equal(applyCommand(g,owner,reset,at+5001),false);
 assert.throws(()=>command(g,owner,'start',{expectedRound:1}),e=>e.status===409);
 command(g,owner,'start');
 assert.throws(()=>command(g,owner,'draw',{expectedRound:1,expectedDrawCount:0}),e=>e.status===409);
 assert.throws(()=>command(g,owner,'confirm',{cardId:previous.id}),e=>e.status===400);
 command(g,owner,'end');command(g,owner,'close-event');
 assert.equal(g.closed,true);assert.throws(()=>command(g,owner,'next-round'),e=>e.status===409);
 assert.throws(()=>command(g,'new-user','join'),e=>e.status===409);
 assert.equal(viewGame(g,actor).cards.length,1);
});

test('prize display is removed: prize commands are rejected, views carry no prize data, and audio source is host controlled', async () => {
 const g=initialGame('ABC234','No prizes',owner,Date.now());g.displayHash=await hashToken(g.displayToken);
 command(g,actor,'join');
 for(const type of ['prize-save','prize-delete','prize-feature','prize-award'])assert.throws(()=>command(g,owner,type,{name:'景品',prizeId:'prize-x'}),GameError);
 assert.equal('prizes' in g,false);assert.equal('featuredPrizeId' in g,false);
 for(const viewer of [owner,actor,g.displayHash]){const v=viewGame(g,viewer);assert.equal('prizes' in v,false);assert.equal('featuredPrize' in v,false);}
 // A game saved by 1.7.14 or earlier may still hold prize data; it is kept in storage but never shown.
 const legacy=initialGame('ABC235','Legacy prizes',owner,Date.now());legacy.prizes=[{id:'prize-old',name:'旧景品',image:'data:image/png;base64,AAAA'}];legacy.featuredPrizeId='prize-old';
 const legacyView=viewGame(legacy,owner);assert.equal(JSON.stringify(legacyView).includes('旧景品'),false);assert.equal(legacy.prizes.length,1);
 command(g,owner,'set-audio-source',{audioSource:'display'});assert.equal(viewGame(g,g.displayHash).audioSource,'display');
 assert.throws(()=>command(g,actor,'set-audio-source',{audioSource:'host'}),e=>e.status===403);
});

test('presenting the latest winners still works after a later number without a new bingo', () => {
 const g=initialGame('ABC234','Winner presentation',owner,Date.now());
 command(g,actor,'join',{name:'当選者'});command(g,owner,'start');
 g.draws=g.cards[0].cells.slice(0,5);
 const winningDraw=g.draws.length;
 g.draws.push(Array.from({length:75},(_,i)=>i+1).find(n=>!g.draws.includes(n)));
 command(g,owner,'present-winners');
 assert.equal(g.celebration.kind,'managed');assert.deepEqual(g.celebration.cardIds,[g.cards[0].id]);
 assert.equal(viewGame(g,owner).winnerSummaries[0].winRound,winningDraw);
});

function continuousFixture() {
 const at=Date.now(),g=initialGame('ABC234','Continuous',owner,at);
 command(g,actor,'join',{},at);command(g,owner,'start',{},at);
 return {g,at};
}

test('changing interval during a running game waits the full new interval without restarting or revealing',()=>{
 const {g,at}=continuousFixture();
 command(g,owner,'start-continuous',{expectedDrawCount:0},at);
 const runId=g.continuous.id, pendingId=g.pending.id, number=g.pending.number;
 command(g,owner,'set-continuous-interval',{intervalMs:8000},at+1000);
 assert.equal(g.pending.id,pendingId);assert.equal(g.pending.number,number);assert.equal(g.draws.length,0);
 advanceGame(g,at+2000);assert.equal(g.continuous.nextDrawAt,at+10000);
 command(g,owner,'set-continuous-interval',{intervalMs:3000},at+9500);
 assert.equal(g.continuous.id,runId);assert.equal(g.continuous.nextDrawAt,at+12500);
 assert.equal(advanceGame(g,at+12499),false);assert.equal(g.draws.length,1);
 assert.equal(advanceGame(g,at+12500),true);assert.equal(g.draws.length,1);assert.ok(g.pending);
 command(g,owner,'stop-continuous',{continuousId:runId},at+13000);
 assert.equal(g.continuous,null);assert.equal(g.draws.length,2);
 command(g,owner,'set-continuous-interval',{intervalMs:5000},at+14000);
 assert.equal(g.continuous,null);assert.equal(g.pending,null);
});

test('continuous mode with auto-stop off draws 75 unique numbers with full five-second intervals, then ends',()=>{
 const {g,at}=continuousFixture();
 command(g,owner,'set-bingo-auto-stop',{autoStopOnBingo:false},at);
 command(g,owner,'set-draw-mode',{mode:'manual'},at);
 command(g,owner,'start-continuous',{expectedDrawCount:0},at);
 for(let i=0;i<75;i++) {
  const start=at+i*7000,selected=g.pending.number;
  assert.equal(g.pending.mode,'auto','continuous mode never waits for a manual roulette stop');
  assert.equal(g.draws.length,i);assert.equal('number' in viewGame(g,actor).spin,false);
  assert.equal(advanceGame(g,start+1999),false);
  assert.equal(advanceGame(g,start+2000),true);
  assert.equal(g.draws.at(-1),selected);
  if(i<74){
   assert.equal(g.continuous.nextDrawAt,start+7000);
   assert.equal(advanceGame(g,start+6999),false);
   assert.equal(advanceGame(g,start+7000),true);
   assert.equal(g.draws.length,i+1,'starting the next draw does not reveal it');
  }
 }
 assert.equal(g.status,'ended');assert.equal(g.continuous,null);assert.equal(g.pending,null);
 assert.equal(new Set(g.draws).size,75);assert.equal(advanceGame(g,at+1_000_000),false);
});

test('continuous stop cancels waiting, finishes a current draw, survives stale counts and rejects an old run after restart',()=>{
 const {g,at}=continuousFixture(),start={type:'start-continuous',requestId:id(),expectedRound:1,expectedDrawCount:0};
 applyCommand(g,owner,start,at);const firstRun=g.continuous.id;
 advanceGame(g,at+2000);
 const stop={type:'stop-continuous',continuousId:firstRun,requestId:id(),expectedRound:1,expectedDrawCount:0};
 applyCommand(g,owner,stop,at+3000);
 assert.equal(g.continuous,null);assert.equal(g.draws.length,1);
 assert.equal(advanceGame(g,at+10000),false);
 assert.equal(applyCommand(g,owner,start,at+11000),false,'replayed start must not restart');
 command(g,owner,'start-continuous',{expectedDrawCount:1},at+12000);
 const secondRun=g.continuous.id,selected=g.pending.number;
 assert.notEqual(secondRun,firstRun);
 assert.equal(applyCommand(g,owner,stop,at+12001),false,'replayed stop must not stop a newer run');
 assert.throws(()=>command(g,owner,'stop-continuous',{continuousId:firstRun},at+12002),e=>e.status===409);
 assert.throws(()=>command(g,owner,'stop-continuous',{continuousId:secondRun,expectedRound:0},at+12003),e=>e.status===409);
 command(g,owner,'stop-continuous',{continuousId:secondRun,expectedDrawCount:0},at+12100);
 assert.equal(g.pending,null);assert.equal(g.continuous,null);assert.equal(g.draws.at(-1),selected);assert.equal(g.draws.length,2);
 assert.equal(advanceGame(g,at+50000),false);
});

test('reconnection never fast-forwards a continuous run and zero-duration draws still wait between numbers',()=>{
 const {g,at}=continuousFixture();command(g,owner,'start-continuous',{expectedDrawCount:0},at);
 const proof={...operator,runId:g.continuous.id};
 advanceStoredGame(g,at+60000,proof,at);assert.equal(g.draws.length,1);assert.equal(g.drawAt,at+2000);
 assert.equal(g.continuous,null);assert.equal(g.controllerPause.reason,'controller-disconnected');
 assert.equal(advanceStoredGame(g,at+90000,proof,at+90000),false,'reconnection cannot restart a stopped run');
 command(g,owner,'set-draw-mode',{mode:'auto',durationMs:0},at+91000);
 command(g,owner,'set-continuous-interval',{intervalMs:3000},at+91000);
 command(g,owner,'start-continuous',{expectedDrawCount:1},at+92000);
 assert.equal(g.draws.length,2);assert.equal(g.pending,null);assert.equal(g.continuous.nextDrawAt,at+95000);
 advanceStoredGame(g,at+200000,{...operator,runId:g.continuous.id},at+92000);assert.equal(g.draws.length,2);assert.equal(g.continuous,null);
});

test('only the exact controller tab and run may choose a successor; public views never leak the tab proof',()=>{
 const {g,at}=continuousFixture();command(g,owner,'start-continuous',{expectedDrawCount:0},at);
 const proof={...operator,runId:g.continuous.id};
 advanceStoredGame(g,at+2000,undefined,at);const saved=[...g.draws];
 for(const wrong of [undefined,{...proof,id:'other-device'},{...proof,tabId:crypto.randomUUID()},{...proof,runId:crypto.randomUUID()}]) {
  assert.equal(advanceStoredGame(g,at+8000,wrong,at),false);assert.equal(g.pending,null);assert.deepEqual(g.draws,saved);
 }
 for(const who of [owner,actor,''])assert.ok(!JSON.stringify(viewGame(g,who,at,operator.id,operator.tabId)).includes(operator.tabId));
 assert.equal(viewGame(g,owner,at,operator.id,operator.tabId).controller.isCurrent,true);
 assert.equal(viewGame(g,owner,at,operator.id,crypto.randomUUID()).controller.isCurrent,false);
 assert.equal(advanceStoredGame(g,at+8000,proof,at),true);assert.ok(g.pending);assert.deepEqual(g.draws,saved);
});

test('lease expiry cancels only future draws, preserves a selected number and its scheduled reveal, and cannot be renewed by a late proof',()=>{
 const {g,at}=continuousFixture();command(g,owner,'start-continuous',{expectedDrawCount:0},at);
 const selected=g.pending.number,proof={...operator,runId:g.continuous.id};
 // An old deployment/run with no valid lease stops immediately, without an early reveal.
 assert.equal(advanceStoredGame(g,at+100,proof,null),true);assert.equal(g.continuous,null);
 assert.equal(g.pending.number,selected);assert.equal(g.pending.revealAt,at+DRAW_MS);
 assert.equal(advanceStoredGame(g,at+DRAW_MS-1,proof,at),false);
 assert.equal(advanceStoredGame(g,at+DRAW_MS,proof,at),true);assert.deepEqual(g.draws,[selected]);
 assert.equal(advanceStoredGame(g,at+100000,proof,at+100000),false);
 command(g,owner,'start-continuous',{expectedDrawCount:1},at+110000);
 assert.equal(g.controllerPause,null);
 const second=g.pending.number,secondProof={...operator,runId:g.continuous.id};
 advanceStoredGame(g,at+110000+CONTROLLER_LEASE_MS,secondProof,at+110000);
 assert.equal(g.continuous,null);assert.equal(g.pending,null);assert.deepEqual(g.draws,[selected,second]);
});

test('old clients cannot start continuous drawing or take control without a document identity',()=>{
 const at=Date.now(),g=initialGame('ABC234','Legacy client',owner,at);
 applyStoredCommand(g,actor,{type:'join',requestId:id()},at);
 applyStoredCommand(g,owner,{type:'start',requestId:id(),expectedRound:1},at);
 for(const cmd of [{type:'start-continuous',expectedDrawCount:0},{type:'take-control',expectedControllerId:null}]) {
  assert.throws(()=>applyStoredCommand(g,owner,{...cmd,requestId:id(),expectedRound:1},at,{id:'legacy',name:'Legacy'}),e=>e.status===409);
 }
 assert.equal(g.continuous,null);assert.equal(g.pending,null);
});

test('continuous commands are host-only, intervals bounded, and settings/end require a stop',()=>{
 const {g,at}=continuousFixture();g.displayHash='display';
 for(const who of [actor,g.displayHash,''])for(const type of ['start-continuous','stop-continuous','set-continuous-interval'])assert.throws(()=>command(g,who,type,{expectedDrawCount:0,intervalMs:5000},at),e=>e.status===403);
 for(const intervalMs of [0,1000,5001,null,undefined,'5000',NaN])assert.throws(()=>command(g,owner,'set-continuous-interval',{intervalMs},at),e=>e.status===400);
 command(g,owner,'set-continuous-interval',{intervalMs:8000},at);
 command(g,owner,'start-continuous',{expectedDrawCount:0},at);advanceGame(g,at+2000);
 assert.equal(g.continuous.nextDrawAt,at+10000);
 for(const type of ['draw','set-draw-mode','end','close-event','present-winners','paper-celebrate'])assert.throws(()=>command(g,owner,type,{mode:'manual',intervalMs:5000,expectedDrawCount:1},at+3000),e=>e.status===409);
 assert.equal(viewGame(g,'').continuous,null);
 const run=g.continuous.id;command(g,owner,'stop-continuous',{continuousId:run},at+3001);command(g,owner,'end',{},at+3002);command(g,owner,'next-round',{},at+3003);
 assert.equal(g.continuous,null);assert.equal(g.continuousIntervalMs,8000);
});

test('existing games get continuous mode disabled while participants and results stay intact',()=>{
 const {g}=continuousFixture();delete g.continuous;delete g.continuousIntervalMs;
 g.draws=[3,20];const cards=structuredClone(g.cards);
 assert.equal(normalizeGame(g),true);assert.equal(normalizeGame(g),false);
 assert.equal(g.continuous,null);assert.equal(g.continuousIntervalMs,5000);
 assert.deepEqual(g.cards,cards);assert.deepEqual(g.draws,[3,20]);
});

test('continuous bingo pauses all ties at the committed draw and resumes past existing winners',()=>{
 const at=Date.now(),g=initialGame('ABC234','Bingo pause',owner,at);
 command(g,actor,'join',{},at);command(g,owner,'paper',{count:2},at);
 command(g,owner,'paper-status',{cardId:g.cards[1].id,status:'active'},at);
 const cells=[1,16,31,46,61,2,17,32,47,62,3,18,0,48,63,4,19,34,49,64,5,20,35,50,65];
 g.cards.forEach(c=>{c.cells=[...cells]});
 command(g,owner,'start',{},at);g.displayHash='display';g.draws=[1,16,31,46];
 command(g,owner,'start-continuous',{expectedDrawCount:4},at);g.pending.number=61;
 assert.equal(advanceGame(g,at+1999),false);
 assert.equal(advanceGame(g,at+2000),true);
 assert.equal(g.continuous,null);assert.equal(g.pending,null);
 assert.deepEqual(g.bingoPause,{drawCount:5,cardIds:g.cards.slice(0,2).map(c=>c.id)});
 assert.equal(advanceGame(g,at+200000),false);assert.equal(g.draws.length,5);
 assert.equal(viewGame(g,actor).bingoPause,null);assert.equal(viewGame(g,'').bingoPause,null);
 assert.deepEqual(viewGame(g,'display').bingoPause,g.bingoPause);
 command(g,owner,'confirm',{cardId:g.cards[0].id},at+3000);
 command(g,owner,'start-continuous',{expectedDrawCount:5},at+4000);
 assert.equal(g.bingoPause,null);advanceGame(g,at+6000);
 assert.ok(g.continuous,'already won cards must not pause a resumed run');
 command(g,owner,'stop-continuous',{continuousId:g.continuous.id},at+6001);
 command(g,owner,'end',{},at+7000);command(g,owner,'next-round',{},at+8000);
 assert.equal(g.bingoPause,null);assert.equal(g.autoStopOnBingo,true);
});

test('bingo auto-stop works with instant draws and can be disabled explicitly',()=>{
 for(const enabled of [true,false]){
  const {g,at}=continuousFixture();command(g,owner,'set-draw-mode',{mode:'auto',durationMs:0},at);
  command(g,owner,'set-bingo-auto-stop',{autoStopOnBingo:enabled},at);
  command(g,owner,'start-continuous',{expectedDrawCount:0},at);
  for(let n=1;n<75&&g.continuous;n++)advanceGame(g,at+n*5000);
  if(enabled){assert.ok(g.bingoPause);assert.equal(g.draws.length,judge(g.cards[0].cells,g.draws).winRound);assert.equal(g.status,'playing');}
  else {assert.equal(g.draws.length,75);assert.equal(g.bingoPause,null);assert.equal(g.status,'ended');}
  assert.equal(g.pending,null);assert.equal(g.continuous,null);
 }
});

test('auto-stop settings are host-only, validated, locked during a run, and added to old games without resetting results',()=>{
 const {g,at}=continuousFixture();g.displayHash='display';
 for(const who of [actor,'display',''])assert.throws(()=>command(g,who,'set-bingo-auto-stop',{autoStopOnBingo:false},at),e=>e.status===403);
 for(const value of [null,undefined,0,1,'false'])assert.throws(()=>command(g,owner,'set-bingo-auto-stop',{autoStopOnBingo:value},at),e=>e.status===400);
 command(g,owner,'start-continuous',{expectedDrawCount:0},at);
 assert.throws(()=>command(g,owner,'set-bingo-auto-stop',{autoStopOnBingo:false},at),e=>e.status===409);
 const original=structuredClone(g);delete g.autoStopOnBingo;delete g.bingoPause;
 assert.equal(normalizeGame(g),true);assert.deepEqual(g,original);assert.equal(normalizeGame(g),false);
});
test('1.7.16 card open mode: tap by default, host sets it only before start, players see it, judge unchanged',()=>{
 const at=Date.now(),g=initialGame('ABC234','Hand',owner,at);
 assert.equal(g.cardOpenMode,'tap');assert.equal(g.tapAutoOpenMs,8000);
 const old=structuredClone(g);delete old.cardOpenMode;delete old.tapAutoOpenMs;
 assert.equal(normalizeGame(old),true);assert.equal(old.cardOpenMode,'tap');assert.equal(old.tapAutoOpenMs,8000);
 command(g,actor,'join',{},at);
 command(g,owner,'set-card-open',{cardOpenMode:'auto',tapAutoOpenMs:12000},at);
 assert.equal(viewGame(g,actor,at).cardOpenMode,'auto');assert.equal(viewGame(g,actor,at).tapAutoOpenMs,12000);
 command(g,owner,'set-card-open',{cardOpenMode:'tap'},at);
 assert.equal(g.cardOpenMode,'tap');assert.equal(g.tapAutoOpenMs,12000,'omitted seconds are kept');
 for(const who of [actor,'display',''])assert.throws(()=>command(g,who,'set-card-open',{cardOpenMode:'auto'},at),e=>e.status===403);
 for(const value of [null,undefined,'manual',1])assert.throws(()=>command(g,owner,'set-card-open',{cardOpenMode:value},at),e=>e.status===400);
 for(const value of [0,3000,'8000',60000])assert.throws(()=>command(g,owner,'set-card-open',{cardOpenMode:'tap',tapAutoOpenMs:value},at),e=>e.status===400);
 command(g,owner,'start',{},at);
 assert.throws(()=>command(g,owner,'set-card-open',{cardOpenMode:'auto'},at),e=>e.status===409,'fixed during the game');
 const card=g.cards[0],numbers=[0,1,2,3,4].map(i=>card.cells[i]);g.draws=[...numbers];
 const view=viewGame(g,actor,at).cards[0];
 assert.equal(view.winRound,5,'server judge does not wait for a tap');
});
