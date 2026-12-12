// Tests for the Arduino Uno serial link (server/serial.js) with a fake port and a
// fake clock, wired to the real race rules exactly as server/index.js wires them.
// Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BoardLink, LineParser, MockDriver, parseLine, pickPort, isBusyError } = require('../server/serial');
const { Game } = require('../server/game');
const { Store } = require('../server/store');
const { normalize, DEFAULTS } = require('../server/config');

const UNO = { path: 'COM7', vendorId: '2341', productId: '0043', manufacturer: 'Arduino LLC' };

/** A pretend serial port library: list() and open(), with an unplug and a busy switch. */
class FakeDriver {
  constructor(ports = [UNO]) {
    this.ports = ports;
    this.busy = false;
    this.lists = 0;
    this.opens = 0;
    this.port = null;
  }

  async list() {
    this.lists += 1;
    return this.ports;
  }

  async open(p) {
    if (!this.ports.some((x) => x.path === p)) throw new Error(`Opening ${p}: File not found`);
    if (this.busy) throw new Error(`Opening ${p}: Access denied`);
    this.opens += 1;
    const port = new EventEmitter();
    port.path = p;
    port.closed = false;
    port.close = () => { port.closed = true; port.emit('close'); };
    this.port = port;
    return port;
  }

  data(chunk) {
    this.port.emit('data', Buffer.from(chunk, 'latin1'));
  }

  unplug() {
    this.ports = [];
    const port = this.port;
    this.port = null;
    port.emit('error', new Error('Port disconnected'));
    port.emit('close');
  }
}

function rig({ ports, setting = 'auto' } = {}) {
  let t = 1000;
  const now = () => t;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mrs-serial-'));
  const store = new Store(path.join(dir, 'results.json'));
  const cfg = normalize(DEFAULTS);
  const game = new Game({ getConfig: () => cfg, store, now });
  const driver = new FakeDriver(ports);
  const settings = { port: setting };
  const board = new BoardLink({
    driver,
    getPortSetting: () => settings.port,
    raceRunning: () => ['countdown', 'racing'].includes(game.state.phase),
    now,
  });
  board.on('hit', (player, line) => game.key(cfg.keys[`p${player}`].hit, line));
  const statuses = [];
  board.on('status', (st) => statuses.push(st));
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
  /** Move the clock on, then let the game and the board react (as the server's timers do). */
  const tick = async (ms = 0) => {
    t += ms;
    game.advance();
    board.tick();
    await flush();
  };
  const startDuel = async () => {
    game.setReady(1, true);
    game.setReady(2, true);
    await tick(3000);
    assert.equal(game.snapshot().phase, 'racing');
  };
  return { game, store, driver, board, settings, statuses, tick, startDuel, s: () => game.snapshot(), now };
}

async function connected(r) {
  await r.tick();
  assert.equal(r.board.status, 'connected');
  r.driver.data('HELLO MISSION v1\r\n');
}

// ---------------------------------------------------------------- lines

test('parseLine knows the four messages and nothing else', () => {
  assert.deepEqual(parseLine('P1 HIT'), { kind: 'hit', player: 1 });
  assert.deepEqual(parseLine('P2 HIT'), { kind: 'hit', player: 2 });
  assert.equal(parseLine('PING').kind, 'ping');
  assert.equal(parseLine('HELLO MISSION v1').kind, 'hello');
  for (const junk of ['P3 HIT', 'p1 hit', 'P1 DOCK', 'P1 START_OFF', 'P1HIT', 'ÿþ', 'HELLO']) assert.equal(parseLine(junk).kind, 'unknown', junk);
});

test('LineParser: a split line, two lines in one chunk, \\r and spaces, blank lines', () => {
  const lines = [];
  const p = new LineParser((l) => lines.push(l));
  p.push(Buffer.from('P1 H'));
  assert.deepEqual(lines, [], 'half a line waits for the rest');
  p.push(Buffer.from('IT\r\n'));
  p.push(Buffer.from('P2 HIT\r\nPING\r\n'));
  p.push(Buffer.from('  P2 HIT \r\n\r\n\n   \r\n'));
  assert.deepEqual(lines, ['P1 HIT', 'P2 HIT', 'PING', 'P2 HIT']);
});

test('LineParser: noise with no newline is dropped as one unknown line, not kept for ever', () => {
  const lines = [];
  const p = new LineParser((l) => lines.push(l));
  p.push(Buffer.alloc(300, 0x41));
  assert.equal(lines.length, 1);
  assert.equal(parseLine(lines[0]).kind, 'unknown');
  p.push(Buffer.from('P1 HIT\n'));
  assert.equal(lines[1], 'P1 HIT');
});

// ---------------------------------------------------------------- finding the port

test('pickPort: Arduino first, then a CH340 clone, then the only USB port; a setting wins', () => {
  const builtIn = { path: 'COM1' }; // a motherboard port has no USB vendor id
  const ch340 = { path: 'COM4', vendorId: '1A86', productId: '7523' };
  const other = { path: 'COM9', vendorId: '0403', productId: '6001' };
  const genuino = { path: 'COM6', vendorId: '2a03', productId: '0043' };
  assert.equal(pickPort([builtIn, ch340, UNO], 'auto').path, 'COM7');
  assert.equal(pickPort([builtIn, genuino], 'auto').path, 'COM6');
  assert.equal(pickPort([builtIn, other, ch340], 'auto').path, 'COM4');
  assert.equal(pickPort([builtIn, other], 'auto').path, 'COM9', 'the only USB serial port');
  assert.equal(pickPort([builtIn, other, { path: 'COM10', vendorId: '10c4' }], 'auto'), null, 'several: no guess');
  assert.equal(pickPort([builtIn], 'auto'), null);
  assert.equal(pickPort([builtIn, UNO, other], 'com9').path, 'COM9', 'a chosen port wins, any case');
  assert.equal(pickPort([UNO], 'COM5'), null, 'a chosen port that is not there');
});

test('busy errors are told apart from missing ports', () => {
  assert.equal(isBusyError(new Error('Opening COM7: Access denied')), true);
  assert.equal(isBusyError(new Error('Error: Resource busy, cannot open /dev/ttyACM0')), true);
  assert.equal(isBusyError(new Error('Opening COM7: File not found')), false);
});

// ---------------------------------------------------------------- races

test('a normal race over serial: hits from P1 HIT / P2 HIT, both referees tap Finish', async () => {
  const r = rig();
  await connected(r);
  await r.startDuel();
  r.driver.data('P1 HIT\r\n');
  await r.tick(1500);
  r.driver.data('P2 HIT\r\nP1 HIT\r\n'); // two lines in one chunk
  let s = r.s();
  assert.equal(s.players[1].shields, 1);
  assert.equal(s.players[2].shields, 2);
  assert.equal(s.keyLog[0].code, 'P1 HIT', 'the debug log shows the board line');
  await r.tick(10000);
  r.game.manualFinish(1, 0);
  await r.tick(2000);
  r.game.manualFinish(2, 0);
  s = r.s();
  assert.equal(s.phase, 'result');
  assert.equal(s.players[1].timeMs, 11500);
  assert.equal(s.players[2].timeMs, 13500);
  assert.equal(r.store.leaderboard().length, 2);
});

test('the hit is timed when its line arrives, and the cooldown still applies', async () => {
  const r = rig();
  await connected(r);
  await r.startDuel();
  await r.tick(4321);
  r.driver.data('P1 H');
  await r.tick(2); // the rest of the line arrives 2 ms later
  r.driver.data('IT\n');
  assert.equal(r.s().players[1].hitTimesMs[0], 4323);
  r.driver.data('P1 HIT\nP1 HIT\n');
  assert.equal(r.s().players[1].shields, 2, 'chatter inside the cooldown is ignored');
  assert.equal(r.s().players[1].ignoredHits, 2);
});

test('a garbled line is counted, logged and ignored', async () => {
  const r = rig();
  await connected(r);
  await r.startDuel();
  r.driver.data('P1 HÿT\r\nP1 DOCK\r\n\r\n');
  assert.equal(r.board.unknownCount, 2);
  assert.equal(r.board.log[0].kind, 'unknown');
  assert.equal(r.s().players[1].shields, 3);
  assert.equal(r.s().players[1].status, 'racing');
});

test('HELLO in the middle of a race (the Uno reset) is only logged', async () => {
  const r = rig();
  await connected(r);
  await r.startDuel();
  r.driver.data('P2 HIT\n');
  await r.tick(2000);
  const before = JSON.stringify(r.s().players);
  r.driver.data('HELLO MISSION v1\r\n');
  assert.equal(JSON.stringify(r.s().players), before);
  assert.equal(r.s().phase, 'racing');
  assert.equal(r.board.log[0].kind, 'hello');
  assert.equal(r.board.status, 'connected');
});

test('the Uno unplugged mid-race: the race keeps running, the board comes back by itself, hits count again', async () => {
  const r = rig();
  await connected(r);
  await r.startDuel();
  r.driver.unplug();
  await r.tick();
  assert.equal(r.board.status, 'notFound');
  assert.equal(r.board.snapshot().everConnected, true, 'so the display and phones warn');
  assert.equal(r.s().phase, 'racing');
  await r.tick(1000);
  r.driver.ports = [UNO]; // plugged back in
  await r.tick(500);
  assert.equal(r.board.status, 'notFound', 'retries every 2 s, not sooner');
  await r.tick(600);
  assert.equal(r.board.status, 'connected');
  assert.equal(r.driver.opens, 2);
  r.driver.data('P1 HIT\r\n');
  assert.equal(r.s().players[1].shields, 2);
  assert.equal(r.s().phase, 'racing');
});

test('no heartbeat for 3 s: status says so, but the port stays open; the next line clears it', async () => {
  const r = rig();
  await connected(r);
  for (let i = 0; i < 4; i++) { await r.tick(1000); r.driver.data('PING\r\n'); }
  assert.equal(r.board.status, 'connected');
  await r.tick(2900);
  assert.equal(r.board.status, 'connected');
  await r.tick(200);
  assert.equal(r.board.status, 'noHeartbeat');
  assert.equal(r.driver.port.closed, false, 'never closes the port (that would reset the Uno)');
  assert.equal(r.driver.opens, 1);
  r.driver.data('PING\r\n');
  assert.equal(r.board.status, 'connected');
});

test('the heartbeat counts from opening: the Uno needs ~2 s to say HELLO after a reset', async () => {
  const r = rig();
  await r.tick();
  await r.tick(2000);
  assert.equal(r.board.status, 'connected');
  r.driver.data('HELLO MISSION v1\r\n');
  await r.tick(2500);
  assert.equal(r.board.status, 'connected');
});

test('not found: retries every 2 s until the Uno is plugged in', async () => {
  const r = rig({ ports: [{ path: 'COM1' }] });
  await r.tick();
  assert.equal(r.board.status, 'notFound');
  const lists = r.driver.lists;
  await r.tick(1000);
  assert.equal(r.driver.lists, lists, 'no attempt before 2 s');
  await r.tick(1000);
  assert.equal(r.driver.lists, lists + 1);
  r.driver.ports = [{ path: 'COM1' }, UNO];
  await r.tick(2000);
  assert.equal(r.board.status, 'connected');
  assert.equal(r.board.snapshot().port, 'COM7');
});

test('port busy (Serial Monitor open): status busy, then connects once it is free', async () => {
  const r = rig();
  r.driver.busy = true;
  await r.tick();
  assert.equal(r.board.status, 'busy');
  assert.match(r.board.detail, /Serial Monitor/);
  r.driver.busy = false;
  await r.tick(2000);
  assert.equal(r.board.status, 'connected');
});

test('a port chosen on /admin during a race is used only after the round', async () => {
  const other = { path: 'COM9', vendorId: '1a86', productId: '7523' };
  const r = rig({ ports: [UNO, other] });
  await connected(r);
  await r.startDuel();
  r.settings.port = 'COM9';
  await r.tick(1000);
  assert.equal(r.board.snapshot().port, 'COM7', 'not switched during the race');
  assert.equal(r.driver.port.closed, false);
  r.game.reset();
  await r.tick(0);
  await r.tick(0);
  assert.equal(r.board.status, 'connected');
  assert.equal(r.board.snapshot().port, 'COM9');
});

test('without the serialport package the game still runs: status unavailable', async () => {
  const board = new BoardLink({ driver: null, getPortSetting: () => 'auto', raceRunning: () => false });
  board.tick();
  assert.equal(board.snapshot().status, 'unavailable');
  assert.deepEqual(await board.listPorts(), []);
});

test('the pretend Uno (--mock-serial) feeds the same parser: HELLO, PING, raw chunks, unplug', async () => {
  const driver = new MockDriver({ helloDelayMs: 5, pingMs: 10 });
  const hits = [];
  const board = new BoardLink({ driver, getPortSetting: () => 'auto', raceRunning: () => false });
  board.on('hit', (p) => hits.push(p));
  try {
    board.tick();
    await new Promise((res) => setTimeout(res, 60));
    assert.equal(board.status, 'connected');
    assert.ok(board.log.some((l) => l.kind === 'hello'));
    assert.ok(board.log.some((l) => l.kind === 'ping'));
    driver.send('P2 H');
    await new Promise((res) => setTimeout(res, 40)); // several PING periods pass mid-line
    driver.send('IT\r\n');
    assert.deepEqual(hits, [2], 'like a real Uno, a PING never lands inside a line');
    assert.equal(board.unknownCount, 0);
    driver.action('unplug');
    assert.equal(board.status, 'notFound');
  } finally {
    board.stop();
    if (driver.port) driver.port.close();
  }
});
