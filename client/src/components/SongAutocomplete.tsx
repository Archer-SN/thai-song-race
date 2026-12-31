import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Send } from 'lucide-react';
import { filterPickerSongs, formatSongDisplay, type PickerSong } from '@thai-song-race/shared';
import type { Translations } from '../i18n/translations';

interface SongAutocompleteProps {
  t: Translations;
  songs: PickerSong[];
  isMultiBand: boolean;
  disabled: boolean;
  onSubmitSong: (song: PickerSong) => void;
}

export function SongAutocomplete({
  t,
  songs,
  isMultiBand,
  disabled,
  onSubmitSong,
}: SongAutocompleteProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const matches = useMemo(
    () => filterPickerSongs(songs, query, isMultiBand, 20),
    [songs, query, isMultiBand]
  );

  useEffect(() => {
    setHighlightIndex(0);
  }, [query]);

  useEffect(() => {
    if (!disabled) {
      setQuery('');
    }
  }, [disabled]);

  const choose = (song: PickerSong) => {
    if (disabled) return;
    setOpen(false);
    setQuery('');
    onSubmitSong(song);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHighlightIndex((i) => Math.min(matches.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (matches[highlightIndex]) {
        choose(matches[highlightIndex]);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className="autocomplete-wrap">
      <div style={{ position: 'relative' }}>
        <Search
          size={17}
          color="var(--text-muted)"
          style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
        />
        <input
          ref={inputRef}
          className="input"
          style={{ paddingLeft: 40, paddingRight: 44 }}
          disabled={disabled}
          placeholder={t.searchPlaceholder}
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            window.setTimeout(() => setOpen(false), 160);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
        />
        {matches[highlightIndex] && query.trim() && !disabled && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              choose(matches[highlightIndex]);
            }}
            style={{
              position: 'absolute',
              right: 8,
              top: '50%',
              transform: 'translateY(-50%)',
              padding: 7,
              borderRadius: 8,
              background: 'var(--coral)',
              color: '#fff',
              display: 'flex',
            }}
          >
            <Send size={14} />
          </button>
        )}
      </div>

      {open && !disabled && (
        <div className="autocomplete-list">
          {matches.length === 0 ? (
            <div style={{ padding: '14px 16px', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
              {t.noSongsMatch}
            </div>
          ) : (
            matches.map((song, idx) => {
              const display = formatSongDisplay(song, isMultiBand);
              return (
                <button
                  key={song.id}
                  type="button"
                  className={`autocomplete-item ${idx === highlightIndex ? 'highlighted' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(song);
                  }}
                >
                  <div>
                    <span style={{ fontWeight: 600 }}>{display.primary}</span>
                    {display.secondary && (
                      <span className="muted" style={{ marginLeft: 6, fontSize: '0.84rem' }}>
                        ({display.secondary})
                      </span>
                    )}
                  </div>
                  {display.bandLabel && (
                    <span
                      style={{
                        fontSize: '0.75rem',
                        color: 'var(--amber)',
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      — {display.bandLabel}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
