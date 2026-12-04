import test from 'node:test';
import assert from 'node:assert/strict';
import { initialGame, applyCommand, advanceGame, viewGame } from '../lib/bingo-engine.ts';

const owner = 'h'.repeat(64), player = 'p'.repeat(64);
const former = { id: 'disabled-device', name: '停止済み端末', tabId: crypto.randomUUID() };
const admin = { id: 'admin:current', name: '管理者の端末', tabId: crypto.randomUUID(), isAdmin: true };
const other = { id: 'another-device', name: '登録端末', tabId: crypto.randomUUID() };
const request = (type, extra = {}) => ({ type, requestId: crypto.randomUUID(), expectedRound: 1, ...extra });
function fixture(mode) {
  const now = Date.now(), game = initialGame('END234', '管理者終了', owner, now);
  applyCommand(game, player, request('join'), now);
  applyCommand(game, owner, request('start'), now, former);
  if (mode === 'manual') applyCommand(game, owner, request('set-draw-mode', { mode: 'manual' }), now, former);
  if (mode !== 'stopped') applyCommand(game, owner, request(mode.startsWith('continuous') ? 'start-continuous' : 'draw', { expectedDrawCount: 0 }), now, former);
  if (mode === 'continuous-wait') advanceGame(game, now + 2000, undefined, now);
  return { game, now: now + (mode === 'continuous-wait' ? 2100 : 100), selected: game.pending?.number, draws: [...game.draws] };
}

for (const type of ['end', 'close-event']) {
  for (const mode of ['stopped', 'manual', 'auto', 'continuous-spin', 'continuous-wait']) {
    test(`admin ${type} after another controller is disabled (${mode}) preserves results and clears control`, () => {
      const { game, now, selected, draws } = fixture(mode);
      const cmd = request(type, { expectedDrawCount: 0 });
      assert.equal(applyCommand(game, owner, cmd, now, admin), true);
      assert.equal(game.status, 'ended'); assert.equal(game.closed, type === 'close-event');
      assert.deepEqual(game.draws, selected ? [...draws, selected] : draws);
      for (const field of ['pending', 'continuous', 'controller', 'controllerPause', 'bingoPause', 'celebration']) assert.equal(game[field], null, field);
      const version = game.version;
      assert.equal(applyCommand(game, owner, cmd, now + 10, admin), false);
      assert.equal(game.version, version);
      assert.equal(advanceGame(game, now + 60000, { ...former, runId: cmd.requestId }, now + 60000), false);
      assert.deepEqual(viewGame(game, player).draws, game.draws);
      if (type === 'close-event') {
        assert.deepEqual(game.history[0].draws, game.draws);
        assert.throws(() => applyCommand(game, owner, request('next-round'), now + 100, admin), e => e.status === 409);
      } else {
        applyCommand(game, owner, request('next-round'), now + 100, admin);
        assert.equal(game.round, 2); assert.equal(game.cards.length, 1);
      }
    });
  }
  test(`${type} cannot be forced by a registered device or by an untrusted command field`, () => {
    const { game, now } = fixture('continuous-spin');
    for (const who of [other, former]) {
      const before = structuredClone(game);
      assert.throws(() => applyCommand(game, owner, request(type, { isAdmin: true, operator: admin }), now, who), e => e.status === 409);
      assert.deepEqual(game, before);
    }
    assert.throws(() => applyCommand(game, player, request(type), now, admin), e => e.status === 403);
    assert.throws(() => applyCommand(game, owner, request(type, { expectedRound: 2 }), now, admin), e => e.status === 409);
  });
}

test('administrator privilege does not bypass the draw controller for drawing', () => {
  const { game, now } = fixture('stopped');
  assert.throws(() => applyCommand(game, owner, request('draw', { expectedDrawCount: 0 }), now, admin), e => e.status === 409);
});

test('admin closes an old lobby or ended event retaining an unavailable controller', () => {
  for (const status of ['lobby', 'ended']) {
    const { game, now } = fixture('stopped'); game.status = status;
    applyCommand(game, owner, request('close-event'), now, admin);
    assert.equal(game.closed, true); assert.equal(game.controller, null);
    assert.equal(game.history.length, status === 'lobby' ? 0 : 1);
  }
});
