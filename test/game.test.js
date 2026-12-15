// Rule tests for the race state machine, with a fake clock. Run: npm test
// Hits come in as the hit key code (KeyQ, KeyU), exactly as the Uno's "P1 HIT" /
// "P2 HIT" lines arrive through server/serial.js. Runs end with the referee's Finish.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Game } = require('../server/game');
const { Store } = require('../server/store');
const { normalize, DEFAULTS } = require('../server/config');

function setup(overrides = {}) {
  let t = 1000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mrs-'));
  const file = path.join(dir, 'results.json');
  const store = new Store(file);
  const cfg = normalize({ ...DEFAULTS, ...overrides });
  const game = new Game({ getConfig: () => cfg, store, now: () => t });
  const events = [];
  game.on('event', (e) => events.push(e));
  const clock = {
    get t() { return t; },
    tick(ms) { t += ms; game.advance(); },
  };
  return { game, store, clock, events, file, s: () => game.snapshot() };
}

/** Every race needs Ready first: the referee presses Ready, then Start solo race. */
function solo(g, id) {
  g.game.setReady(id, true);
  assert.equal(g.game.startSolo(id), true);
}

/** The referee taps Finish now. */
function finish(g, id) {
  return g.game.manualFinish(id, 0);
}

function startDuel(g, clock, names = ['Amal', 'Badr']) {
  g.game.setName(1, names[0]);
  g.game.setName(2, names[1]);
  g.game.setReady(1, true);
  g.game.setReady(2, true);
  assert.equal(g.s().phase, 'countdown');
  clock.tick(3000);
  assert.equal(g.s().phase, 'racing');
}

test('normal race: both ready, countdown, both referees tap Finish, P1 wins; leaderboard updates', () => {
  const g = setup();
  g.game.setName(1, 'Amal');
  g.game.setReady(1, true);
  assert.equal(g.s().phase, 'arming');
  g.game.setName(2, 'Badr');
  g.game.setReady(2, true);
  const s0 = g.s();
  assert.equal(s0.phase, 'countdown');
  assert.equal(s0.goAt - s0.countdownStartAt, 3000);
  g.clock.tick(2999);
  assert.equal(g.s().phase, 'countdown');
  g.clock.tick(1);
  assert.equal(g.s().phase, 'racing');
  g.clock.tick(20000);
  finish(g, 1);
  assert.equal(g.s().players[1].status, 'docked');
  assert.equal(g.s().players[1].timeMs, 20000);
  g.clock.tick(5000);
  finish(g, 2);
  const s = g.s();
  assert.equal(s.phase, 'result');
  assert.equal(s.result.winner, 1);
  assert.equal(s.result.outcome, 'score');
  const lb = g.store.leaderboard();
  // 40 s left × 10 + 3 shields × 100 = 700; 35 s left × 10 + 300 = 650
  assert.deepEqual(lb.map((e) => [e.name, e.timeMs, e.score]), [['Amal', 20000, 700], ['Badr', 25000, 650]]);
  const saved = JSON.parse(fs.readFileSync(g.file, 'utf8'));
  assert.equal(saved.races.length, 1);
});

test('both fuel timers start on the same GO tick', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.clock.tick(60000);
  const s = g.s();
  assert.equal(s.players[1].status, 'outOfFuel');
  assert.equal(s.players[2].status, 'outOfFuel');
  assert.equal(s.players[1].lastedMs, s.players[2].lastedMs);
});

test('no pads: the old pad and dock keys do nothing, and a false start is the referee\'s Reset', () => {
  const g = setup();
  g.game.bothReady();
  g.clock.tick(1500);
  for (const code of ['KeyW', 'KeyE', 'KeyR', 'KeyI', 'KeyO', 'KeyP']) assert.equal(g.game.key(code), 'not mapped');
  assert.equal(g.s().phase, 'countdown', 'nothing cancels the countdown by itself');
  assert.equal('notice' in g.s(), false);
  g.game.reset(); // the referee saw a player start early
  assert.equal(g.s().phase, 'idle');
  assert.equal(g.store.races().length, 0);
});

test('cooldown: three hits within 500 ms remove only one shield', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.game.key('KeyQ');
  g.clock.tick(200);
  g.game.key('KeyQ');
  g.clock.tick(250);
  g.game.key('KeyQ');
  const p = g.s().players[1];
  assert.equal(p.shields, 2);
  assert.equal(p.hits, 1);
  assert.equal(p.ignoredHits, 2);
});

test('shields down: three hits >1 s apart knock P1 out while P2 keeps racing', () => {
  const g = setup();
  startDuel(g, g.clock);
  for (let i = 0; i < 3; i++) { g.game.key('KeyQ'); g.clock.tick(1001); }
  const s = g.s();
  assert.equal(s.players[1].status, 'shieldsDown');
  assert.equal(s.players[1].shields, 0);
  assert.equal(s.players[2].status, 'racing');
  assert.equal(s.phase, 'racing');
});

test('out of fuel when nobody docks; winner is who lasted longer', () => {
  const g = setup();
  startDuel(g, g.clock);
  for (let i = 0; i < 3; i++) { g.game.key('KeyU'); g.clock.tick(1001); }
  g.clock.tick(60000);
  const s = g.s();
  assert.equal(s.players[1].status, 'outOfFuel');
  assert.equal(s.result.winner, 1);
  assert.equal(s.result.outcome, 'lasted');
});

test('both fail at the same time: more shields wins, else tie', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.game.key('KeyQ');
  g.clock.tick(60000);
  assert.equal(g.s().result.winner, 2);
  assert.equal(g.s().result.outcome, 'shields');

  const h = setup();
  startDuel(h, h.clock);
  h.clock.tick(60000);
  assert.equal(h.s().result.outcome, 'tie');
  assert.equal(h.s().result.winner, null);
  assert.equal(h.store.leaderboard().length, 0, 'failed runs never go on the leaderboard');
});

test('a finish during a cooldown still counts', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.game.key('KeyQ');
  g.clock.tick(100);
  finish(g, 1);
  assert.equal(g.s().players[1].status, 'docked');
  assert.equal(g.s().players[1].shields, 2);
});

test('a finish after shields down is refused', () => {
  const g = setup();
  startDuel(g, g.clock);
  for (let i = 0; i < 3; i++) { g.game.key('KeyQ'); g.clock.tick(1001); }
  assert.equal(finish(g, 1), false);
  assert.equal(g.s().players[1].status, 'shieldsDown');
});

test('undo hit gives a shield back, never above the maximum', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.game.key('KeyQ');
  g.game.undoHit(1);
  assert.equal(g.s().players[1].shields, 3);
  assert.equal(g.s().players[1].hits, 0);
  g.game.undoHit(1);
  assert.equal(g.s().players[1].shields, 3);
});

test('undo on the result screen updates the saved shields', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.game.key('KeyQ');
  g.clock.tick(1000);
  finish(g, 1);
  finish(g, 2);
  assert.equal(g.s().phase, 'result');
  assert.equal(g.store.leaderboard().find((e) => e.player === 1).shieldsLeft, 2);
  g.game.undoHit(1);
  assert.equal(g.store.leaderboard().find((e) => e.player === 1).shieldsLeft, 3);
  assert.equal(g.store.races().length, 1);
});

test('undo of a false "shields down" hit puts the player back in the race', () => {
  const g = setup({});
  solo(g, 1);
  g.clock.tick(3000);
  for (let i = 0; i < 3; i++) { g.game.key('KeyQ'); g.clock.tick(1001); }
  assert.equal(g.s().phase, 'result');
  assert.equal(g.store.races().length, 1);
  g.game.undoHit(1);
  assert.equal(g.s().phase, 'racing');
  assert.equal(g.s().players[1].status, 'racing');
  assert.equal(g.store.races().length, 0, 'reopened race is not double-counted');
  g.clock.tick(1000);
  finish(g, 1);
  assert.equal(g.s().phase, 'result');
  assert.equal(g.store.leaderboard()[0].shieldsLeft, 1);
});

test('manual finish records the moment the press started', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.clock.tick(30000);
  g.game.manualFinish(1, 1000);
  assert.equal(g.s().players[1].status, 'docked');
  assert.equal(g.s().players[1].timeMs, 29000);
  assert.equal(g.s().players[1].manualFinish, true);
});

test('manual finish just after fuel ran out still counts if the press began before', () => {
  const g = setup();
  solo(g, 2);
  g.clock.tick(3000);
  g.clock.tick(59500);
  g.clock.tick(600); // out of fuel at 60.0 s
  assert.equal(g.s().phase, 'result');
  g.game.manualFinish(2, 1000); // press began at 59.1 s
  assert.equal(g.s().players[2].status, 'docked');
  assert.equal(g.s().players[2].timeMs, 59100);
  assert.equal(g.store.leaderboard().length, 1);
});

test('undo finish: a mistaken Finish puts the player back in the race, hits count again', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.clock.tick(5000);
  finish(g, 1);
  assert.equal(g.s().players[1].status, 'docked');
  assert.equal(g.game.undoFinish(2), false, 'only a finished player can be undone');
  assert.equal(g.game.undoFinish(1), true);
  const p = g.s().players[1];
  assert.equal(p.status, 'racing');
  assert.equal(p.timeMs, null);
  assert.equal(p.doneAt, null);
  assert.ok(g.events.some((e) => e.kind === 'undoFinish' && e.player === 1));
  g.game.key('KeyQ');
  assert.equal(g.s().players[1].shields, 2, 'hits count again');
  g.clock.tick(5000);
  finish(g, 1);
  assert.equal(g.s().players[1].timeMs, 10000, 'the real finish time is the second tap');
});

test('undo finish on the result screen reopens the race and removes its saved record', () => {
  const g = setup();
  solo(g, 1);
  g.clock.tick(3000 + 8000);
  finish(g, 1); // tapped by mistake: the solo race ends at once
  assert.equal(g.s().phase, 'result');
  assert.equal(g.store.races().length, 1);
  assert.equal(g.store.leaderboard().length, 1);
  assert.equal(g.game.undoFinish(1), true);
  assert.equal(g.s().phase, 'racing');
  assert.equal(g.s().result, null);
  assert.equal(g.store.races().length, 0);
  assert.equal(g.store.leaderboard().length, 0);
  g.clock.tick(4000);
  finish(g, 1);
  assert.equal(g.s().phase, 'result');
  assert.equal(g.store.races().length, 1, 'saved once, not twice');
  assert.equal(g.store.leaderboard()[0].timeMs, 12000);
});

test('undo finish is refused once the fuel has run out', () => {
  const g = setup();
  solo(g, 1);
  g.clock.tick(3000 + 59000);
  finish(g, 1);
  g.clock.tick(1500); // fuel would have run out at 60 s
  assert.equal(g.game.undoFinish(1), false);
  assert.equal(g.s().players[1].status, 'docked');
});

test('reset mid-race saves nothing', () => {
  const g = setup();
  startDuel(g, g.clock);
  finish(g, 1);
  g.game.reset();
  assert.equal(g.s().phase, 'idle');
  assert.equal(g.store.races().length, 0);
  assert.equal(g.store.leaderboard().length, 0);
});

test('no race starts without Ready: solo is refused until the player is Ready', () => {
  const g = setup();
  assert.equal(g.game.startSolo(1), false);
  assert.equal(g.s().phase, 'idle');
  g.game.setReady(2, true);
  assert.equal(g.game.startSolo(1), false, 'the other player being ready is not enough');
  assert.equal(g.s().phase, 'arming');
  g.game.setReady(1, true); // both ready: the duel starts on its own
  assert.equal(g.s().phase, 'countdown');
  assert.equal(g.s().mode, 'duel');
});

test('finish is a quick tap: the finish time is the moment of the tap', () => {
  const g = setup();
  startDuel(g, g.clock);
  g.clock.tick(12345);
  g.game.manualFinish(1, 0);
  assert.equal(g.s().players[1].timeMs, 12345);
});

test('solo mode: one player races alone and P2 hits are ignored', () => {
  const g = setup();
  g.game.setName(1, 'Sara');
  solo(g, 1);
  assert.equal(g.s().mode, 'solo');
  assert.equal(g.s().players[2].active, false);
  assert.equal(g.s().phase, 'countdown');
  g.clock.tick(3000);
  g.game.key('KeyU');
  assert.equal(g.s().players[2].hits, 0);
  g.clock.tick(12345);
  finish(g, 1);
  const s = g.s();
  assert.equal(s.phase, 'result');
  assert.equal(s.result.outcome, 'soloDocked');
  assert.equal(g.store.leaderboard()[0].timeMs, 12345);
});

test('result screen returns to idle after 10 s and clears names, keeping one typed meanwhile', () => {
  const g = setup();
  startDuel(g, g.clock);
  finish(g, 1);
  finish(g, 2);
  g.clock.tick(2000);
  g.game.setName(2, 'Next');
  g.clock.tick(8000);
  const s = g.s();
  assert.equal(s.phase, 'idle');
  assert.equal(s.players[1].name, '');
  assert.equal(s.players[2].name, 'Next');
});

test('leaderboard: finished runs only, highest score first, top 10, survives restart', () => {
  const g = setup();
  // run i finishes after 10 + i seconds; run 0 also takes a hit
  for (let i = 0; i < 12; i++) {
    solo(g, 1);
    g.clock.tick(3000);
    if (i === 0) g.game.key('KeyQ');
    g.clock.tick(10000 + i * 1000);
    finish(g, 1);
    g.clock.tick(10000);
  }
  const lb = g.store.leaderboard();
  assert.equal(lb.length, 10);
  // run 1: 49 s left -> 490 + 300 = 790 beats run 0: 50 s left -> 500 + 200 = 700
  assert.equal(lb[0].score, 790);
  assert.deepEqual(lb.map((e) => e.score), [...lb.map((e) => e.score)].sort((a, b) => b - a));
  // run 0 and run 10 both score 700: the faster dock (run 0, 10 s) takes 10th place
  assert.equal(lb[9].score, 700);
  assert.equal(lb[9].timeMs, 10000);
  const again = new Store(g.file);
  assert.equal(again.leaderboard().length, 10);
});

test('score = seconds of fuel left × 10 + shields × 100, and 0 for a failed run', () => {
  const g = setup();
  solo(g, 1);
  g.clock.tick(3000);
  g.game.key('KeyQ');
  g.clock.tick(34200 - 0);
  finish(g, 1);
  const p = g.s().players[1];
  assert.equal(p.timeMs, 34200);
  assert.equal(p.score, 258 + 200); // 25.8 s left, 2 shields
  assert.equal(g.store.races()[0].players[0].score, 458);

  const h = setup({ pointsPerSecond: 5, pointsPerShield: 50 });
  solo(h, 2);
  h.clock.tick(3000);
  h.clock.tick(60000);
  assert.equal(h.s().players[2].score, 0);
  assert.equal(h.store.races()[0].players[0].score, 0);
});

test('duel: the higher score wins even if it docked later', () => {
  const g = setup();
  startDuel(g, g.clock);
  for (let i = 0; i < 2; i++) { g.game.key('KeyQ'); g.clock.tick(1001); } // P1 loses 2 shields
  finish(g, 1); // P1 finishes at ~2 s with 1 shield: 580 + 100 = 680
  g.clock.tick(3000);
  finish(g, 2); // P2 finishes at ~5 s with 3 shields: 550 + 300 = 850
  const s = g.s();
  assert.equal(s.result.winner, 2);
  assert.equal(s.result.outcome, 'score');
  assert.ok(s.players[2].score > s.players[1].score);
});

test('unmapped keys and Arabic-layout events are judged by code only', () => {
  const g = setup();
  startDuel(g, g.clock);
  assert.equal(g.game.key('KeyZ'), 'not mapped');
  // The display page sends event.code, so an Arabic "ض" press still arrives as KeyQ.
  g.game.key('KeyQ');
  assert.equal(g.s().players[1].hits, 1);
});

test('settings reject a key map that reuses a key or a laptop fallback key', () => {
  assert.throws(() => normalize({ keys: { p1: { hit: 'KeyU' } } }), /used twice/);
  assert.throws(() => normalize({ keys: { p1: { hit: 'KeyF' } } }), /reserved/);
  assert.equal(normalize({ fuelSeconds: 'abc' }).fuelSeconds, 60);
});

test('settings: old pad keys and the false start time are dropped; serial port and keyboard simulation', () => {
  const old = normalize({
    falseStartSeconds: 4,
    keys: { p1: { hit: 'KeyQ', dock: 'KeyW', padOn: 'KeyE', padOff: 'KeyR' }, p2: { hit: 'KeyU', dock: 'KeyI', padOn: 'KeyO', padOff: 'KeyP' } },
  });
  assert.deepEqual(old.keys, { p1: { hit: 'KeyQ' }, p2: { hit: 'KeyU' } });
  assert.equal('falseStartSeconds' in old, false);
  assert.equal(old.serialPort, 'auto');
  assert.equal(old.keyboardSimulation, true);
  assert.equal(normalize({ serialPort: ' COM5 ' }).serialPort, 'COM5');
  assert.equal(normalize({ serialPort: '/dev/ttyACM0' }).serialPort, '/dev/ttyACM0');
  assert.equal(normalize({ serialPort: 'COM5; rm -rf' }).serialPort, 'auto');
  assert.equal(normalize({ keyboardSimulation: false }).keyboardSimulation, false);
});

test('CSV export escapes names that look like formulas', () => {
  const g = setup();
  g.game.setName(1, '=HYPERLINK("x")');
  solo(g, 1);
  g.clock.tick(3000);
  finish(g, 1);
  const csv = g.store.toCsv();
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
});

test('between races the screens show the current fuel and shields, not the last race\'s', () => {
  let t = 1000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mrs-'));
  const store = new Store(path.join(dir, 'results.json'));
  let cfg = normalize({ ...DEFAULTS, fuelSeconds: 42 });
  const game = new Game({ getConfig: () => cfg, store, now: () => t });
  const clock = { tick(ms) { t += ms; game.advance(); } };
  assert.equal(game.snapshot().fuelMs, 42000, 'a fresh game shows the setting');

  // A 42 s race, then back to the idle screen.
  startDuel({ game, s: () => game.snapshot() }, clock);
  clock.tick(10000);
  game.reset();
  assert.equal(game.snapshot().phase, 'idle');

  // The setting is changed to 110 s and 5 shields on /admin while idle.
  cfg = normalize({ ...DEFAULTS, fuelSeconds: 110, shields: 5 });
  game.settingsChanged();
  assert.equal(game.snapshot().fuelMs, 110000, 'idle screen shows the new fuel at once');
  assert.equal(game.snapshot().players[1].maxShields, 5);
  assert.equal(game.snapshot().players[2].shields, 5);

  // Also while one referee has pressed Ready (arming).
  game.setReady(1, true);
  cfg = normalize({ ...DEFAULTS, fuelSeconds: 90 });
  game.settingsChanged();
  assert.equal(game.snapshot().phase, 'arming');
  assert.equal(game.snapshot().fuelMs, 90000);
  assert.equal(game.snapshot().players[1].ready, true, 'Ready is kept');

  // The race itself uses it, and a change during a race does not touch that race.
  game.setReady(2, true);
  clock.tick(3000);
  cfg = normalize({ ...DEFAULTS, fuelSeconds: 20 });
  game.settingsChanged();
  assert.equal(game.snapshot().phase, 'racing');
  assert.equal(game.snapshot().fuelMs, 90000, 'a running race keeps its fuel');
  clock.tick(30000);
  assert.equal(game.snapshot().phase, 'racing', 'still racing after 30 s of a 90 s race');
});
