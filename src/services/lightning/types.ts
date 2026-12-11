// ─────────────────────────────────────────────────────────────────
// Lightning Intelligence — Core Domain Types
// Shared by the HTTP lightning service and the rest of the app;
// all consumers depend only on these types.
// ─────────────────────────────────────────────────────────────────

export interface LatLng {
  lat: number;
  lng: number;
}

/** A single cloud-to-ground or cloud-to-cloud lightning discharge */
export interface LightningStrike {
  id: string;
  lat: number;
  lng: number;
  /** Unix timestamp in milliseconds */
  timestamp: number;
  /** Peak current in kiloamperes (absolute value) */
  intensityKa: number;
  polarity: 'negative' | 'positive' | 'unknown';
  /** Flash multiplicity — number of return strokes */
  multiplicity: number;
  /** Source-reported age in seconds when available (xWeather: ob.age). */
  ageSeconds?: number;
  /** Source strike type (xWeather: ob.pulse.type). */
  strikeType?: 'cg' | 'ic' | 'unknown';
  /** Signed peak current from source payload (xWeather: ob.pulse.peakamp). */
  peakAmpKa?: number;
  /** Nullable peak current from providers that omit amperage values. */
  peakCurrentKa?: number | null;
  /** Source location precision radius in kilometers when available. */
  errorRadiusKm?: number;
}

/** Geographic bounding box for map queries */
export interface MapBounds {
  northEast: LatLng;
  southWest: LatLng;
}

/** The location the user is monitoring (home, job site, event, etc.) */
export interface MonitoredLocation {
  id: string;
  label: string;
  lat: number;
  lng: number;
}

// ── Thunder ETA ───────────────────────────────────────────────────

export interface ThunderETAEntry {
  strikeId: string;
  distanceKm: number;
  /** Seconds until thunder arrives at the monitored location (negative = already heard) */
  etaSeconds: number;
  etaRangeLabel: string;
  intensityKa: number;
  lat: number;
  lng: number;
}

// ── Safety ────────────────────────────────────────────────────────

export type FeedStatus = 'connecting' | 'live' | 'unavailable';
export type FeedProviderStatus = 'ok' | 'degraded';
export type FeedResultState = 'active' | 'empty' | 'stale';
export type SafetyLevel = 'safe' | 'caution' | 'warning' | 'danger';
export type SafetyTrend = 'approaching' | 'departing' | 'steady';

export interface LightningFeedMeta {
  simulated: boolean;
  source: string;
  provider: string;
  generatedAt: number;
  observedThrough?: number;
  providerStatus?: FeedProviderStatus;
  resultState?: FeedResultState;
  cached?: boolean;
  cacheAgeSeconds?: number;
  freshnessSeconds?: number | null;
  latestStrikeAgeSeconds?: number | null;
  trend?: SafetyTrend | 'unknown';
  allClearMinutesRemaining?: number;
  closestStrikeKm?: number | null;
  strikeCountLast10min?: number;
  dataQualityScore?: number;
  queryMinutes?: number;
  analysisRadiusKm?: number | null;
  normalizedStrikeCount?: number;
  filteredStrikeCount?: number;
  notes?: string[];
}

export interface SafetyStatus {
  dataLimited?: boolean;
  level: SafetyLevel;
  closestStrikeKm: number;
  strikeCountLast10min: number;
  changeRate: SafetyTrend;
  recommendation: string;
  colorHex: string;
  allClearMinutesRemaining: number;
}

// ── Alert Config ──────────────────────────────────────────────────

export interface AlertConfig {
  dangerRadiusKm: number;
  warningRadiusKm: number;
  cautionRadiusKm: number;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  /** Minimum interval between repeat alerts in seconds. 0 means alert once. */
  repeatIntervalSec: number;
  /** Phone or browser notification, when the browser allows it. */
  notificationsEnabled: boolean;
  /** Lowest safety level that sets off an alert. */
  alertMinLevel: Exclude<SafetyLevel, 'safe'>;
  /** Tell the user once the 30-minute wait after the last close strike is over. */
  allClearAlertEnabled: boolean;
  /** Master switch: the user turned alerts on (needed to unlock sound in browsers). */
  alertsEnabled: boolean;
  monitored: MonitoredLocation;
}

// ── Service interface (adapter contract) ─────────────────────────

/**
 * ILightningService — the contract every data adapter must implement.
 * HttpLightningService implements it today; another provider class can
 * replace it without touching any component.
 */
export interface ILightningService {
  /** Fetch strikes within the given bounds from the last `minutes` minutes */
  getRecentStrikes(bounds: MapBounds, minutes: number): Promise<LightningStrike[]>;

  /** Optional backend sync for providers that maintain a monitored-point server-side. */
  setMonitoredPoint?(location: LatLng): Promise<void>;

  /** Latest metadata returned alongside the most recent strike fetch. */
  getLatestMeta(): LightningFeedMeta | null;

  /**
   * Subscribe to a live strike feed. Returns an unsubscribe function.
   * The callback is invoked each time a new strike is detected.
   */
  subscribeToLiveStrikes(
    bounds: MapBounds,
    minutes: number,
    onStrike: (strike: LightningStrike) => void,
    onFeedUpdate?: (meta: LightningFeedMeta | null) => void,
  ): () => void;

  /** Compute safety status for a location given current strikes */
  getSafetyStatus(
    location: LatLng,
    strikes: LightningStrike[],
    config: AlertConfig,
    feedMeta?: LightningFeedMeta | null,
  ): SafetyStatus;

  /** Compute the closest incoming thunder ETA entries, sorted by ETA ascending */
  getThunderETAs(location: LatLng, strikes: LightningStrike[]): ThunderETAEntry[];
}
