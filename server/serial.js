const EventEmitter = require('events');
const { performance } = require('perf_hooks');

/**
 * The buzz wire board: an Arduino Uno that sends one text line per event over USB
 * serial (115200 baud). See firmware/mission_control/mission_control.ino.
 *
 *   HELLO MISSION v1   the Uno started (opening the port resets it, so ~2 s after connecting)
 *   PING               heartbeat, every second
 *   P1 HIT / P2 HIT    a loop touched its track
 *
 * Anything else is counted as unknown and otherwise ignored.
 *
 * BoardLink finds the port, opens it, reads lines and retries every 2 s when the
 * Uno is unplugged or the port is busy. It never closes a working port while a
 * race is running (closing and reopening resets the Uno).
 */

const BAUD_RATE = 115200;
const RETRY_MS = 2000;
const HEARTBEAT_MS = 3000;
const TICK_MS = 250;
const LOG_SIZE = 16;
const MAX_LINE = 200;

const ARDUINO_VENDORS = ['2341', '2a03'];
const CH340_VENDOR = '1a86';

/** Splits incoming chunks into trimmed lines. Blank lines are dropped. */
class LineParser {
  constructor(onLine) {
    this.onLine = onLine;
    this.buf = '';
  }

  push(chunk) {
    this.buf += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('latin1');
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); // also removes \r and spaces
      this.buf = this.buf.slice(i + 1);
      if (line) this.onLine(line);
    }
    // Noise with no newline must not grow the buffer for ever.
    if (this.buf.length > MAX_LINE) {
      const junk = this.buf.trim().slice(0, MAX_LINE);
      this.buf = '';
      if (junk) this.onLine(junk);
    }
  }

  reset() {
    this.buf = '';
  }
}

/** What a line means. */
function parseLine(line) {
  if (line === 'P1 HIT') return { kind: 'hit', player: 1 };
  if (line === 'P2 HIT') return { kind: 'hit', player: 2 };
  if (line === 'PING') return { kind: 'ping' };
  if (line === 'HELLO MISSION v1') return { kind: 'hello' };
  return { kind: 'unknown' };
}

function vendorOf(port) {
  return String(port.vendorId || '').toLowerCase();
}

/**
 * The port to open: the one named in the settings, else an Arduino, else a CH340
 * clone, else the only USB serial port. null when there is no clear choice.
 */
function pickPort(ports, setting) {
  const wanted = String(setting || 'auto').trim();
  if (wanted && wanted.toLowerCase() !== 'auto') {
    return ports.find((p) => p.path.toLowerCase() === wanted.toLowerCase()) || null;
  }
  const arduino = ports.find((p) => ARDUINO_VENDORS.includes(vendorOf(p)));
  if (arduino) return arduino;
  const clone = ports.find((p) => vendorOf(p) === CH340_VENDOR);
  if (clone) return clone;
  const usb = ports.filter((p) => vendorOf(p));
  return usb.length === 1 ? usb[0] : null;
}

/** "Access denied" on Windows, EBUSY/EACCES elsewhere: another program has the port. */
function isBusyError(err) {
  return /access denied|denied|busy|ebusy|eacces|permission|in use/i.test(String(err && err.message));
}

/** The real serial port, through the serialport package. null if it is not installed. */
function realDriver() {
  let SerialPort;
  try {
    ({ SerialPort } = require('serialport'));
  } catch {
    return null;
  }
  return {
    list: () => SerialPort.list(),
    open: (path, baudRate) => new Promise((resolve, reject) => {
      const port = new SerialPort({ path, baudRate, autoOpen: false });
      port.open((err) => (err ? reject(err) : resolve(port)));
    }),
  };
}

/**
 * A pretend Uno for testing without hardware (npm start -- --mock-serial).
 * It sends HELLO soon after the port opens, then PING every second, and lets a test
 * push raw chunks, unplug it, plug it back in, or stop the heartbeat.
 */
class MockDriver {
  constructor({ helloDelayMs = 500, pingMs = 1000 } = {}) {
    this.helloDelayMs = helloDelayMs;
    this.pingMs = pingMs;
    this.plugged = true;
    this.busy = false;
    this.pinging = true;
    this.port = null;
    this.midLine = false; // a test sent half a line: the rest must come before the next PING
  }

  async list() {
    return this.plugged ? [{ path: 'MOCK', vendorId: '2341', productId: '0043', manufacturer: 'Pretend Arduino Uno (--mock-serial)' }] : [];
  }

  async open(path) {
    if (!this.plugged || path !== 'MOCK') throw new Error(`Opening ${path}: File not found`);
    if (this.busy) throw new Error(`Opening ${path}: Access denied`);
    const port = new EventEmitter();
    port.close = () => this.dropPort(port, null);
    this.port = port;
    port.helloTimer = setTimeout(() => this.send('HELLO MISSION v1\r\n'), this.helloDelayMs);
    // A real Uno finishes one line before it starts the next, so a PING never lands
    // inside a line a test is sending in pieces.
    port.pingTimer = setInterval(() => { if (this.pinging && !this.midLine) this.send('PING\r\n'); }, this.pingMs);
    return port;
  }

  dropPort(port, err) {
    clearTimeout(port.helloTimer);
    clearInterval(port.pingTimer);
    if (this.port === port) this.port = null;
    if (err) port.emit('error', err);
    port.emit('close', err);
  }

  /** Raw bytes from the pretend Uno, exactly as the real port would deliver them. */
  send(data) {
    const text = String(data);
    if (text) this.midLine = !text.endsWith('\n');
    if (this.port) this.port.emit('data', Buffer.from(text, 'latin1'));
  }

  action(name) {
    switch (name) {
      case 'unplug':
        this.plugged = false;
        if (this.port) this.dropPort(this.port, new Error('Port disconnected'));
        return true;
      case 'plug': this.plugged = true; return true;
      case 'stopPing': this.pinging = false; return true;
      case 'startPing': this.pinging = true; return true;
      case 'busy': this.busy = true; return true;
      case 'free': this.busy = false; return true;
      default: return false;
    }
  }
}

class BoardLink extends EventEmitter {
  /**
   * @param {object} opts
   * @param {{list: Function, open: Function}|null} opts.driver null when serialport is missing
   * @param {() => string} opts.getPortSetting "auto" or a port name such as COM5
   * @param {() => boolean} opts.raceRunning true during the countdown and the race
   * @param {() => number} [opts.now] monotonic clock in ms (the game's clock)
   */
  constructor({ driver, getPortSetting, raceRunning, now = () => performance.now(), mock = false }) {
    super();
    this.driver = driver;
    this.getPortSetting = getPortSetting;
    this.raceRunning = raceRunning;
    this.now = now;
    this.mock = mock;
    this.status = driver ? 'searching' : 'unavailable';
    this.detail = '';
    this.port = null;
    this.path = null;
    this.openedWith = null; // the setting the open port was chosen with
    this.opening = false;
    this.nextAttemptAt = 0;
    this.lastLineAt = 0;
    this.everConnected = false;
    this.unknownCount = 0;
    this.lines = 0;
    this.log = [];
    this.timer = null;
    this.parser = new LineParser((line) => this.handleLine(line));
  }

  start() {
    if (!this.timer) this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.port) {
      const port = this.port;
      this.port = null;
      try { port.close(); } catch { /* already closed */ }
    }
  }

  setStatus(status, detail = '') {
    if (status === this.status && detail === this.detail) return;
    this.status = status;
    this.detail = detail;
    this.emit('status', status);
  }

  /** Called every 250 ms: retry, notice a silent board, switch to a newly chosen port. */
  tick() {
    if (!this.driver) return;
    const now = this.now();
    if (this.port) {
      const silent = now - this.lastLineAt > HEARTBEAT_MS;
      if (silent && this.status === 'connected') this.setStatus('noHeartbeat');
      // A different port was chosen on /admin: switch, but never during a race.
      if (this.settingChanged() && !this.raceRunning()) this.closeForSwitch();
      return;
    }
    if (!this.opening && now >= this.nextAttemptAt) this.attempt();
  }

  settingChanged() {
    const s = String(this.getPortSetting() || 'auto').toLowerCase();
    return s !== String(this.openedWith || 'auto').toLowerCase();
  }

  closeForSwitch() {
    const port = this.port;
    this.detach();
    try { port.close(); } catch { /* already closed */ }
    this.nextAttemptAt = 0;
    this.setStatus('searching');
  }

  async attempt() {
    this.opening = true;
    const setting = String(this.getPortSetting() || 'auto');
    try {
      const ports = await this.driver.list();
      const chosen = pickPort(ports, setting);
      if (!chosen) {
        const auto = setting.toLowerCase() === 'auto';
        const usb = ports.filter((p) => vendorOf(p));
        let detail = auto ? 'No Arduino found on USB' : `${setting} is not connected`;
        if (auto && usb.length > 1) detail = 'Several USB serial ports: choose one on /admin';
        this.setStatus('notFound', detail);
        return;
      }
      let port;
      try {
        port = await this.driver.open(chosen.path, BAUD_RATE);
      } catch (err) {
        if (isBusyError(err)) this.setStatus('busy', `${chosen.path} is open in another program (Serial Monitor?)`);
        else this.setStatus('notFound', `${chosen.path}: ${err.message}`);
        return;
      }
      this.attach(port, chosen.path, setting);
    } catch (err) {
      this.setStatus('notFound', err.message);
    } finally {
      this.opening = false;
      if (!this.port) this.nextAttemptAt = this.now() + RETRY_MS;
    }
  }

  attach(port, path, setting) {
    this.port = port;
    this.path = path;
    this.openedWith = setting;
    this.parser.reset();
    // The Uno resets when the port opens and says HELLO about 2 s later: count the
    // heartbeat from the moment of opening.
    this.lastLineAt = this.now();
    this.everConnected = true;
    port.on('data', (chunk) => { if (this.port === port) this.parser.push(chunk); });
    port.on('error', () => { /* 'close' follows */ });
    port.on('close', () => {
      if (this.port !== port) return; // closed on purpose to switch ports
      this.detach();
      this.nextAttemptAt = this.now() + RETRY_MS;
      this.setStatus('notFound', `${path} disconnected`);
    });
    this.setStatus('connected', path);
  }

  detach() {
    if (this.port) this.port.removeAllListeners('data');
    this.port = null;
    this.parser.reset();
  }

  handleLine(line) {
    const at = this.now();
    const msg = parseLine(line);
    this.lastLineAt = at;
    this.lines += 1;
    if (msg.kind === 'unknown') this.unknownCount += 1;
    this.log.unshift({ line: line.slice(0, 60), kind: msg.kind, at });
    if (this.log.length > LOG_SIZE) this.log.length = LOG_SIZE;
    if (this.status === 'noHeartbeat') this.setStatus('connected', this.path);
    if (msg.kind === 'hit') this.emit('hit', msg.player, line);
    this.emit('line', line, msg.kind);
  }

  /** Every serial port the laptop has, for the picker on /admin. */
  async listPorts() {
    if (!this.driver) return [];
    const ports = await this.driver.list();
    const auto = pickPort(ports, 'auto');
    return ports.map((p) => ({
      path: p.path,
      manufacturer: p.manufacturer || '',
      vendorId: p.vendorId || '',
      productId: p.productId || '',
      autoPick: Boolean(auto && auto.path === p.path),
    }));
  }

  snapshot() {
    return {
      status: this.status,
      detail: this.detail,
      port: this.port ? this.path : null,
      everConnected: this.everConnected,
      unknownCount: this.unknownCount,
      lines: this.lines,
      lastLineAt: this.lastLineAt || null,
      log: this.log,
      mock: this.mock,
    };
  }
}

module.exports = { BoardLink, LineParser, MockDriver, parseLine, pickPort, realDriver, isBusyError, HEARTBEAT_MS, RETRY_MS };
