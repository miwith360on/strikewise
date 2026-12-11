import { useCallback, useEffect, useState } from 'react';
import type { MonitoredLocation } from '@/services/lightning/types';
import { DEFAULT_LOCATION, hasRealLocation } from '@/services/lightning/lightningService';
import { usePreferences } from '@/services/settings/preferences';

const LAST_LOCATION_STORAGE_KEY = 'strikewise:last-location';

function loadPersistedLocation(): MonitoredLocation | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(LAST_LOCATION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as MonitoredLocation;
    if (
      parsed?.id !== 'loc-dfw' &&
      typeof parsed?.id === 'string' &&
      typeof parsed?.label === 'string' &&
      Number.isFinite(parsed?.lat) &&
      Number.isFinite(parsed?.lng)
    ) {
      return parsed;
    }
  } catch {
    // Ignore malformed local storage and fall back to default.
  }

  return null;
}

function persistLocation(location: MonitoredLocation) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(LAST_LOCATION_STORAGE_KEY, JSON.stringify(location));
  } catch {
    // Ignore storage write failures.
  }
}

export interface UseLocationResult {
  location: MonitoredLocation;
  /** False until the user shares GPS, picks a place or taps the map. */
  hasLocation: boolean;
  gpsLoading: boolean;
  gpsError: string | null;
  requestGPS: () => void;
  setManualLocation: (lat: number, lng: number, label?: string) => void;
  selectPlace: (place: MonitoredLocation) => void;
}

export function useSelectedLocation(): UseLocationResult {
  const { preferences } = usePreferences();
  const [location, setLocation] = useState<MonitoredLocation>(() => {
    const persisted = loadPersistedLocation();
    if (persisted) return persisted;
    const home = preferences.savedPlaces.find((p) => p.id === preferences.homePlaceId);
    return home ?? DEFAULT_LOCATION;
  });
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const selectPlace = useCallback((place: MonitoredLocation) => {
    setGpsError(null);
    setLocation(place);
    persistLocation(place);
  }, []);

  const setManualLocation = useCallback((lat: number, lng: number, label = 'Pinned spot') => {
    selectPlace({
      id: `loc-manual-${Math.round(lat * 1000)}-${Math.round(lng * 1000)}`,
      label,
      lat,
      lng,
    });
  }, [selectPlace]);

  const requestGPS = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsError('This browser cannot share your location');
      return;
    }
    setGpsLoading(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLocation: MonitoredLocation = {
          id: 'loc-gps',
          label: 'Current location',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setLocation(nextLocation);
        persistLocation(nextLocation);
        setGpsLoading(false);
      },
      (err) => {
        setGpsError(err.code === err.PERMISSION_DENIED
          ? 'Location access is turned off for this site'
          : 'Could not get your location');
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }, []);

  // On open, refresh GPS only when the user was last using GPS or has no place yet.
  // A city or pin they chose stays put.
  useEffect(() => {
    if (!hasRealLocation(location) || location.id === 'loc-gps') {
      requestGPS();
    }
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    location,
    hasLocation: hasRealLocation(location),
    gpsLoading,
    gpsError,
    requestGPS,
    setManualLocation,
    selectPlace,
  };
}
