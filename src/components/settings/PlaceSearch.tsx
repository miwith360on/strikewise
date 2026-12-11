import { useEffect, useId, useState } from 'react';
import type { MonitoredLocation } from '@/services/lightning/types';
import { searchPlaces } from '@/services/geocoding';
import { LocationIcon } from '@/components/ui/Icons';

interface PlaceSearchProps {
  onSelect: (place: MonitoredLocation) => void;
  autoFocus?: boolean;
}

export function PlaceSearch({ onSelect, autoFocus = false }: PlaceSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MonitoredLocation[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'empty'>('idle');
  const listId = useId();

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setState('idle');
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setState('loading');
      searchPlaces(trimmed, controller.signal)
        .then((places) => {
          setResults(places);
          setState(places.length === 0 ? 'empty' : 'idle');
        })
        .catch((error: unknown) => {
          if ((error as Error).name === 'AbortError') return;
          setResults([]);
          setState('error');
        });
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="space-y-2">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search a city or ZIP code"
        aria-label="Search a city or ZIP code"
        aria-controls={listId}
        autoFocus={autoFocus}
        className="w-full min-h-11 rounded-xl border border-storm-600 bg-storm-900 px-3 text-sm text-storm-100 placeholder:text-storm-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
      />
      <div id={listId} className="space-y-1">
        {state === 'loading' && <p className="px-1 text-xs text-storm-400">Searching…</p>}
        {state === 'empty' && <p className="px-1 text-xs text-storm-400">No places found. Try another spelling.</p>}
        {state === 'error' && <p className="px-1 text-xs text-strike-warning">Search isn't working right now. You can tap the map instead.</p>}
        {results.map((place) => (
          <button
            key={place.id}
            type="button"
            onClick={() => {
              onSelect(place);
              setQuery('');
              setResults([]);
            }}
            className="flex w-full min-h-11 items-center gap-2 rounded-xl border border-storm-700 bg-storm-900/60 px-3 text-left text-sm text-storm-100 hover:border-storm-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bolt-500"
          >
            <LocationIcon className="h-3.5 w-3.5 flex-shrink-0 text-plasma-500" />
            {place.label}
          </button>
        ))}
      </div>
    </div>
  );
}
