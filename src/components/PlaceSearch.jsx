import { useEffect, useRef, useState } from 'react';
import { MapPin, Search, X } from 'lucide-react';
import { searchPlaces } from '../api/places';
import './PlaceSearch.css';

export default function PlaceSearch({ mapReady, onSelect, onClear }) {
  const searchInput = useRef(null);
  const pendingSearch = useRef(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState({ phase: 'idle' });

  useEffect(() => () => pendingSearch.current?.abort(), []);

  function resetSearch(nextQuery) {
    pendingSearch.current?.abort();
    pendingSearch.current = null;
    setQuery(nextQuery);
    setSearch({ phase: 'idle' });
  }

  function updateQuery(event) {
    const nextQuery = event.target.value;
    resetSearch(nextQuery);
    if (!nextQuery) onClear();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const text = query.trim();
    if (!text || pendingSearch.current) return;

    const request = new AbortController();
    pendingSearch.current = request;
    setSearch({ phase: 'loading' });

    try {
      const places = await searchPlaces(text, request.signal);
      if (!request.signal.aborted) {
        setSearch(places.length ? { phase: 'results', places } : {
          phase: 'empty',
          message: 'No matching places in India. Try another city, road, or landmark.',
        });
      }
    } catch (error) {
      if (!request.signal.aborted) {
        setSearch({ phase: 'error', message: error.message });
      }
    } finally {
      if (pendingSearch.current === request) pendingSearch.current = null;
    }
  }

  function selectPlace(place) {
    if (!onSelect(place)) return;

    setQuery(place.title);
    setSearch({ phase: 'selected', message: `Map centered on ${place.title}.` });
    searchInput.current?.focus({ preventScroll: true });
  }

  function clearSearch() {
    resetSearch('');
    onClear();
    searchInput.current?.focus({ preventScroll: true });
  }

  const searching = search.phase === 'loading';

  return (
    <div className="place-search">
      <div className="place-search-form" role="search" aria-label="Place search">
        <div className="place-search-field">
          <Search size={18} aria-hidden="true" />
          <input
            ref={searchInput}
            type="search"
            value={query}
            onChange={updateQuery}
            placeholder="Search places, cities or roads..."
            aria-label="Search places, cities or roads"
            maxLength={200}
            autoComplete="off"
            enterKeyHint="search"
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) handleSubmit(event);
            }}
          />
          {query && (
            <button className="place-search-clear" type="button" onClick={clearSearch}
              aria-label="Clear search" title="Clear search">
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
        <button className="place-search-submit" type="button" onClick={handleSubmit}
          disabled={!query.trim() || searching}>{search.phase === 'error' ? 'Retry' : 'Search'}</button>
      </div>

      <p className="place-search-status" role="status">
        {searching && 'Searching for places…'}
        {search.phase === 'results' && (
          mapReady ? `${search.places.length} ${search.places.length === 1 ? 'match' : 'matches'}` :
            'Results are available. Wait for the map to load to select a place.'
        )}
        {search.phase !== 'error' && search.message}
      </p>
      {search.phase === 'error' && <p className="place-search-error" role="alert">{search.message}</p>}

      {search.phase === 'results' && (
        <ul className="place-search-results" aria-label="Matching places">
          {search.places.map((place, index) => (
            <li key={`${place.title}-${index}`}>
              <button type="button" disabled={!mapReady} onClick={() => selectPlace(place)}>
                <MapPin size={16} aria-hidden="true" />
                <span>
                  <strong>{place.title}</strong>
                  <span>{place.address || 'Address unavailable'}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
