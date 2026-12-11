import type { MonitoredLocation } from './types';

export const NO_LOCATION_ID = 'loc-none';

/**
 * Placeholder used until the user shares GPS, searches a city or taps the map.
 * It only centres the map over the US; no lightning is fetched for it and the
 * app asks the user to choose a place instead of pretending to watch one.
 */
export const DEFAULT_LOCATION: MonitoredLocation = {
  id: NO_LOCATION_ID,
  label: 'Choose a location',
  lat: 39.5,
  lng: -98.35,
};

export function hasRealLocation(location: MonitoredLocation): boolean {
  return location.id !== NO_LOCATION_ID;
}
