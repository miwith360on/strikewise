import type { ThunderETAEntry } from '@/services/lightning/types';
import { Card } from '@/components/ui/Card';
import { ClockIcon } from '@/components/ui/Icons';
import { useUnits } from '@/services/settings/preferences';
import { formatDistance } from '@/services/lightning/units';

interface ThunderETAPanelProps {
  etas: ThunderETAEntry[];
  dataLimited?: boolean;
}

function ETARow({ entry }: { entry: ThunderETAEntry }) {
  const unit = useUnits();
  const isImminent = entry.etaSeconds <= 10;
  const isArriving = entry.etaSeconds <= 30;

  return (
    <div
      className={`flex items-center justify-between px-3 py-2 rounded-lg transition-colors ${
        isImminent ? 'bg-strike-danger/10 border border-strike-danger/20' :
        isArriving ? 'bg-strike-warning/10 border border-strike-warning/10' :
        'bg-storm-800/60 border border-transparent'
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`w-2 h-2 rounded-full flex-shrink-0 ${
            isImminent ? 'bg-strike-danger animate-pulse' :
            isArriving ? 'bg-strike-warning animate-pulse' :
            'bg-bolt-600'
          }`}
        />
        <span className="text-xs font-mono text-storm-400">
          {formatDistance(entry.distanceKm, unit)}
        </span>
        <span className="text-xs text-storm-500">·</span>
        <span className="text-xs font-mono text-storm-400">
          {Math.round(entry.intensityKa)} kA
        </span>
      </div>

      <span
        className={`text-sm font-mono font-semibold tabular-nums ${
          isImminent ? 'text-strike-danger glow-danger animate-countdown-tick' :
          isArriving ? 'text-strike-warning' :
          'text-bolt-500'
        }`}
      >
        {entry.etaRangeLabel}
      </span>
    </div>
  );
}

export function ThunderETAPanel({ etas, dataLimited = false }: ThunderETAPanelProps) {
  const nearest = etas[0];
  const unit = useUnits();

  return (
    <Card
      title="Thunder ETA"
      glowColor={nearest && nearest.etaSeconds <= 30 ? 'danger' : 'bolt'}
      className="flex flex-col"
      action={
        <ClockIcon className="w-4 h-4 text-storm-500" />
      }
    >
      <div className="px-4 pb-4 space-y-4">
        {dataLimited || etas.length === 0 ? (
          <div className="py-7 text-center">
            <p className="text-sm font-mono text-storm-400">{dataLimited ? 'Thunder ETA unavailable' : 'No inbound thunder detected'}</p>
            {dataLimited && <p className="mt-1 text-xs text-storm-400">Live lightning data is limited.</p>}
          </div>
        ) : (
          <>
            {/* Hero ETA */}
            <div className="border-b border-storm-700 py-3 text-center">
              <p className="mb-1 text-[11px] font-mono uppercase tracking-[0.14em] text-storm-400">
                Closest Strike
              </p>
              <p
                className={`text-4xl font-display font-bold tabular-nums ${
                  nearest.etaSeconds <= 10 ? 'text-strike-danger glow-danger' :
                  nearest.etaSeconds <= 30 ? 'text-strike-warning' :
                  'text-bolt-500 glow-bolt'
                }`}
              >
                {nearest.etaRangeLabel}
              </p>
              <p className="mt-1 text-xs font-mono text-storm-400">
                {formatDistance(nearest.distanceKm, unit)} · {Math.round(nearest.intensityKa)} kA
              </p>
            </div>

            {/* Queue */}
            <div className="space-y-2">
              {etas.slice(0, 4).map((e) => (
                <ETARow key={e.strikeId} entry={e} />
              ))}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
