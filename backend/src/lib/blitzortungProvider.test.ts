import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

interface BlitzortungProviderTestInstance {
  monitored: { lat: number; lon: number };
  buffer: unknown[];
  totalKept: number;
  _connect: () => void;
  _handleStrike: (payload: unknown) => void;
  start: () => void;
  stop: () => void;
  setMonitoredPoint: (lat: number, lon: number) => void;
}

const require = createRequire(import.meta.url);
const { BlitzortungProvider } = require('./blitzortungProvider.cjs') as {
  BlitzortungProvider: new (opts?: { lat?: number; lon?: number }) => BlitzortungProviderTestInstance;
};

test('start is idempotent and does not double-connect', () => {
  const provider = new BlitzortungProvider({ lat: 32.7, lon: -96.8 });

  let connectCalls = 0;
  provider._connect = () => {
    connectCalls += 1;
  };

  provider.start();
  provider.start();

  assert.equal(connectCalls, 1);
  provider.stop();
});

test('setMonitoredPoint ignores invalid coordinates', () => {
  const provider = new BlitzortungProvider({ lat: 32.7, lon: -96.8 });

  provider.setMonitoredPoint(Number.NaN, -96.7);
  assert.deepEqual(provider.monitored, { lat: 32.7, lon: -96.8 });

  provider.setMonitoredPoint(91, -96.7);
  assert.deepEqual(provider.monitored, { lat: 32.7, lon: -96.8 });

  provider.setMonitoredPoint(32.8, -96.7);
  assert.deepEqual(provider.monitored, { lat: 32.8, lon: -96.7 });
});

test('handleStrike rejects malformed payloads', () => {
  const provider = new BlitzortungProvider({ lat: 32.7, lon: -96.8 });

  provider._handleStrike(null);
  provider._handleStrike({ lat: 32.8, lon: -96.7, time: Number.NaN });
  provider._handleStrike({ lat: 32.8, lon: -96.7 });

  assert.equal(provider.buffer.length, 0);
  assert.equal(provider.totalKept, 0);

  provider._handleStrike({
    lat: 32.8,
    lon: -96.7,
    time: Date.now() * 1e6,
    pol: 1,
    sig: [],
  });

  assert.equal(provider.buffer.length, 1);
  assert.equal(provider.totalKept, 1);
});

// ---- reconnect behaviour -------------------------------------------------

import { EventEmitter } from 'node:events';

class FakeSocket extends EventEmitter {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  constructor(public url: string) {
    super();
    FakeSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  ping() {}
  close() {
    this.readyState = 3;
    this.emit('close');
  }
  terminate() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.emit('open');
  }
}

interface ReconnectTestProvider {
  reconnectMs: number;
  start: () => void;
  stop: () => void;
}

const { BlitzortungProvider: ReconnectProvider } = require('./blitzortungProvider.cjs') as {
  BlitzortungProvider: new (opts: Record<string, unknown>) => ReconnectTestProvider;
};

function makeProvider(extra: Record<string, unknown> = {}) {
  FakeSocket.instances = [];
  return new ReconnectProvider({
    lat: 42.3,
    lon: -83.0,
    servers: ['wss://a/', 'wss://b/'],
    WebSocketImpl: FakeSocket,
    healthyAfterMs: 0,
    ...extra,
  });
}

type Ctx = { mock: { timers: { enable: (o: { apis: string[] }) => void; tick: (ms: number) => void } } };

function withProvider(
  t: Ctx,
  extra: Record<string, unknown>,
  body: (provider: ReconnectTestProvider) => void,
) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'setImmediate'] });
  const log = console.log;
  const warn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  const provider = makeProvider(extra);
  try {
    provider.start();
    body(provider);
  } finally {
    provider.stop();
    console.log = log;
    console.warn = warn;
  }
}

test('a healthy connection that closes reconnects to the same server once', (t) => {
  withProvider(t as unknown as Ctx, {}, (provider) => {
    const first = FakeSocket.instances[0];
    first.open();
    first.close();
    assert.equal(provider.reconnectMs, 2_000);
    (t as unknown as Ctx).mock.timers.tick(2_000);
    assert.equal(FakeSocket.instances.length, 2);
    assert.equal(FakeSocket.instances[1].url, 'wss://a/');
  });
});

test('error followed by close schedules one reconnect and skips the failed server', (t) => {
  const ctx = t as unknown as Ctx;
  withProvider(ctx, {}, (provider) => {
    const first = FakeSocket.instances[0];
    first.emit('error', new Error('bad certificate'));
    first.emit('close');
    ctx.mock.timers.tick(0);
    assert.equal(provider.reconnectMs, 4_000, 'backoff doubles once, not twice');
    ctx.mock.timers.tick(2_000);
    assert.equal(FakeSocket.instances.length, 2, 'exactly one reconnect');
    assert.equal(FakeSocket.instances[1].url, 'wss://b/');

    // b works and later closes normally: stay on b, a is still cooling down.
    FakeSocket.instances[1].open();
    FakeSocket.instances[1].close();
    ctx.mock.timers.tick(2_000);
    assert.equal(FakeSocket.instances[2].url, 'wss://b/');
  });
});

test('a connection that dies right away counts as a failure', (t) => {
  const ctx = t as unknown as Ctx;
  withProvider(ctx, { healthyAfterMs: 60_000 }, () => {
    FakeSocket.instances[0].open();
    FakeSocket.instances[0].close();
    ctx.mock.timers.tick(2_000);
    assert.equal(FakeSocket.instances[1].url, 'wss://b/');
  });
});

test('stop prevents any reconnect', (t) => {
  const ctx = t as unknown as Ctx;
  withProvider(ctx, {}, (provider) => {
    const first = FakeSocket.instances[0];
    provider.stop();
    first.emit('close');
    ctx.mock.timers.tick(120_000);
    assert.equal(FakeSocket.instances.length, 1);
  });
});
