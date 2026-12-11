import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useLightningFeed } from '@/hooks/useLightningFeed';
import { useSelectedLocation } from '@/hooks/useSelectedLocation';
import { useNwsAlerts } from '@/hooks/useNwsAlerts';
import { useLightningAlerts, buildAlertMessage, deliverAlert } from '@/hooks/useLightningAlerts';
import { LightningMap } from '@/components/map/LightningMap';
import { MapStrikeInspector } from '@/components/map/MapStrikeInspector';
import { ThunderETAPanel } from '@/components/panels/ThunderETAPanel';
import { SafetyRadiusPanel } from '@/components/panels/SafetyRadiusPanel';
import { StrikeStatsPanel } from '@/components/panels/StrikeStatsPanel';
import { SafetyHeroCard } from '@/components/panels/SafetyHeroCard';
import { Header } from '@/components/layout/Header';
import { SettingsSheet, type SettingsSection } from '@/components/settings/SettingsSheet';
import { ChevronDownIcon } from '@/components/ui/Icons';
import { usePreferences } from '@/services/settings/preferences';
import { formatDistance, type DistanceUnit } from '@/services/lightning/units';
import { playTone, requestNotificationPermission, unlockAudio } from '@/services/alerts/alertPlayer';
import type { AlertConfig, LightningFeedMeta, LightningStrike, MonitoredLocation, SafetyStatus } from '@/services/lightning/types';
import type { NwsAlert } from '@/hooks/useNwsAlerts';

const MAX_DANGER_RADIUS_KM = 20;
const MAX_WARNING_RADIUS_KM = 40;
const MAX_CAUTION_RADIUS_KM = 80;

function formatCoordinate(value: number, positiveLabel: string, negativeLabel: string) {
  const abs = Math.abs(value).toFixed(4);
  return `${abs}°${value >= 0 ? positiveLabel : negativeLabel}`;
}

function formatProviderName(provider?: string) {
  if (!provider || provider.length === 0) {
    return 'unknown';
  }
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

const SAFETY_LEVEL_RANK: Record<SafetyStatus['level'], number> = {
  safe: 0,
  caution: 1,
  warning: 2,
  danger: 3,
};

function levelColor(level: SafetyStatus['level']) {
  if (level === 'danger') return '#ff3333';
  if (level === 'warning') return '#ff8800';
  if (level === 'caution') return '#ffe033';
  return '#00e676';
}

function minimumLevelFromNwsAlerts(alerts: NwsAlert[]): SafetyStatus['level'] {
  let minimumLevel: SafetyStatus['level'] = 'safe';

  for (const alert of alerts) {
    const event = alert.event.toLowerCase();
    const severity = alert.severity.toLowerCase();

    if (event.includes('tornado warning')) {
      return 'danger';
    }

    if (event.includes('severe thunderstorm warning') || event.includes('flash flood warning')) {
      minimumLevel = SAFETY_LEVEL_RANK.warning > SAFETY_LEVEL_RANK[minimumLevel] ? 'warning' : minimumLevel;
      continue;
    }

    if (
      event.includes('severe thunderstorm watch') ||
      event.includes('tornado watch') ||
      severity === 'extreme' ||
      severity === 'severe'
    ) {
      minimumLevel = SAFETY_LEVEL_RANK.caution > SAFETY_LEVEL_RANK[minimumLevel] ? 'caution' : minimumLevel;
    }
  }

  return minimumLevel;
}

function applyRegionalOverride(status: SafetyStatus, alerts: NwsAlert[]): SafetyStatus {
  const minLevel = minimumLevelFromNwsAlerts(alerts);
  if (SAFETY_LEVEL_RANK[minLevel] <= SAFETY_LEVEL_RANK[status.level]) {
    return status;
  }

  const recommendation = minLevel === 'danger'
    ? 'Tornado warning in the region. Move to sturdy shelter immediately.'
    : minLevel === 'warning'
      ? 'Regional severe warning active. Treat conditions as dangerous and stay indoors.'
      : 'Regional severe watch active. Keep shelter ready and avoid outdoor exposure.';

  return {
    ...status,
    level: minLevel,
    recommendation,
    colorHex: levelColor(minLevel),
  };
}

function deriveRiskDriver(
  baseStatus: SafetyStatus,
  effectiveStatus: SafetyStatus,
  alerts: NwsAlert[],
): string {
  const regionalEscalation = minimumLevelFromNwsAlerts(alerts);
  if (SAFETY_LEVEL_RANK[regionalEscalation] > SAFETY_LEVEL_RANK[baseStatus.level]) {
    return 'Regional NWS severe alert';
  }

  if (effectiveStatus.strikeCountLast10min > 0 || effectiveStatus.closestStrikeKm < 999) {
    return 'Nearby strike telemetry';
  }

  return 'No nearby strikes detected';
}

function expandRadiusConfig(config: AlertConfig): AlertConfig {
  const danger = Math.min(MAX_DANGER_RADIUS_KM, config.dangerRadiusKm + 2);
  const warning = Math.max(danger + 1, Math.min(MAX_WARNING_RADIUS_KM, config.warningRadiusKm + 4));
  const caution = Math.max(warning + 1, Math.min(MAX_CAUTION_RADIUS_KM, config.cautionRadiusKm + 8));

  return {
    ...config,
    dangerRadiusKm: danger,
    warningRadiusKm: warning,
    cautionRadiusKm: caution,
  };
}

function technicalNotes(feedMeta: LightningFeedMeta | null): string[] {
  const notes: string[] = [];
  if (feedMeta?.provider === 'error') {
    notes.push('No lightning provider is answering right now.');
    return notes;
  }
  if (feedMeta?.simulated && feedMeta.provider !== 'mock') {
    notes.push('Live strikes are unavailable. Dots on the map are estimates, not real strikes.');
  }
  if (feedMeta?.provider === 'noaa-glm') {
    notes.push(feedMeta.observedThrough
      ? 'Using NOAA satellite backup: recent flashes only, no ground-strike detail.'
      : 'Main feed is down and there is no fresh NOAA satellite data either.');
  } else if (feedMeta?.providerStatus === 'degraded') {
    notes.push('Main live provider is degraded; a backup source is in use.');
  }
  if (feedMeta?.cached) {
    notes.push(`Showing saved data from ${feedMeta.cacheAgeSeconds ?? 0}s ago.`);
  }
  return notes;
}

function TechnicalDetails({
  feedMeta,
  feedMessage,
  monitored,
  riskDriver,
  unit,
}: {
  feedMeta: LightningFeedMeta | null;
  feedMessage: string;
  monitored: MonitoredLocation;
  riskDriver: string;
  unit: DistanceUnit;
}) {
  const notes = technicalNotes(feedMeta);
  const rows: Array<[string, string]> = [
    ['Provider', formatProviderName(feedMeta?.provider)],
    ['Feed', feedMessage],
    ['Closest strike (server)', feedMeta?.closestStrikeKm != null ? formatDistance(feedMeta.closestStrikeKm, unit) : 'none'],
    ['Status based on', riskDriver],
    ['Watching', `${formatCoordinate(monitored.lat, 'N', 'S')} ${formatCoordinate(monitored.lng, 'E', 'W')}`],
  ];
  return (
    <div className="space-y-2 rounded-xl border border-storm-700 bg-storm-900/50 p-3 text-xs">
      <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 font-mono">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-storm-500">{label}</dt>
            <dd className="min-w-0 break-words text-right text-storm-200">{value}</dd>
          </div>
        ))}
      </dl>
      {notes.map((note) => (
        <p key={note} className="text-strike-caution">{note}</p>
      ))}
    </div>
  );
}

function AreaRiskBanner({ status, unit }: { status: SafetyStatus; unit: DistanceUnit }) {
  if (status.level !== 'warning' && status.level !== 'danger') {
    return null;
  }

  const isDanger = status.level === 'danger';
  const title = isDanger ? 'Take Cover Now' : 'Lightning In Your Area';
  const subtitle = isDanger
    ? 'Immediate threat nearby. Move indoors and away from windows.'
    : 'Dangerous lightning activity is close. Go indoors now.';
  const distanceLabel = status.closestStrikeKm >= 999 ? 'Unknown' : formatDistance(status.closestStrikeKm, unit);

  return (
    <div className="pointer-events-none px-3 pt-3">
      <div className={`rounded-xl border px-4 py-3 shadow-danger backdrop-blur-sm ${isDanger ? 'bg-red-950/90 border-red-400 text-red-100' : 'bg-yellow-300/95 border-yellow-100 text-zinc-950'}`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-[0.18em] font-bold">
              {title}
            </div>
            <div className="mt-1 text-sm font-display leading-tight">
              {subtitle}
            </div>
          </div>
          <div className="text-right">
            <div className={`text-[10px] font-mono uppercase tracking-widest ${isDanger ? 'opacity-80' : 'text-zinc-700'}`}>closest</div>
            <div className="text-lg font-display font-bold tabular-nums">{distanceLabel}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── NWS Alert Banner ─────────────────────────────────────────────
function NwsAlertBanner({ headline, severity, event, onDismiss }: {
  headline: string;
  severity: string;
  event: string;
  onDismiss: () => void;
}) {
  const isTornado = event.toLowerCase().includes('tornado');
  const isWarning = severity === 'Extreme' || severity === 'Severe' || event.toLowerCase().includes('warning');

  return (
    <div
      role="alert"
      className={`relative flex items-start gap-3 px-4 py-3 text-sm font-mono border-b ${
        isTornado
          ? 'bg-red-950/80 border-red-500 text-red-100'
          : isWarning
          ? 'bg-orange-950/80 border-orange-500 text-orange-100'
          : 'bg-yellow-950/80 border-yellow-600 text-yellow-100'
      }`}
    >
      <span className={`mt-0.5 w-2 h-2 rounded-full flex-shrink-0 animate-pulse ${
        isTornado ? 'bg-red-400' : isWarning ? 'bg-orange-400' : 'bg-yellow-400'
      }`} />
      <div className="flex-1 min-w-0">
        <span className={`uppercase tracking-widest text-[10px] font-bold mr-2 ${
          isTornado ? 'text-red-400' : isWarning ? 'text-orange-400' : 'text-yellow-400'
        }`}>
          {event}
        </span>
        <span className="text-[11px] leading-snug">{headline}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss alert"
        className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md text-storm-400 hover:text-storm-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500 transition-colors text-base leading-none"
      >
        ×
      </button>
    </div>
  );
}

// ── Collapsible section wrapper ───────────────────────────────────
function CollapsibleSection({
  title,
  icon,
  children,
  defaultOpen = true,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const sectionId = useId();

  return (
    <div>
      <button
        type="button"
        className="w-full flex items-center justify-between px-1 py-2 text-left group focus:outline-none"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={sectionId}
      >
        <span className="flex items-center gap-2 text-[10px] uppercase tracking-widest font-mono text-storm-400 group-hover:text-storm-200 transition-colors">
          {icon}
          {title}
        </span>
        <ChevronDownIcon
          className={`w-3.5 h-3.5 text-storm-500 transition-transform duration-200 ${open ? '' : '-rotate-90'}`}
        />
      </button>
      {open && <div id={sectionId} className="space-y-3">{children}</div>}
    </div>
  );
}

// ── Dashboard Page ────────────────────────────────────────────────
export default function DashboardPage() {
  const {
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
  } = useLightningFeed();

  const { preferences, updatePreferences } = usePreferences();
  const unit = preferences.units;
  const { location, hasLocation, gpsLoading, gpsError, requestGPS, setManualLocation, selectPlace } = useSelectedLocation();
  const [selectedStrikeId, setSelectedStrikeId] = useState<string | null>(null);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<string>>(() => new Set());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const showMore = preferences.showMoreDetails;

  const nwsAlerts = useNwsAlerts(location);
  const regionalAlerts = useMemo(() => (hasLocation ? nwsAlerts.alerts : []), [hasLocation, nwsAlerts.alerts]);
  const visibleAlerts = regionalAlerts.filter((a) => !dismissedAlertIds.has(a.id));
  const regionalAlertText = nwsAlerts.active && regionalAlerts.length > 0
    ? regionalAlerts
      .slice(0, 2)
      .map((alert) => alert.event)
      .join(' · ')
    : null;

  useEffect(() => {
    setMonitoredLocation(location);
  }, [location, setMonitoredLocation]);

  useEffect(() => {
    // Location changes imply a different regional context, so clear dismissed alert state.
    setDismissedAlertIds(new Set());
  }, [location.id]);

  useEffect(() => {
    // Drop dismissed IDs that are no longer present in current alerts to avoid stale suppression.
    const currentIds = new Set(nwsAlerts.alerts.map((alert) => alert.id));
    setDismissedAlertIds((prev) => {
      const next = new Set([...prev].filter((id) => currentIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [nwsAlerts.alerts]);

  useEffect(() => {
    if (selectedStrikeId && !strikes.some((strike) => strike.id === selectedStrikeId)) {
      setSelectedStrikeId(null);
    }
  }, [selectedStrikeId, strikes]);

  // Browsers block sound until the user taps the page. Unlock on the first tap of
  // each visit so alerts that were turned on earlier can make sound again.
  useEffect(() => {
    if (!alertConfig.alertsEnabled) return;
    const unlock = () => { void unlockAudio(); };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [alertConfig.alertsEnabled]);

  const selectedStrike = useMemo<LightningStrike | null>(
    () => strikes.find((strike) => strike.id === selectedStrikeId) ?? null,
    [selectedStrikeId, strikes],
  );

  const effectiveSafetyStatus = useMemo(
    () => applyRegionalOverride(safetyStatus, regionalAlerts),
    [safetyStatus, regionalAlerts],
  );

  const riskDriver = useMemo(
    () => deriveRiskDriver(safetyStatus, effectiveSafetyStatus, regionalAlerts),
    [safetyStatus, effectiveSafetyStatus, regionalAlerts],
  );

  useLightningAlerts({
    status: effectiveSafetyStatus,
    config: alertConfig,
    unit,
    placeLabel: location.label,
    active: hasLocation && feedStatus !== 'connecting',
  });

  const canExpandRadius = alertConfig.cautionRadiusKm < MAX_CAUTION_RADIUS_KM;
  const handleExpandRadius = () => {
    setAlertConfig(expandRadiusConfig(alertConfig));
  };

  const openSettings = useCallback((section: SettingsSection | null = null) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const turnOnAlerts = useCallback(async () => {
    await unlockAudio();
    const permission = alertConfig.notificationsEnabled ? await requestNotificationPermission() : 'default';
    setAlertConfig({
      ...alertConfig,
      alertsEnabled: true,
      notificationsEnabled: permission === 'granted',
    });
    playTone('test');
  }, [alertConfig, setAlertConfig]);

  const testAlert = useCallback(() => {
    void unlockAudio().then(() => {
      const sample: SafetyStatus = {
        ...effectiveSafetyStatus,
        level: 'warning',
        closestStrikeKm: alertConfig.warningRadiusKm * 0.8,
        recommendation: 'This is a test. No action needed.',
        dataLimited: false,
      };
      deliverAlert(buildAlertMessage(sample, unit, location.label), alertConfig);
    });
  }, [alertConfig, effectiveSafetyStatus, location.label, unit]);

  const handleSelectPlace = useCallback((place: MonitoredLocation) => {
    selectPlace(place);
    setSettingsOpen(false);
  }, [selectPlace]);

  const isInitialLoading = hasLocation && feedStatus === 'connecting' && strikes.length === 0;

  const heroCard = (
    <SafetyHeroCard
      status={effectiveSafetyStatus}
      hasLocation={hasLocation}
      placeLabel={location.label}
      feedStatus={feedStatus}
      feedMeta={feedMeta}
      cautionRadiusKm={alertConfig.cautionRadiusKm}
      alertsEnabled={alertConfig.alertsEnabled}
      onTurnOnAlerts={() => { void turnOnAlerts(); }}
      onChooseLocation={() => openSettings('places')}
    />
  );

  const technicalDetails = (
    <TechnicalDetails
      feedMeta={feedMeta}
      feedMessage={feedMessage}
      monitored={alertConfig.monitored}
      riskDriver={riskDriver}
      unit={unit}
    />
  );

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-storm-950">
      <Header
        placeLabel={location.label}
        hasLocation={hasLocation}
        onOpenPlaces={() => openSettings('places')}
        onOpenSettings={() => openSettings(null)}
      />

      {/* NWS government alert banners */}
      {visibleAlerts.map((alert) => (
        <NwsAlertBanner
          key={alert.id}
          headline={alert.headline}
          severity={alert.severity}
          event={alert.event}
          onDismiss={() => setDismissedAlertIds((prev) => new Set([...prev, alert.id]))}
        />
      ))}

      {/* Main layout: map + sidebar panels */}
      <div className="flex flex-1 flex-col bg-storm-950 lg:min-h-0 lg:flex-row lg:overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          <div className="hidden lg:block">
            <AreaRiskBanner status={effectiveSafetyStatus} unit={unit} />
          </div>

          <div className={`relative max-w-full flex-shrink-0 bg-storm-950 lg:h-auto lg:min-h-0 lg:flex-1 ${
            showMore ? 'h-[44vh] min-h-[18rem]' : 'h-[52vh] min-h-[20rem]'
          }`}>
            <LightningMap
              strikes={strikes}
              monitored={alertConfig.monitored}
              alertConfig={alertConfig}
              newestStrikeId={newestStrikeId}
              selectedStrikeId={selectedStrikeId}
              onSelectStrike={(strike) => setSelectedStrikeId(strike.id)}
              onMoveMonitoredLocation={({ lat, lng }) => {
                setManualLocation(lat, lng, 'Pinned spot');
              }}
            />

            {!hasLocation && (
              <div className="absolute inset-0 z-[1010] flex items-center justify-center bg-storm-950/70 px-4 backdrop-blur-[2px]">
                <div className="w-full max-w-sm rounded-2xl border border-storm-600 bg-storm-950/95 p-4 text-center shadow-card">
                  <p className="font-display text-lg font-bold text-storm-50">Where should I watch?</p>
                  <p className="mt-1 text-sm text-storm-300">
                    {gpsError ? `${gpsError}. ` : ''}Share your location, search a city, or tap the map.
                  </p>
                  <div className="mt-3 flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={requestGPS}
                      disabled={gpsLoading}
                      className="min-h-11 rounded-xl bg-bolt-500 px-4 text-sm font-semibold text-storm-950 disabled:opacity-60"
                    >
                      {gpsLoading ? 'Finding you…' : 'Use my location'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openSettings('places')}
                      className="min-h-11 rounded-xl border border-storm-600 px-4 text-sm text-storm-100"
                    >
                      Search a city
                    </button>
                  </div>
                </div>
              </div>
            )}

            {isInitialLoading && (
              <div className="pointer-events-none absolute inset-0 z-[1010] flex items-end justify-center bg-gradient-to-t from-storm-950 via-storm-950/80 to-transparent px-4 pb-5">
                <div className="w-full max-w-md rounded-2xl border border-storm-600 bg-storm-950/95 p-4 shadow-card backdrop-blur-sm">
                  <div className="h-3 w-24 rounded bg-storm-700/80 animate-pulse" />
                  <div className="mt-3 space-y-2">
                    <div className="h-3 w-full rounded bg-storm-700/70 animate-pulse" />
                    <div className="h-3 w-5/6 rounded bg-storm-700/70 animate-pulse" />
                  </div>
                </div>
              </div>
            )}

            {hasLocation && (
              <div className="pointer-events-none absolute left-3 top-3 z-[1000] hidden max-w-[calc(100vw-1.5rem)] rounded-xl border border-storm-600 px-3 py-2 shadow-card glass-card sm:block">
                <div className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-storm-300">
                  <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-plasma-500" /> your spot</span>
                  <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#ff3333]" /> new strike</span>
                  <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#8aa0c8]" /> older strike</span>
                  <span className="flex items-center gap-1"><span className="h-0.5 w-3 bg-[#ff9f43]" /> storm path</span>
                </div>
              </div>
            )}

            <div className="pointer-events-none absolute bottom-3 left-3 z-[1000] hidden max-w-[calc(50vw-1.5rem)] text-[10px] text-storm-500 [text-shadow:0_1px_10px_rgba(0,0,0,0.9)] sm:block">
              Preview · Not for safety-critical decisions
            </div>
          </div>

          {/* Phone layout: safety card first, the rest behind "More details" */}
          <div className="sticky bottom-0 z-30 flex flex-col gap-3 rounded-t-3xl border-t border-storm-700 bg-storm-950/98 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 shadow-[0_-12px_40px_rgba(0,0,0,0.45)] backdrop-blur-lg lg:hidden">
            {heroCard}

            {hasLocation && (
              <button
                type="button"
                onClick={() => updatePreferences({ showMoreDetails: !showMore })}
                aria-expanded={showMore}
                className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-storm-700 text-sm text-storm-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
              >
                {showMore ? 'Fewer details' : 'More details'}
                <ChevronDownIcon className={`h-4 w-4 transition-transform ${showMore ? 'rotate-180' : ''}`} />
              </button>
            )}

            {hasLocation && showMore && (
              <>
                <MapStrikeInspector
                  strike={selectedStrike}
                  monitored={alertConfig.monitored}
                  onClose={() => setSelectedStrikeId(null)}
                />
                <ThunderETAPanel etas={thunderETAs} dataLimited={effectiveSafetyStatus.dataLimited} />
                <SafetyRadiusPanel
                  status={effectiveSafetyStatus}
                  alertConfig={alertConfig}
                  regionalAlertText={regionalAlertText}
                  riskDriver={preferences.showTechnicalDetails ? riskDriver : null}
                />
                <StrikeStatsPanel
                  strikes={strikes}
                  isLive={isLive}
                  feedStatus={feedStatus}
                  feedMeta={feedMeta}
                  onExpandRadius={handleExpandRadius}
                  canExpandRadius={canExpandRadius}
                />
                {preferences.showTechnicalDetails && technicalDetails}
              </>
            )}
          </div>
        </div>

        <aside className="hidden flex-shrink-0 overflow-y-auto border-storm-700 bg-storm-950 p-3 lg:block lg:w-80 lg:border-l xl:w-96">
          <div className="space-y-4">
            {heroCard}

            {hasLocation && (
              <>
                <MapStrikeInspector
                  strike={selectedStrike}
                  monitored={alertConfig.monitored}
                  onClose={() => setSelectedStrikeId(null)}
                />

                <CollapsibleSection title="Safety rings" defaultOpen>
                  <SafetyRadiusPanel
                    status={effectiveSafetyStatus}
                    alertConfig={alertConfig}
                    regionalAlertText={regionalAlertText}
                    riskDriver={preferences.showTechnicalDetails ? riskDriver : null}
                  />
                </CollapsibleSection>

                <CollapsibleSection title="Thunder ETA" defaultOpen>
                  <ThunderETAPanel etas={thunderETAs} dataLimited={effectiveSafetyStatus.dataLimited} />
                </CollapsibleSection>

                <CollapsibleSection title="Strike feed" defaultOpen={false}>
                  <StrikeStatsPanel
                    strikes={strikes}
                    isLive={isLive}
                    feedStatus={feedStatus}
                    feedMeta={feedMeta}
                    onExpandRadius={handleExpandRadius}
                    canExpandRadius={canExpandRadius}
                  />
                </CollapsibleSection>

                {preferences.showTechnicalDetails && (
                  <CollapsibleSection title="Technical details" defaultOpen>
                    {technicalDetails}
                  </CollapsibleSection>
                )}
              </>
            )}
          </div>
        </aside>
      </div>

      <SettingsSheet
        open={settingsOpen}
        focusSection={settingsSection}
        onClose={closeSettings}
        config={alertConfig}
        onChangeConfig={setAlertConfig}
        onTurnOnAlerts={turnOnAlerts}
        onTestAlert={testAlert}
        location={location}
        hasLocation={hasLocation}
        onSelectPlace={handleSelectPlace}
        onUseGps={requestGPS}
        gpsLoading={gpsLoading}
        gpsError={gpsError}
        technicalDetails={technicalDetails}
      />
    </div>
  );
}
