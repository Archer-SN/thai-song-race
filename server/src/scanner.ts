import fs from 'node:fs';
import path from 'node:path';
import { normalizeQuery } from '@thai-song-race/shared';
import type { CatalogDB } from './db.js';
import { isSupportedAudioFile, probeAudioFile } from './audio.js';

export interface ScanResult {
  bandsCreated: number;
  songsLinked: number;
  songsCreated: number;
  filesSkipped: number;
  scannedFiles: number;
}

function slugToDisplayName(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function stripTrackNumberPrefix(stem: string): string {
  return stem.replace(/^\d+[\s._-]+/, '').trim();
}

/**
 * Scan LIBRARY_DIR/<band-slug>/*.{mp3,m4a,flac,ogg,wav,opus} and sync with SQLite catalog.
 * Matches files against pre-seeded songs by normalized Thai title, English title, or alias,
 * or creates new song entries for unmatched audio files.
 */
export async function scanLibraryDirectory(
  db: CatalogDB,
  libraryDir: string,
  coversDir: string
): Promise<ScanResult> {
  const result: ScanResult = {
    bandsCreated: 0,
    songsLinked: 0,
    songsCreated: 0,
    filesSkipped: 0,
    scannedFiles: 0,
  };

  if (!fs.existsSync(libraryDir)) return result;

  const entries = fs.readdirSync(libraryDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;

    const slug = entry.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    let band = db.getBandBySlug(slug);
    if (!band) {
      const display = slugToDisplayName(slug);
      band = db.createBand({
        slug,
        nameTh: display,
        nameEn: display,
        description: `Auto-imported from library/${entry.name}`,
      });
      result.bandsCreated++;
    }

    const bandDir = path.join(libraryDir, entry.name);
    const files = fs.readdirSync(bandDir, { withFileTypes: true });
    const existingBandSongs = db.listSongs({ bandId: band.id, includeDemo: false });

    for (const file of files) {
      if (!file.isFile() || !isSupportedAudioFile(file.name)) continue;
      result.scannedFiles++;

      const fullPath = path.join(bandDir, file.name);
      // Skip if already linked to any song in this band
      if (existingBandSongs.some((s) => s.audioPath === fullPath)) {
        result.filesSkipped++;
        continue;
      }

      const rawStem = path.parse(file.name).name;
      const cleanStem = stripTrackNumberPrefix(rawStem);
      const probe = await probeAudioFile(fullPath, coversDir, `scan-${slug}-${Date.now()}-${result.scannedFiles}`);

      const candidateNames = [probe.title, cleanStem, rawStem]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => normalizeQuery(v));

      // Try matching an unlinked seeded song first
      const matched = existingBandSongs.find((song) => {
        if (song.audioPath) return false;
        const songKeys = [song.titleTh, song.titleEn, ...song.aliases]
          .filter(Boolean)
          .map((v) => normalizeQuery(v));
        return candidateNames.some((cand) =>
          songKeys.some(
            (key) =>
              key === cand ||
              key.replace(/\s+/g, '') === cand.replace(/\s+/g, '') ||
              (cand.length >= 3 && key.includes(cand)) ||
              (key.length >= 3 && cand.includes(key))
          )
        );
      });

      if (matched) {
        const updated = db.updateSong(matched.id, {
          audioPath: fullPath,
          coverPath: probe.coverPath ?? undefined,
          durationSec: probe.durationSec,
          autoStartSec: probe.autoStartSec,
          album: matched.album || probe.album || '',
          releaseYear: matched.releaseYear ?? probe.year ?? null,
        });
        if (updated) {
          matched.audioPath = updated.audioPath;
        }
        result.songsLinked++;
      } else {
        const title = probe.title || cleanStem || rawStem;
        const created = db.createSong({
          bandId: band.id,
          titleTh: title,
          titleEn: /[a-zA-Z]/.test(title) ? title : '',
          aliases: cleanStem !== title ? [cleanStem] : [],
          album: probe.album || '',
          releaseYear: probe.year ?? null,
          audioPath: fullPath,
          coverPath: probe.coverPath,
          durationSec: probe.durationSec,
          autoStartSec: probe.autoStartSec,
          isDemo: false,
        });
        existingBandSongs.push(created);
        result.songsCreated++;
      }
    }
  }

  return result;
}
