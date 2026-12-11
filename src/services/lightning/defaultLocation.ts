import type { MonitoredLocation } from './types';

// Location shown before the user picks one or shares GPS.
export const DEFAULT_LOCATION: MonitoredLocation = {
  id: 'loc-dfw',
  label: 'Dallas, TX',
  lat: 32.7767,
  lng: -96.797,
};
