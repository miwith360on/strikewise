import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { File, ready } from 'h5wasm/node';
import { NoaaGlmProvider, decodeGlmFile } from './noaaGlmProvider.js';

const base = 'https://example.test';
const key = 'GLM-L2-LCFA/2025/100/12/test.nc';
const start = '2025-04-10T12:00:00.000Z';
const end = '2025-04-10T12:00:20.000Z';

async function fixture() {
  await ready;
  const path = join(tmpdir(), `glm-test-${randomUUID()}.nc`);
  const file = new File(path, 'w');
  try {
    file.create_attribute('time_coverage_start', start);
    file.create_attribute('time_coverage_end', end);
    file.create_attribute('dataset_name', 'test.nc');
    file.create_dataset({ name: 'flash_id', data: new Uint16Array([42, 43]) });
    file.create_dataset({ name: 'flash_lat', data: new Float32Array([42.6, 42.7]) });
    file.create_dataset({ name: 'flash_lon', data: new Float32Array([-83.15, -83.2]) });
    file.create_dataset({ name: 'flash_quality_flag', data: new Int16Array([0, 3]) });
    const time = file.create_dataset({ name: 'flash_time_offset_of_first_event', data: new Int16Array([-2, -1]) });
    time.create_attribute('units', 'seconds since 2025-04-10 12:00:00.000');
    time.create_attribute('_Unsigned', 'true');
    time.create_attribute('scale_factor', new Float32Array([1 / 65536]));
    time.create_attribute('add_offset', new Float32Array([0]));
  } finally { file.close(); }
  try { return await readFile(path); } finally { await unlink(path); }
}

test('decodes quality-screened, calibrated GLM flashes without inventing polarity or current', async () => {
  const item = await decodeGlmFile(await fixture());
  assert.equal(item.end, Date.parse(end));
  assert.equal(item.strikes.length, 1);
  assert.equal(item.strikes[0].id, 'glm-test.nc-42');
  assert.equal(item.strikes[0].timestamp, Date.parse(start) + 1_000);
  assert.equal(item.strikes[0].polarity, 'unknown');
  assert.equal(item.strikes[0].peakCurrentKa, null);
});

test('satellite backup stays limited, caches files, filters bounds, and rejects stale data', async () => {
  const bytes = await fixture();
  let clock = Date.parse(end) + 5_000;
  let downloads = 0;
  const provider = new NoaaGlmProvider(base, 'GLM-L2-LCFA', async (input) => {
    const url = new URL(String(input));
    if (url.searchParams.has('prefix')) return new Response(`<ListBucketResult><Key>${key}</Key></ListBucketResult>`);
    downloads++;
    return new Response(new Uint8Array(bytes));
  }, () => clock);
  const hit = await provider.getRecentStrikes({ minutes: 10 });
  assert.equal(hit.meta.providerStatus, 'degraded');
  assert.equal(hit.meta.observedThrough, Date.parse(end));
  assert.equal(hit.strikes.length, 1);
  const miss = await provider.getRecentStrikes({ minutes: 10, bounds: { north: 41, south: 40, west: -85, east: -82 } });
  assert.equal(miss.strikes.length, 0);
  assert.equal(miss.meta.providerStatus, 'degraded');
  assert.equal(downloads, 1);
  clock += 100_000;
  const stale = await provider.getRecentStrikes({ minutes: 10 });
  assert.equal(stale.meta.observedThrough, undefined);
  assert.equal(stale.strikes.length, 0);
});
