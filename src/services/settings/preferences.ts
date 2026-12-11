import { createContext, useContext } from 'react';
import type { MonitoredLocation } from '@/services/lightning/types';
import { defaultUnitForLocale, type DistanceUnit } from '@/services/lightning/units';

export interface Preferences {
  units: DistanceUnit;
  /** Feed source, diagnostics and data-quality notes. Off by default. */
  showTechnicalDetails: boolean;
  /** Extra panels under the safety card on phones. */
  showMoreDetails: boolean;
  savedPlaces: MonitoredLocation[];
  homePlaceId: string | null;
}

export const PREFERENCES_STORAGE_KEY = 'strikewise:preferences';

export function defaultPreferences(): Preferences {
  const locale = typeof navigator === 'undefined' ? undefined : navigator.language;
  return {
    units: defaultUnitForLocale(locale),
    showTechnicalDetails: false,
    showMoreDetails: false,
    savedPlaces: [],
    homePlaceId: null,
  };
}

function isPlace(value: unknown): value is MonitoredLocation {
  const v = value as MonitoredLocation;
  return typeof v?.id === 'string' && typeof v?.label === 'string'
    && Number.isFinite(v?.lat) && Number.isFinite(v?.lng);
}

export function loadPreferences(): Preferences {
  const defaults = defaultPreferences();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Preferences>;
    const savedPlaces = Array.isArray(parsed.savedPlaces) ? parsed.savedPlaces.filter(isPlace).slice(0, 10) : [];
    return {
      units: parsed.units === 'mi' || parsed.units === 'km' ? parsed.units : defaults.units,
      showTechnicalDetails: parsed.showTechnicalDetails === true,
      showMoreDetails: parsed.showMoreDetails === true,
      savedPlaces,
      homePlaceId: typeof parsed.homePlaceId === 'string' && savedPlaces.some((p) => p.id === parsed.homePlaceId)
        ? parsed.homePlaceId
        : null,
    };
  } catch {
    return defaults;
  }
}

export function savePreferences(prefs: Preferences) {
  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Storage can be unavailable (private mode); settings then last for this visit only.
  }
}

export interface PreferencesContextValue {
  preferences: Preferences;
  updatePreferences: (patch: Partial<Preferences>) => void;
}

export const PreferencesContext = createContext<PreferencesContextValue>({
  preferences: defaultPreferences(),
  updatePreferences: () => {},
});

export function usePreferences(): PreferencesContextValue {
  return useContext(PreferencesContext);
}

export function useUnits(): DistanceUnit {
  return useContext(PreferencesContext).preferences.units;
}
