import { useNavigate } from 'react-router-dom';
import { BoltIcon, ChevronDownIcon, GearIcon, LocationIcon } from '@/components/ui/Icons';

interface HeaderProps {
  placeLabel: string;
  hasLocation: boolean;
  onOpenPlaces: () => void;
  onOpenSettings: () => void;
}

export function Header({ placeLabel, hasLocation, onOpenPlaces, onOpenSettings }: HeaderProps) {
  const navigate = useNavigate();

  return (
    <header className="sticky top-0 z-50 flex items-center justify-between gap-2 border-b border-storm-700 bg-storm-900/80 px-3 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur-sm">
      <button
        type="button"
        className="flex h-11 items-center gap-2 rounded-lg px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
        onClick={() => navigate('/')}
        aria-label="Go to the Strikewise home page"
      >
        <BoltIcon className="h-5 w-5 text-bolt-500" />
        <span className="hidden font-display text-sm font-bold uppercase tracking-widest text-storm-100 sm:inline">
          Strikewise
        </span>
      </button>

      <button
        type="button"
        onClick={onOpenPlaces}
        className="flex h-11 min-w-0 max-w-[60vw] items-center gap-1.5 rounded-xl border border-storm-600 px-3 text-sm text-storm-100 hover:border-storm-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
        aria-label={hasLocation ? `Watching ${placeLabel}. Change place` : 'Choose a location'}
      >
        <LocationIcon className="h-4 w-4 flex-shrink-0 text-plasma-500" />
        <span className="truncate">{hasLocation ? placeLabel : 'Choose a location'}</span>
        <ChevronDownIcon className="h-3.5 w-3.5 flex-shrink-0 text-storm-400" />
      </button>

      <button
        type="button"
        onClick={onOpenSettings}
        aria-label="Settings"
        className="flex h-11 w-11 items-center justify-center rounded-xl text-storm-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
      >
        <GearIcon />
      </button>
    </header>
  );
}
