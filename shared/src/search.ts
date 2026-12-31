import type { PickerSong } from './types.js';

/** Normalize text for forgiving Thai/English/romanized matching. */
export function normalizeQuery(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKC')
    .replace(/['"`.,\-_/()!?&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Format display label: `Thai Title (Romanized/EN)` and optional `— Band` in multi-band mode. */
export function formatSongDisplay(
  song: Pick<PickerSong, 'titleTh' | 'titleEn' | 'bandNameTh' | 'bandNameEn'>,
  isMultiBand: boolean
): { primary: string; secondary: string | null; bandLabel: string | null } {
  const th = song.titleTh.trim();
  const en = song.titleEn.trim();
  const hasBoth = Boolean(th && en && th.toLowerCase() !== en.toLowerCase());
  const primary = th || en;
  const secondary = hasBoth ? en : null;
  const bandLabel = isMultiBand
    ? song.bandNameEn && song.bandNameTh && song.bandNameTh !== song.bandNameEn
      ? `${song.bandNameEn}`
      : song.bandNameEn || song.bandNameTh
    : null;
  return { primary, secondary, bandLabel };
}

export interface SongMatchResult {
  song: PickerSong;
  score: number;
}

/** Rank songs by prefix/substring/token match across Thai title, English/romanized title, aliases, and band name. */
export function filterPickerSongs(
  songs: PickerSong[],
  rawQuery: string,
  isMultiBand: boolean,
  limit = 25
): PickerSong[] {
  const q = normalizeQuery(rawQuery);
  if (!q) {
    return [...songs]
      .sort((a, b) => a.titleTh.localeCompare(b.titleTh, 'th'))
      .slice(0, limit);
  }

  const tokens = q.split(' ').filter(Boolean);
  const scored: SongMatchResult[] = [];

  for (const song of songs) {
    const fields = [
      { text: normalizeQuery(song.titleTh), weight: 1.0 },
      { text: normalizeQuery(song.titleEn), weight: 0.95 },
      ...song.aliases.map((alias) => ({ text: normalizeQuery(alias), weight: 0.9 })),
    ];
    if (isMultiBand) {
      fields.push({ text: normalizeQuery(song.bandNameTh), weight: 0.65 });
      fields.push({ text: normalizeQuery(song.bandNameEn), weight: 0.65 });
    }

    let bestScore = 0;

    for (const f of fields) {
      if (!f.text) continue;
      if (f.text === q) {
        bestScore = Math.max(bestScore, 100 * f.weight);
      } else if (f.text.startsWith(q)) {
        bestScore = Math.max(bestScore, 85 * f.weight);
      } else if (f.text.includes(q)) {
        bestScore = Math.max(bestScore, 65 * f.weight);
      } else {
        // Also compare with spaces stripped (e.g. "khamoo" matches "kha moo")
        const compactField = f.text.replace(/\s+/g, '');
        const compactQuery = q.replace(/\s+/g, '');
        if (compactQuery.length >= 2 && compactField.startsWith(compactQuery)) {
          bestScore = Math.max(bestScore, 78 * f.weight);
        } else if (compactQuery.length >= 2 && compactField.includes(compactQuery)) {
          bestScore = Math.max(bestScore, 58 * f.weight);
        }
      }
    }

    // Multi-token check across combined searchable text (e.g. "tattoo fah")
    if (bestScore === 0 && tokens.length > 1) {
      const combined = fields.map((f) => f.text).join(' ');
      if (tokens.every((t) => combined.includes(t))) {
        bestScore = 45;
      }
    }

    if (bestScore > 0) {
      scored.push({ song, score: bestScore });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.song.titleTh.localeCompare(b.song.titleTh, 'th');
  });

  return scored.slice(0, limit).map((s) => s.song);
}
