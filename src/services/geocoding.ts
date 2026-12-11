import type { MonitoredLocation } from '@/services/lightning/types';

const GEOCODER_URL = 'https://geocoding-api.open-meteo.com/v1/search';

interface GeocoderResult {
  id?: number;
  name?: string;
  latitude?: number;
  longitude?: number;
  admin1?: string;
  country?: string;
  country_code?: string;
}

export function placeLabel(result: GeocoderResult): string {
  const parts = [result.name];
  if (result.admin1 && result.admin1 !== result.name) parts.push(result.admin1);
  if (result.country_code && result.country_code.toUpperCase() !== 'US' && result.country) parts.push(result.country);
  return parts.filter(Boolean).join(', ');
}

/** City or ZIP search (free Open-Meteo geocoder, no key). */
export async function searchPlaces(query: string, signal?: AbortSignal): Promise<MonitoredLocation[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const params = new URLSearchParams({ name: trimmed, count: '6', language: 'en', format: 'json' });
  const res = await fetch(`${GEOCODER_URL}?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`Place search failed (${res.status})`);
  const body = (await res.json()) as { results?: GeocoderResult[] };
  return (body.results ?? [])
    .filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude) && r.name)
    .map((r) => ({
      id: `loc-place-${r.id ?? `${r.latitude},${r.longitude}`}`,
      label: placeLabel(r),
      lat: r.latitude as number,
      lng: r.longitude as number,
    }));
}
