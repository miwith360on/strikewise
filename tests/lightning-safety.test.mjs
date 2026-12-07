import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

let vite;
let service;
const location = { lat: 42.6, lng: -83.15 };
const config = { dangerRadiusKm: 8, warningRadiusKm: 15, cautionRadiusKm: 25 };
const healthy = { provider: 'blitzortung', providerStatus: 'ok', simulated: false, source: 'live', generatedAt: Date.now() };
const fallback = { ...healthy, provider: 'noaa-glm', providerStatus: 'degraded' };

before(async () => {
  vite = await createServer({
    configFile: false,
    esbuild: { jsx: 'automatic' },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  const { HttpLightningService } = await vite.ssrLoadModule('/src/services/lightning/httpLightningService.ts');
  service = new HttpLightningService('https://example.test');
});
after(async () => { await vite?.close(); });

test('missing or unreliable data never implies safe simply because the response is empty', () => {
  for (const meta of [null, fallback, { ...healthy, provider: 'error' }, { ...healthy, simulated: true }, { ...healthy, cached: true }, { ...healthy, resultState: 'stale' }]) {
    const status = service.getSafetyStatus(location, [], config, meta);
    assert.equal(status.level, 'caution');
    assert.equal(status.dataLimited, true);
  }
});

test('a clean empty live result reports no detection, not an all-clear', () => {
  const status = service.getSafetyStatus(location, [], config, healthy);
  assert.equal(status.level, 'safe');
  assert.equal(status.dataLimited, false);
  assert.match(status.recommendation, /No nearby lightning detected/);
});

test('a known close strike still yields danger when a snapshot is cached', () => {
  const strike = { ...location, id: 'test-strike', timestamp: Date.now(), intensityKa: 10, polarity: 'negative', multiplicity: 1 };
  const status = service.getSafetyStatus(location, [strike], config, { ...healthy, cached: true });
  assert.equal(status.level, 'danger');
  assert.equal(status.dataLimited, true);
});

test('polling notifies the app of fallback, network failure, and recovery without any new strikes', async (t) => {
  const bounds = { northEast: { lat: 42.8, lng: -82.9 }, southWest: { lat: 42.4, lng: -83.4 } };
  const replies = [fallback, null, healthy];
  const updates = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async () => {
    const meta = replies.shift();
    if (!meta) throw new Error('offline');
    return { ok: true, json: async () => ({ provider: meta.provider, strikes: [], generatedAt: Date.now(), meta }) };
  });
  const stop = service.subscribeToLiveStrikes(bounds, 10, () => assert.fail('no strikes expected'), (meta) => updates.push(meta));
  try {
    for (const duration of [500, 30_000, 30_000]) {
      t.mock.timers.tick(duration);
      await new Promise(setImmediate);
    }
    assert.deepEqual(updates.map((meta) => meta?.provider ?? null), ['noaa-glm', null, 'blitzortung']);
  } finally {
    stop();
  }
});

test('dashboard components distinguish unavailable data from a verified empty feed', async () => {
  const { SafetyBadge } = await vite.ssrLoadModule('/src/components/ui/Badge.tsx');
  const { ThunderETAPanel } = await vite.ssrLoadModule('/src/components/panels/ThunderETAPanel.tsx');
  const fallbackStatus = service.getSafetyStatus(location, [], config, fallback);
  const healthyStatus = service.getSafetyStatus(location, [], config, healthy);
  assert.match(renderToStaticMarkup(createElement(SafetyBadge, fallbackStatus)), /DATA UNAVAILABLE/);
  assert.match(renderToStaticMarkup(createElement(SafetyBadge, healthyStatus)), /NONE NEARBY/);
  assert.match(renderToStaticMarkup(createElement(SafetyBadge, { level: 'danger', dataLimited: true })), /DANGER/);
  const thunder = renderToStaticMarkup(createElement(ThunderETAPanel, { etas: [], dataLimited: true }));
  assert.match(thunder, /Thunder ETA unavailable/);
  assert.doesNotMatch(thunder, /No inbound thunder|Skies are quiet/);
});

test('satellite flashes survive API validation without pretending to have ground current or thunder timing', async (t) => {
  const flash = { ...location, id: 'glm-test', timestamp: Date.now(), intensityKa: 0, polarity: 'unknown', multiplicity: 1, peakCurrentKa: null };
  const bounds = { northEast: { lat: 42.8, lng: -82.9 }, southWest: { lat: 42.4, lng: -83.4 } };
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => ({ provider: 'noaa-glm', generatedAt: Date.now(), strikes: [flash], meta: fallback }),
  }));
  const strikes = await service.getRecentStrikes(bounds, 10);
  assert.equal(strikes[0].polarity, 'unknown');
  assert.equal(service.getSafetyStatus(location, strikes, config, fallback).level, 'danger');
  assert.deepEqual(service.getThunderETAs(location, strikes), []);
});
