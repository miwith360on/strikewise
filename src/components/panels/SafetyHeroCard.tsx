import type { FeedStatus, LightningFeedMeta, SafetyStatus } from '@/services/lightning/types';
import { formatDistance, formatRadius } from '@/services/lightning/units';
import { useUnits } from '@/services/settings/preferences';
import { BellIcon } from '@/components/ui/Icons';

interface SafetyHeroCardProps {
  status: SafetyStatus;
  hasLocation: boolean;
  placeLabel: string;
  feedStatus: FeedStatus;
  feedMeta: LightningFeedMeta | null;
  cautionRadiusKm: number;
  alertsEnabled: boolean;
  onTurnOnAlerts: () => void;
  onChooseLocation: () => void;
}

const LEVEL_STYLE = {
  safe: { box: 'border-strike-safe/40 bg-strike-safe/10', title: 'text-strike-safe', dot: 'bg-strike-safe' },
  caution: { box: 'border-strike-caution/50 bg-strike-caution/10', title: 'text-strike-caution', dot: 'bg-strike-caution' },
  warning: { box: 'border-strike-warning/60 bg-strike-warning/15', title: 'text-strike-warning', dot: 'bg-strike-warning' },
  danger: { box: 'border-strike-danger/70 bg-strike-danger/20', title: 'text-strike-danger', dot: 'bg-strike-danger' },
} as const;

function headline(status: SafetyStatus): string {
  if (status.dataLimited) return 'Lightning data is down';
  if (status.level === 'danger') return 'Take cover now';
  if (status.level === 'warning') return 'Go inside now';
  if (status.level === 'caution') {
    return status.allClearMinutesRemaining > 0 ? 'Wait before going out' : 'Lightning nearby';
  }
  return 'No lightning nearby';
}

function feedLine(feedStatus: FeedStatus, feedMeta: LightningFeedMeta | null): { text: string; live: boolean } {
  if (feedStatus === 'connecting') return { text: 'Connecting to live data…', live: false };
  const provider = (feedMeta?.provider ?? '').toLowerCase();
  if (provider === 'error') return { text: 'No live data right now', live: false };
  if (provider.includes('glm') || provider.includes('noaa')) return { text: 'Backup satellite data, less detail', live: false };
  if (feedMeta?.resultState === 'stale') return { text: 'Live data is running late', live: false };
  if (feedStatus === 'unavailable') return { text: 'Live data is limited right now', live: false };
  return { text: 'Live', live: true };
}

export function SafetyHeroCard({
  status,
  hasLocation,
  placeLabel,
  feedStatus,
  feedMeta,
  cautionRadiusKm,
  alertsEnabled,
  onTurnOnAlerts,
  onChooseLocation,
}: SafetyHeroCardProps) {
  const unit = useUnits();

  if (!hasLocation) {
    return (
      <section className="rounded-2xl border border-storm-600 bg-storm-900/70 p-4">
        <h2 className="font-display text-xl font-bold text-storm-50">Where should I watch?</h2>
        <p className="mt-1 text-sm text-storm-300">
          Share your location or search for a city to see lightning near you.
        </p>
        <button
          type="button"
          onClick={onChooseLocation}
          className="mt-3 min-h-11 w-full rounded-xl bg-bolt-500 px-4 text-sm font-semibold text-storm-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          Choose a location
        </button>
      </section>
    );
  }

  const style = status.dataLimited ? LEVEL_STYLE.caution : LEVEL_STYLE[status.level];
  const feed = feedLine(feedStatus, feedMeta);
  const closest = status.closestStrikeKm < 999 ? formatDistance(status.closestStrikeKm, unit) : 'None';
  const allClear = status.dataLimited
    ? 'Unknown'
    : status.allClearMinutesRemaining > 0
      ? `${status.allClearMinutesRemaining} min`
      : status.level === 'safe' ? 'Now' : '30 min';
  const subtitle = status.dataLimited
    ? "No strikes are shown because there's no data, not because it's clear. If you hear thunder, go inside."
    : status.level === 'safe'
      ? `Nothing within ${formatRadius(cautionRadiusKm, unit)} of ${placeLabel} in the last 30 minutes.`
      : status.recommendation;

  return (
    <section
      className={`rounded-2xl border p-4 ${style.box}`}
      aria-live="polite"
      aria-label="Lightning safety"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={`font-display text-2xl font-bold leading-tight ${style.title}`}>{headline(status)}</h2>
          <p className="mt-1 text-sm leading-snug text-storm-200">{subtitle}</p>
        </div>
        <span className={`mt-2 h-3 w-3 flex-shrink-0 rounded-full ${style.dot} ${status.level !== 'safe' ? 'animate-pulse' : ''}`} />
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-storm-950/50 px-2 py-2">
          <dt className="text-[11px] text-storm-400">Closest strike</dt>
          <dd className="mt-0.5 font-display text-lg font-bold tabular-nums text-storm-50">{closest}</dd>
        </div>
        <div className="rounded-xl bg-storm-950/50 px-2 py-2">
          <dt className="text-[11px] text-storm-400">Last 10 min</dt>
          <dd className="mt-0.5 font-display text-lg font-bold tabular-nums text-storm-50">
            {status.strikeCountLast10min} {status.strikeCountLast10min === 1 ? 'strike' : 'strikes'}
          </dd>
        </div>
        <div className="rounded-xl bg-storm-950/50 px-2 py-2">
          <dt className="text-[11px] text-storm-400">Safe to go out</dt>
          <dd className="mt-0.5 font-display text-lg font-bold tabular-nums text-storm-50">{allClear}</dd>
        </div>
      </dl>

      <div className="mt-3 flex items-center justify-between gap-3">
        <span className={`flex items-center gap-1.5 text-xs ${feed.live ? 'text-strike-safe' : 'text-strike-warning'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${feed.live ? 'bg-strike-safe animate-pulse' : 'bg-strike-warning'}`} />
          {feed.text}
        </span>
        {!alertsEnabled && (
          <button
            type="button"
            onClick={onTurnOnAlerts}
            className="flex min-h-10 items-center gap-1.5 rounded-xl border border-bolt-500/60 px-3 text-xs font-semibold text-bolt-400 hover:bg-bolt-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
          >
            <BellIcon className="h-3.5 w-3.5" />
            Turn on alerts
          </button>
        )}
      </div>
    </section>
  );
}
