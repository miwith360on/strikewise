import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AlertConfig, MonitoredLocation } from '@/services/lightning/types';
import { formatRadius, kmToUnit, unitLabel, unitToKm } from '@/services/lightning/units';
import { usePreferences } from '@/services/settings/preferences';
import {
  canVibrate,
  notificationSupport,
  requestNotificationPermission,
  type NotificationSupport,
} from '@/services/alerts/alertPlayer';
import { CloseIcon, LocationIcon, StarIcon } from '@/components/ui/Icons';
import { PlaceSearch } from './PlaceSearch';

export type SettingsSection = 'alerts' | 'places';

interface SettingsSheetProps {
  open: boolean;
  focusSection: SettingsSection | null;
  onClose: () => void;
  config: AlertConfig;
  onChangeConfig: (config: AlertConfig) => void;
  onTurnOnAlerts: () => Promise<void>;
  onTestAlert: () => void;
  location: MonitoredLocation;
  hasLocation: boolean;
  onSelectPlace: (place: MonitoredLocation) => void;
  onUseGps: () => void;
  gpsLoading: boolean;
  gpsError: string | null;
  technicalDetails?: ReactNode;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="space-y-3 border-b border-storm-700 pb-5">
      <h3 className="font-display text-base font-semibold text-storm-50">{title}</h3>
      {children}
    </section>
  );
}

function Switch({ label, hint, checked, onChange, disabled = false }: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`flex min-h-11 items-center justify-between gap-3 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <span>
        <span className="block text-sm text-storm-100">{label}</span>
        {hint && <span className="block text-xs text-storm-400">{hint}</span>}
      </span>
      <span className="relative inline-flex flex-shrink-0 items-center">
        <input
          type="checkbox"
          className="peer sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className={`relative h-6 w-11 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-bolt-500 ${checked ? 'bg-bolt-500' : 'bg-storm-600'}`}>
          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
        </span>
      </span>
    </label>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex overflow-hidden rounded-xl border border-storm-600">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={`min-h-11 flex-1 px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-bolt-500 ${
            value === opt.value ? 'bg-bolt-500 font-semibold text-storm-950' : 'text-storm-200'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function RingSlider({ label, km, minKm, maxKm, colorClass, onChange }: {
  label: string;
  km: number;
  minKm: number;
  maxKm: number;
  colorClass: string;
  onChange: (km: number) => void;
}) {
  const { preferences } = usePreferences();
  const unit = preferences.units;
  const value = Math.round(kmToUnit(km, unit));
  const min = Math.max(1, Math.ceil(kmToUnit(minKm, unit)));
  const max = Math.floor(kmToUnit(maxKm, unit));
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-sm">
        <span className="text-storm-200">{label}</span>
        <span className={`font-semibold tabular-nums ${colorClass}`}>{value} {unitLabel(unit)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={Math.min(max, Math.max(min, value))}
        aria-label={`${label} distance`}
        onChange={(e) => onChange(unitToKm(Number(e.target.value), unit))}
        className="h-2 w-full cursor-pointer accent-bolt-500"
      />
    </div>
  );
}

function notificationHint(support: NotificationSupport): string | undefined {
  if (support === 'denied') return 'Blocked in your browser settings for this site.';
  if (support === 'needs-home-screen') return 'On iPhone, add Strikewise to your Home Screen first (Share, then Add to Home Screen).';
  if (support === 'unsupported') return "This browser can't show notifications.";
  if (support === 'default') return 'Your browser will ask for permission.';
  return undefined;
}

export function SettingsSheet({
  open,
  focusSection,
  onClose,
  config,
  onChangeConfig,
  onTurnOnAlerts,
  onTestAlert,
  location,
  hasLocation,
  onSelectPlace,
  onUseGps,
  gpsLoading,
  gpsError,
  technicalDetails,
}: SettingsSheetProps) {
  const { preferences, updatePreferences } = usePreferences();
  const unit = preferences.units;
  const [support, setSupport] = useState<NotificationSupport>(() => notificationSupport());
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setSupport(notificationSupport());
    if (focusSection) {
      bodyRef.current?.querySelector(`#settings-${focusSection}`)?.scrollIntoView({ block: 'start' });
    } else {
      bodyRef.current?.scrollTo({ top: 0 });
    }
  }, [open, focusSection]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const update = (patch: Partial<AlertConfig>) => onChangeConfig({ ...config, ...patch });
  const saved = preferences.savedPlaces;
  const currentIsSaved = saved.some((p) => p.id === location.id);
  const levelOptions: Array<{ value: AlertConfig['alertMinLevel']; label: string }> = [
    { value: 'caution', label: `${formatRadius(config.cautionRadiusKm, unit)}` },
    { value: 'warning', label: `${formatRadius(config.warningRadiusKm, unit)}` },
    { value: 'danger', label: `${formatRadius(config.dangerRadiusKm, unit)}` },
  ];

  const savePlace = (place: MonitoredLocation) => {
    if (saved.some((p) => p.id === place.id)) return;
    const label = place.id === 'loc-gps' ? 'My location' : place.label;
    const entry = place.id === 'loc-gps'
      ? { ...place, id: `loc-saved-${Math.round(place.lat * 1000)}-${Math.round(place.lng * 1000)}`, label }
      : place;
    updatePreferences({ savedPlaces: [...saved, entry].slice(-10) });
  };

  return (
    <div className="fixed inset-0 z-[2000] flex justify-end bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="flex h-full w-full max-w-md flex-col bg-storm-950 shadow-2xl sm:border-l sm:border-storm-700"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-storm-700 px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))]">
          <h2 className="font-display text-lg font-bold text-storm-50">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-storm-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
          >
            <CloseIcon />
          </button>
        </div>

        <div ref={bodyRef} className="flex-1 space-y-5 overflow-y-auto px-4 py-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <Section id="settings-alerts" title="Alerts">
            {!config.alertsEnabled ? (
              <div className="space-y-2">
                <p className="text-sm text-storm-300">
                  Get a sound, a vibration and a notice when lightning gets close, and again when it's safe to go back out.
                </p>
                <button
                  type="button"
                  onClick={() => { void onTurnOnAlerts().then(() => setSupport(notificationSupport())); }}
                  className="min-h-11 w-full rounded-xl bg-bolt-500 px-4 text-sm font-semibold text-storm-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  Turn on alerts
                </button>
              </div>
            ) : (
              <>
                <Switch label="Alerts on" checked onChange={(v) => update({ alertsEnabled: v })} />
                <div className="space-y-1.5">
                  <p className="text-sm text-storm-200">Alert me when lightning is within</p>
                  <Segmented
                    label="Alert distance"
                    value={config.alertMinLevel}
                    options={levelOptions}
                    onChange={(v) => update({ alertMinLevel: v })}
                  />
                </div>
                <Switch label="Sound" checked={config.soundEnabled} onChange={(v) => update({ soundEnabled: v })} />
                <Switch
                  label="Vibration"
                  hint={canVibrate() ? undefined : "This phone or browser doesn't support vibration (iPhone doesn't)."}
                  checked={config.vibrationEnabled && canVibrate()}
                  disabled={!canVibrate()}
                  onChange={(v) => update({ vibrationEnabled: v })}
                />
                <Switch
                  label="Notifications"
                  hint={notificationHint(support)}
                  checked={config.notificationsEnabled && support === 'granted'}
                  disabled={support === 'denied' || support === 'unsupported' || support === 'needs-home-screen'}
                  onChange={(v) => {
                    if (v && support === 'default') {
                      void requestNotificationPermission().then((next) => {
                        setSupport(next);
                        update({ notificationsEnabled: next === 'granted' });
                      });
                      return;
                    }
                    update({ notificationsEnabled: v });
                  }}
                />
                <Switch
                  label="Tell me when it's all clear"
                  hint="30 minutes after the last close strike."
                  checked={config.allClearAlertEnabled}
                  onChange={(v) => update({ allClearAlertEnabled: v })}
                />
                <div className="space-y-1.5">
                  <p className="text-sm text-storm-200">Remind me while it lasts</p>
                  <Segmented
                    label="Reminder interval"
                    value={String(config.repeatIntervalSec)}
                    options={[
                      { value: '0', label: 'Once' },
                      { value: '60', label: '1 min' },
                      { value: '120', label: '2 min' },
                      { value: '300', label: '5 min' },
                    ]}
                    onChange={(v) => update({ repeatIntervalSec: Number(v) })}
                  />
                </div>
                <button
                  type="button"
                  onClick={onTestAlert}
                  className="min-h-11 w-full rounded-xl border border-storm-600 px-4 text-sm text-storm-100 hover:border-storm-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
                >
                  Send a test alert
                </button>
                <p className="text-xs text-storm-400">
                  Alerts work while Strikewise is open, even in another tab. They can't reach you once the app is closed.
                </p>
              </>
            )}
          </Section>

          <Section id="settings-places" title="Places">
            <p className="text-sm text-storm-300">
              Watching: <span className="font-semibold text-storm-50">{hasLocation ? location.label : 'nowhere yet'}</span>
            </p>
            <button
              type="button"
              onClick={onUseGps}
              disabled={gpsLoading}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-storm-600 px-4 text-sm text-storm-100 hover:border-storm-400 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
            >
              <LocationIcon className="h-4 w-4 text-plasma-500" />
              {gpsLoading ? 'Finding you…' : 'Use my current location'}
            </button>
            {gpsError && <p className="text-xs text-strike-warning">{gpsError}. Search for a city instead.</p>}
            <PlaceSearch onSelect={onSelectPlace} />
            {hasLocation && !currentIsSaved && (
              <button
                type="button"
                onClick={() => savePlace(location)}
                className="min-h-10 text-sm text-plasma-400 underline-offset-2 hover:underline"
              >
                Save {location.id === 'loc-gps' ? 'this location' : location.label}
              </button>
            )}
            {saved.length > 0 && (
              <ul className="space-y-1.5">
                {saved.map((place) => {
                  const isHome = preferences.homePlaceId === place.id;
                  const isCurrent = place.id === location.id;
                  return (
                    <li key={place.id} className="flex items-center gap-2 rounded-xl border border-storm-700 bg-storm-900/60 pl-3">
                      <button
                        type="button"
                        onClick={() => onSelectPlace(place)}
                        className="flex min-h-11 flex-1 items-center gap-2 text-left text-sm text-storm-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
                      >
                        {place.label}
                        {isCurrent && <span className="text-xs text-strike-safe">watching</span>}
                      </button>
                      <button
                        type="button"
                        onClick={() => updatePreferences({ homePlaceId: isHome ? null : place.id })}
                        aria-label={isHome ? `Unset ${place.label} as home` : `Make ${place.label} home`}
                        title={isHome ? 'Home' : 'Make home'}
                        className={`flex h-11 w-11 items-center justify-center ${isHome ? 'text-bolt-500' : 'text-storm-500 hover:text-storm-200'}`}
                      >
                        <StarIcon filled={isHome} />
                      </button>
                      <button
                        type="button"
                        onClick={() => updatePreferences({
                          savedPlaces: saved.filter((p) => p.id !== place.id),
                          homePlaceId: isHome ? null : preferences.homePlaceId,
                        })}
                        aria-label={`Remove ${place.label}`}
                        className="flex h-11 w-11 items-center justify-center text-storm-500 hover:text-storm-200"
                      >
                        <CloseIcon className="h-4 w-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-xs text-storm-400">Star a place to open the app there. You can also tap the map to move your spot.</p>
          </Section>

          <Section id="settings-rings" title="Safety rings">
            <RingSlider
              label="Danger"
              km={config.dangerRadiusKm}
              minKm={2}
              maxKm={20}
              colorClass="text-strike-danger"
              onChange={(km) => update({ dangerRadiusKm: km })}
            />
            <RingSlider
              label="Warning"
              km={config.warningRadiusKm}
              minKm={config.dangerRadiusKm + 1}
              maxKm={40}
              colorClass="text-strike-warning"
              onChange={(km) => update({ warningRadiusKm: km })}
            />
            <RingSlider
              label="Caution"
              km={config.cautionRadiusKm}
              minKm={config.warningRadiusKm + 1}
              maxKm={80}
              colorClass="text-strike-caution"
              onChange={(km) => update({ cautionRadiusKm: km })}
            />
            <p className="text-xs text-storm-400">The National Weather Service says lightning can strike as far as 10 miles from where it's raining.</p>
          </Section>

          <Section id="settings-units" title="Distance">
            <Segmented
              label="Distance units"
              value={unit}
              options={[{ value: 'mi', label: 'Miles' }, { value: 'km', label: 'Kilometers' }]}
              onChange={(v) => updatePreferences({ units: v })}
            />
          </Section>

          <Section id="settings-technical" title="Technical details">
            <Switch
              label="Show technical details"
              hint="Data source, feed status and coordinates."
              checked={preferences.showTechnicalDetails}
              onChange={(v) => updatePreferences({ showTechnicalDetails: v })}
            />
            {preferences.showTechnicalDetails && technicalDetails}
          </Section>

          <p className="text-xs text-storm-500">
            Strikewise is a preview, not a certified safety system. If you can hear thunder, go inside.
          </p>
        </div>
      </div>
    </div>
  );
}
