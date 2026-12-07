import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Dataset, File, ready } from 'h5wasm/node';
import { env } from '../config/env.js';
import type { LightningProvider, LightningQuery, LightningResponse, LightningStrike } from '../types/lightning.js';

const MAX_FILE_BYTES = 4_000_000;
const MAX_FILES = 4;
const MAX_CACHE_FILES = 16;
const MAX_LIST_AGE_MS = 15_000;
const MAX_OBSERVATION_AGE_MS = 90_000;
const KEY_PATTERN = /^[a-zA-Z0-9_./-]+\.nc$/;

function prefix(product: string, date: Date) {
  const year = date.getUTCFullYear();
  const day = Math.floor((date.getTime() - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
  return `${product}/${year}/${String(day).padStart(3, '0')}/${String(date.getUTCHours()).padStart(2, '0')}/`;
}

function numericAttribute(dataset: Dataset, key: string, defaultValue: number): number {
  const value = dataset.attrs[key]?.value;
  if (typeof value === 'number') return value;
  if (ArrayBuffer.isView(value) && 'length' in value && value.length === 1) {
    return Number((value as unknown as ArrayLike<number>)[0]);
  }
  return defaultValue;
}

interface GlmObservation {
  end: number;
  strikes: LightningStrike[];
}

export async function decodeGlmFile(bytes: Uint8Array): Promise<GlmObservation> {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_FILE_BYTES) throw new Error('Invalid GLM file size');
  await ready;
  const path = join(tmpdir(), `strikewise-glm-${randomUUID()}.nc`);
  await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
  try {
    const file = new File(path, 'r');
    try {
      const end = Date.parse(String(file.attrs.time_coverage_end?.value));
      const start = Date.parse(String(file.attrs.time_coverage_start?.value));
      const name = file.attrs.dataset_name?.value;
      if (!Number.isFinite(end) || !Number.isFinite(start) || end < start || typeof name !== 'string') {
        throw new Error('Missing GLM observation metadata');
      }
      const read = (key: string) => {
        const dataset = file.get(key);
        if (!(dataset instanceof Dataset)) throw new Error(`Missing GLM variable: ${key}`);
        const values = dataset.value;
        if (!ArrayBuffer.isView(values) || !('length' in values)) throw new Error(`Invalid GLM variable: ${key}`);
        return { dataset, values: values as unknown as ArrayLike<number> };
      };
      const flashes = read('flash_id').values;
      const latitudes = read('flash_lat').values;
      const longitudes = read('flash_lon').values;
      const quality = read('flash_quality_flag').values;
      const offsets = read('flash_time_offset_of_first_event');
      if ([latitudes, longitudes, quality, offsets.values].some((v) => v.length !== flashes.length)) {
        throw new Error('GLM flash arrays disagree');
      }
      const units = String(offsets.dataset.attrs.units?.value ?? '');
      const date = /^seconds since (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d(?:\.\d+)?)/.exec(units);
      if (!date) throw new Error('Unsupported GLM flash time units');
      const epoch = Date.parse(`${date[1]}T${date[2]}Z`);
      const scale = numericAttribute(offsets.dataset, 'scale_factor', 1);
      const offset = numericAttribute(offsets.dataset, 'add_offset', 0);
      const unsignedOffsets = offsets.values instanceof Int16Array
        && String(offsets.dataset.attrs._Unsigned?.value).toLowerCase() === 'true';
      if (![epoch, scale, offset].every(Number.isFinite) || scale <= 0) throw new Error('Invalid GLM flash time calibration');

      const strikes: LightningStrike[] = [];
      for (let index = 0; index < flashes.length; index++) {
        if (quality[index] !== 0) continue;
        const lat = latitudes[index];
        const lng = longitudes[index];
        if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) continue;
        const packedOffset = unsignedOffsets ? offsets.values[index] & 0xffff : offsets.values[index];
        const timestamp = Math.round(epoch + (packedOffset * scale + offset) * 1_000);
        // A flash may begin just before this granule's nominal start.
        if (!Number.isFinite(timestamp) || timestamp < start - 5_000 || timestamp > end + 1_000) continue;
        strikes.push({
          id: `glm-${name}-${flashes[index] & 0xffff}`,
          lat, lng, timestamp, intensityKa: 0, polarity: 'unknown', multiplicity: 1,
          strikeType: 'unknown', peakCurrentKa: null,
        });
      }
      return { end, strikes };
    } finally {
      file.close();
    }
  } finally {
    await unlink(path);
  }
}

export class NoaaGlmProvider implements LightningProvider {
  private listing?: { expires: number; result: Promise<string[]> };
  private readonly files = new Map<string, Promise<GlmObservation>>();

  constructor(
    private readonly baseUrl = env.NOAA_GLM_BASE_URL,
    private readonly product = env.NOAA_GLM_PRODUCT,
    private readonly request = globalThis.fetch,
    private readonly now = Date.now,
  ) {}

  private list(now: number) {
    if (this.listing && now < this.listing.expires) return this.listing.result;
    const current = prefix(this.product, new Date(now));
    const previous = prefix(this.product, new Date(now - 150_000));
    const result = Promise.all([...new Set([current, previous])].map(async (keyPrefix) => {
      const url = new URL(this.baseUrl);
      url.search = new URLSearchParams({ 'list-type': '2', prefix: keyPrefix }).toString();
      const response = await this.request(url, { signal: AbortSignal.timeout(3_750) });
      if (!response.ok) throw new Error(`NOAA listing returned ${response.status}`);
      return Array.from((await response.text()).matchAll(/<Key>([^<]+)<\/Key>/g), ([, key]) => key)
        .filter((key) => key.startsWith(keyPrefix) && KEY_PATTERN.test(key) && !key.includes('..'));
    })).then((groups) => groups.flat().sort().slice(-MAX_FILES));
    this.listing = { expires: now + MAX_LIST_AGE_MS, result };
    return result;
  }

  private loadFile(key: string): Promise<GlmObservation> {
    const cached = this.files.get(key);
    if (cached) return cached;
    const promise = (async () => {
      const url = new URL(key, this.baseUrl.replace(/\/?$/, '/'));
      const response = await this.request(url, { signal: AbortSignal.timeout(3_750) });
      if (!response.ok) throw new Error(`NOAA file returned ${response.status}`);
      if (Number(response.headers.get('content-length')) > MAX_FILE_BYTES) throw new Error('GLM file too large');
      return decodeGlmFile(new Uint8Array(await response.arrayBuffer()));
    })();
    this.files.set(key, promise);
    void promise.catch(() => { if (this.files.get(key) === promise) this.files.delete(key); });
    for (const oldKey of this.files.keys()) {
      if (this.files.size <= MAX_CACHE_FILES) break;
      this.files.delete(oldKey);
    }
    return promise;
  }

  async getRecentStrikes(query: LightningQuery): Promise<LightningResponse> {
    const now = this.now();
    let observedThrough: number | undefined;
    let strikes: LightningStrike[] = [];
    let notes: string[];
    try {
      const keys = await this.list(now);
      const reads = await Promise.allSettled(keys.map((key) => this.loadFile(key)));
      const observations = reads.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
      const fresh = observations.filter(({ end }) => end <= now + 5_000 && now - end <= MAX_OBSERVATION_AGE_MS);
      if (!fresh.length) throw new Error('No fresh, readable GLM observations');
      observedThrough = Math.max(...fresh.map(({ end }) => end));
      const bounds = query.bounds;
      strikes = fresh.flatMap((file) => file.strikes).filter(({ lat, lng, timestamp }) =>
        timestamp >= now - query.minutes * 60_000 && timestamp <= now + 5_000
        && (!bounds || (lat >= bounds.south && lat <= bounds.north && lng >= bounds.west && lng <= bounds.east)));
      notes = ['Satellite flashes only. Partial recent coverage; no ground-strike polarity or current, and no all-clear.'];
    } catch (error) {
      notes = [error instanceof Error ? error.message : 'NOAA GLM unavailable'];
    }
    return {
      provider: 'noaa-glm',
      generatedAt: now,
      strikes,
      meta: {
        simulated: false,
        source: 'noaa-goes-glm',
        providerStatus: 'degraded',
        observedThrough,
        notes,
      },
    };
  }
}
