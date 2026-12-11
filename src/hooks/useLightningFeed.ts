import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AlertConfig,
  FeedStatus,
  LightningFeedMeta,
  LightningStrike,
  MonitoredLocation,
  SafetyStatus,
  ThunderETAEntry,
} from '@/services/lightning/types';
import {
  ALL_CLEAR_WINDOW_MS,
  DEFAULT_LOCATION,
  hasRealLocation,
  lightningService,
} from '@/services/lightning/lightningService';
import { haversineKm } from '@/services/lightning/geo';
import type { MapBounds } from '@/services/lightning/types';

const QUERY_WINDOW_MINUTES = 30;
const QUERY_LAT_SPAN = 0.8;
const QUERY_LNG_SPAN = 1.1;
const INITIAL_FETCH_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000];

const ALERT_CONFIG_STORAGE_KEY = 'strikewise:alert-config';

export const DEFAULT_CONFIG: AlertConfig = {
  dangerRadiusKm: 8,
  warningRadiusKm: 16,
  cautionRadiusKm: 25,
  soundEnabled: true,
  vibrationEnabled: true,
  repeatIntervalSec: 120,
  notificationsEnabled: true,
  alertMinLevel: 'warning',
  allClearAlertEnabled: true,
  alertsEnabled: false,
  monitored: DEFAULT_LOCATION,
};

type SavedAlertConfig = Omit<AlertConfig, 'monitored'>;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Keeps the three rings in order: danger < warning < caution. */
export function normalizeRadii<T extends Pick<AlertConfig, 'dangerRadiusKm' | 'warningRadiusKm' | 'cautionRadiusKm'>>(cfg: T): T {
  const danger = clampNumber(cfg.dangerRadiusKm, 2, 20, DEFAULT_CONFIG.dangerRadiusKm);
  const warning = Math.max(danger + 1, clampNumber(cfg.warningRadiusKm, 3, 40, DEFAULT_CONFIG.warningRadiusKm));
  const caution = Math.max(warning + 1, clampNumber(cfg.cautionRadiusKm, 4, 80, DEFAULT_CONFIG.cautionRadiusKm));
  return { ...cfg, dangerRadiusKm: danger, warningRadiusKm: warning, cautionRadiusKm: caution };
}

export function loadSavedAlertConfig(): AlertConfig {
  if (typeof window === 'undefined') return DEFAULT_CONFIG;
  try {
    const raw = window.localStorage.getItem(ALERT_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const saved = JSON.parse(raw) as Partial<SavedAlertConfig>;
    const level = saved.alertMinLevel;
    return normalizeRadii({
      ...DEFAULT_CONFIG,
      dangerRadiusKm: clampNumber(saved.dangerRadiusKm, 2, 20, DEFAULT_CONFIG.dangerRadiusKm),
      warningRadiusKm: clampNumber(saved.warningRadiusKm, 3, 40, DEFAULT_CONFIG.warningRadiusKm),
      cautionRadiusKm: clampNumber(saved.cautionRadiusKm, 4, 80, DEFAULT_CONFIG.cautionRadiusKm),
      soundEnabled: typeof saved.soundEnabled === 'boolean' ? saved.soundEnabled : DEFAULT_CONFIG.soundEnabled,
      vibrationEnabled: typeof saved.vibrationEnabled === 'boolean' ? saved.vibrationEnabled : DEFAULT_CONFIG.vibrationEnabled,
      repeatIntervalSec: clampNumber(saved.repeatIntervalSec, 0, 600, DEFAULT_CONFIG.repeatIntervalSec),
      notificationsEnabled: typeof saved.notificationsEnabled === 'boolean' ? saved.notificationsEnabled : DEFAULT_CONFIG.notificationsEnabled,
      alertMinLevel: level === 'caution' || level === 'warning' || level === 'danger' ? level : DEFAULT_CONFIG.alertMinLevel,
      allClearAlertEnabled: typeof saved.allClearAlertEnabled === 'boolean' ? saved.allClearAlertEnabled : DEFAULT_CONFIG.allClearAlertEnabled,
      alertsEnabled: saved.alertsEnabled === true,
    });
  } catch {
    return DEFAULT_CONFIG;
  }
}

function persistAlertConfig(cfg: AlertConfig) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { monitored: _monitored, ...rest } = cfg;
    window.localStorage.setItem(ALERT_CONFIG_STORAGE_KEY, JSON.stringify(rest));
  } catch {
    // Storage unavailable: settings last for this visit only.
  }
}

export interface LightningFeedState {
  strikes: LightningStrike[];
  safetyStatus: SafetyStatus;
  thunderETAs: ThunderETAEntry[];
  alertConfig: AlertConfig;
  newestStrikeId: string | null;
  isLive: boolean;
  feedStatus: FeedStatus;
  feedMessage: string;
  feedMeta: LightningFeedMeta | null;
  setAlertConfig: (cfg: AlertConfig) => void;
  setMonitoredLocation: (location: MonitoredLocation) => void;
}

/** Returns the haversine distance from the monitored location to a strike */
export function strikeDistanceKm(strike: LightningStrike, config: AlertConfig): number {
  return haversineKm(
    config.monitored.lat,
    config.monitored.lng,
    strike.lat,
    strike.lng,
  );
}

function getBoundsForLocation(location: MonitoredLocation): MapBounds {
  return {
    northEast: { lat: location.lat + QUERY_LAT_SPAN, lng: location.lng + QUERY_LNG_SPAN },
    southWest: { lat: location.lat - QUERY_LAT_SPAN, lng: location.lng - QUERY_LNG_SPAN },
  };
}

function formatProviderLabel(meta: LightningFeedMeta | null): string | null {
  if (!meta?.provider) return null;
  return meta.provider.charAt(0).toUpperCase() + meta.provider.slice(1);
}

function buildFeedMessage(meta: LightningFeedMeta | null, queryWindowMinutes: number): string {
  const providerLabel = formatProviderLabel(meta);
  const prefix = providerLabel ? `${providerLabel} · ` : '';

  if (!meta) {
    return 'Live lightning feed';
  }

  if (meta.resultState === 'stale' && meta.freshnessSeconds !== null && meta.freshnessSeconds !== undefined) {
    return `${prefix}Feed delayed by ${Math.ceil(meta.freshnessSeconds / 60)} min`;
  }

  if (meta.resultState === 'empty') {
    if (meta.simulated) {
      return `${prefix}No nearby modeled lightning in the last ${queryWindowMinutes} min`;
    }
    if (meta.providerStatus === 'degraded') {
      return `${prefix}Limited live coverage right now; no nearby strikes in ${queryWindowMinutes} min`;
    }
    return `${prefix}No nearby strikes in the last ${queryWindowMinutes} min`;
  }

  if (meta.cached) {
    return `${prefix}cached ${meta.cacheAgeSeconds ?? 0}s ago`;
  }

  if (meta.simulated) {
    return `${prefix}Modeled lightning estimate`;
  }

  if (meta.providerStatus === 'degraded') {
    return `${prefix}Live feed in degraded mode`;
  }

  return `${prefix}Live feed`;
}

function deriveFeedStatus(meta: LightningFeedMeta | null): FeedStatus {
  if (!meta) {
    return 'connecting';
  }

  if (meta.provider === 'error' || meta.providerStatus === 'degraded'
      || meta.cached || meta.resultState === 'stale' || meta.simulated) {
    return 'unavailable';
  }

  return 'live';
}

export function useLightningFeed(): LightningFeedState {
  const [strikes, setStrikes] = useState<LightningStrike[]>([]);
  const [alertConfig, setAlertConfigState] = useState<AlertConfig>(() => loadSavedAlertConfig());
  const [newestStrikeId, setNewestStrikeId] = useState<string | null>(null);
  const [isLive, setIsLive] = useState(false);
  const [feedMeta, setFeedMeta] = useState<LightningFeedMeta | null>(null);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('connecting');
  const [feedMessage, setFeedMessage] = useState('Connecting to live lightning feed');
  const monitored = alertConfig.monitored;

  // Connect to the live feed for the monitored location.
  useEffect(() => {
    let cancelled = false;
    let unsub = () => {};
    const bounds = getBoundsForLocation(monitored);

    setNewestStrikeId(null);
    setIsLive(false);
    setFeedMeta(null);
    setFeedStatus('connecting');
    setFeedMessage('Connecting to live lightning feed');

    if (!hasRealLocation(monitored)) {
      // Nothing to watch until the user picks a place.
      setStrikes([]);
      setFeedMessage('Choose a location to start');
      return () => {
        cancelled = true;
      };
    }

    if (lightningService.setMonitoredPoint) {
      void lightningService.setMonitoredPoint({
        lat: monitored.lat,
        lng: monitored.lng,
      });
    }

    const handleLiveStrike = (strike: LightningStrike) => {
      const currentMeta = lightningService.getLatestMeta();
      setFeedMeta(currentMeta);
      const nextStatus = deriveFeedStatus(currentMeta);
      setIsLive(nextStatus === 'live');
      setFeedStatus(nextStatus);
      setFeedMessage(buildFeedMessage(currentMeta, QUERY_WINDOW_MINUTES));

      setStrikes((prev) => {
        if (prev.some((existing) => existing.id === strike.id)) {
          return prev;
        }

        const cutoff = Date.now() - ALL_CLEAR_WINDOW_MS;
        const pruned = prev.filter((s) => s.timestamp > cutoff);
        return [...pruned, strike];
      });
      setNewestStrikeId(strike.id);
    };

    // Subscribe independently of the initial request so a transient startup
    // failure cannot leave the feed disconnected until the location changes.
    unsub = lightningService.subscribeToLiveStrikes(bounds, QUERY_WINDOW_MINUTES, handleLiveStrike, (meta) => {
      if (cancelled) return;
      setFeedMeta(meta);
      const nextStatus = meta ? deriveFeedStatus(meta) : 'unavailable';
      setIsLive(nextStatus === 'live');
      setFeedStatus(nextStatus);
      setFeedMessage(meta ? buildFeedMessage(meta, QUERY_WINDOW_MINUTES) : 'Lightning data unavailable; retrying');
    });

    const loadInitialStrikes = async () => {
      let attempt = 0;
      while (!cancelled) {
        try {
          const initial = await lightningService.getRecentStrikes(bounds, QUERY_WINDOW_MINUTES);
          if (cancelled) return;

          setStrikes(initial);
          const latestMeta = lightningService.getLatestMeta();
          setFeedMeta(latestMeta);
          const nextStatus = deriveFeedStatus(latestMeta);
          setIsLive(nextStatus === 'live');
          setFeedStatus(nextStatus);
          setFeedMessage(buildFeedMessage(latestMeta, QUERY_WINDOW_MINUTES));
          return;
        } catch {
          if (cancelled) return;

          setIsLive(false);
          setFeedMeta(null);
          setFeedStatus('connecting');
          setFeedMessage(
            attempt === 0
              ? 'Reconnecting to live lightning feed'
              : 'Retrying live lightning feed',
          );
          const delay = INITIAL_FETCH_RETRY_DELAYS_MS[Math.min(attempt, INITIAL_FETCH_RETRY_DELAYS_MS.length - 1)];
          attempt++;
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, delay);
          });
        }
      }
    };

    void loadInitialStrikes();

    return () => {
      cancelled = true;
      unsub();
    };
  }, [monitored]);

  const setAlertConfig = useCallback((cfg: AlertConfig) => {
    const next = normalizeRadii(cfg);
    persistAlertConfig(next);
    setAlertConfigState(next);
  }, []);

  const setMonitoredLocation = useCallback((location: MonitoredLocation) => {
    setAlertConfigState((prev) => ({
      ...prev,
      monitored: location,
    }));
  }, []);

  const location = useMemo(
    () => ({ lat: alertConfig.monitored.lat, lng: alertConfig.monitored.lng }),
    [alertConfig.monitored.lat, alertConfig.monitored.lng],
  );

  const safetyStatus = useMemo(
    () => lightningService.getSafetyStatus(location, strikes, alertConfig, feedMeta),
    [location, strikes, alertConfig, feedMeta],
  );

  const thunderETAs = useMemo(
    () => lightningService.getThunderETAs(location, strikes),
    [location, strikes],
  );

  return {
    strikes,
    safetyStatus,
    thunderETAs,
    alertConfig,
    newestStrikeId,
    isLive,
    feedStatus,
    feedMessage,
    feedMeta,
    setAlertConfig,
    setMonitoredLocation,
  };
}
