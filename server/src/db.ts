import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Band, PickerSong, Song, TrackSourceType } from '@thai-song-race/shared';

interface BandRow {
  id: number;
  slug: string;
  name_th: string;
  name_en: string;
  description: string;
  accent_color: string;
  is_demo: number;
  created_at: string;
  total_songs?: number;
  playable_songs?: number;
}

interface SongRow {
  id: number;
  band_id: number;
  band_slug: string;
  band_name_th: string;
  band_name_en: string;
  title_th: string;
  title_en: string;
  aliases_json: string;
  album: string;
  release_year: number | null;
  audio_path: string | null;
  youtube_video_id: string | null;
  cover_path: string | null;
  external_cover_url: string | null;
  duration_sec: number | null;
  auto_start_sec: number;
  custom_start_sec: number | null;
  is_demo: number;
}

export class CatalogDB {
  public readonly db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS bands (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        name_th TEXT NOT NULL,
        name_en TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        accent_color TEXT NOT NULL DEFAULT '#ff5e3a',
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS songs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        band_id INTEGER NOT NULL REFERENCES bands(id) ON DELETE CASCADE,
        title_th TEXT NOT NULL,
        title_en TEXT NOT NULL DEFAULT '',
        aliases_json TEXT NOT NULL DEFAULT '[]',
        album TEXT NOT NULL DEFAULT '',
        release_year INTEGER,
        audio_path TEXT,
        youtube_video_id TEXT,
        cover_path TEXT,
        external_cover_url TEXT,
        duration_sec REAL,
        auto_start_sec REAL NOT NULL DEFAULT 0,
        custom_start_sec REAL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_songs_band_id ON songs(band_id);
      CREATE INDEX IF NOT EXISTS idx_songs_audio_path ON songs(audio_path);
    `);

    // Safe online migration for databases created before YouTube streaming was added
    const cols = this.db.prepare('PRAGMA table_info(songs)').all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has('youtube_video_id')) {
      this.db.exec('ALTER TABLE songs ADD COLUMN youtube_video_id TEXT;');
    }
    if (!colNames.has('external_cover_url')) {
      this.db.exec('ALTER TABLE songs ADD COLUMN external_cover_url TEXT;');
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_songs_yt_id ON songs(youtube_video_id);');
  }

  close(): void {
    this.db.close();
  }

  private mapBand(row: BandRow): Band {
    return {
      id: row.id,
      slug: row.slug,
      nameTh: row.name_th,
      nameEn: row.name_en,
      description: row.description,
      accentColor: row.accent_color,
      isDemo: Boolean(row.is_demo),
      totalSongs: Number(row.total_songs ?? 0),
      playableSongs: Number(row.playable_songs ?? 0),
      createdAt: row.created_at,
    };
  }

  private mapSong(row: SongRow): Song {
    let aliases: string[] = [];
    try {
      const parsed = JSON.parse(row.aliases_json);
      if (Array.isArray(parsed)) aliases = parsed.map(String);
    } catch {
      aliases = [];
    }

    const localAudioExists = Boolean(row.audio_path && fs.existsSync(row.audio_path));
    const hasYouTube = Boolean(row.youtube_video_id && row.youtube_video_id.trim());
    const sourceType: TrackSourceType | null = localAudioExists
      ? 'local'
      : hasYouTube
        ? 'youtube'
        : null;

    const coverUrl = row.cover_path
      ? `/api/covers/${row.id}`
      : row.external_cover_url
        ? row.external_cover_url
        : hasYouTube
          ? `https://i.ytimg.com/vi/${row.youtube_video_id}/hqdefault.jpg`
          : null;

    return {
      id: row.id,
      bandId: row.band_id,
      bandSlug: row.band_slug,
      bandNameTh: row.band_name_th,
      bandNameEn: row.band_name_en,
      titleTh: row.title_th,
      titleEn: row.title_en,
      aliases,
      album: row.album,
      releaseYear: row.release_year,
      audioPath: row.audio_path,
      youtubeVideoId: row.youtube_video_id,
      sourceType,
      coverUrl,
      durationSec: row.duration_sec,
      autoStartSec: row.auto_start_sec,
      customStartSec: row.custom_start_sec,
      isDemo: Boolean(row.is_demo),
      isPlayable: sourceType !== null,
    };
  }

  listBands(includeDemo = true): Band[] {
    const demoFilter = includeDemo ? '' : 'AND s.is_demo = 0';
    const rows = this.db
      .prepare(`
        SELECT b.*,
          (SELECT COUNT(*) FROM songs s WHERE s.band_id = b.id ${demoFilter}) AS total_songs,
          (SELECT COUNT(*) FROM songs s WHERE s.band_id = b.id AND (s.audio_path IS NOT NULL OR s.youtube_video_id IS NOT NULL) ${demoFilter}) AS playable_songs
        FROM bands b
        ORDER BY CASE WHEN b.slug = 'tattoo-colour' THEN 0 ELSE 1 END, b.name_en ASC
      `)
      .all() as unknown as BandRow[];

    return rows.map((r) => this.mapBand(r));
  }

  getBandById(id: number): Band | null {
    const row = this.db
      .prepare(`
        SELECT b.*,
          (SELECT COUNT(*) FROM songs s WHERE s.band_id = b.id) AS total_songs,
          (SELECT COUNT(*) FROM songs s WHERE s.band_id = b.id AND (s.audio_path IS NOT NULL OR s.youtube_video_id IS NOT NULL)) AS playable_songs
        FROM bands b
        WHERE b.id = ?
      `)
      .get(id) as unknown as BandRow | undefined;
    return row ? this.mapBand(row) : null;
  }

  getBandBySlug(slug: string): Band | null {
    const row = this.db
      .prepare(`
        SELECT b.*,
          (SELECT COUNT(*) FROM songs s WHERE s.band_id = b.id) AS total_songs,
          (SELECT COUNT(*) FROM songs s WHERE s.band_id = b.id AND (s.audio_path IS NOT NULL OR s.youtube_video_id IS NOT NULL)) AS playable_songs
        FROM bands b
        WHERE b.slug = ?
      `)
      .get(slug) as unknown as BandRow | undefined;
    return row ? this.mapBand(row) : null;
  }

  createBand(input: {
    slug: string;
    nameTh: string;
    nameEn: string;
    description?: string;
    accentColor?: string;
    isDemo?: boolean;
  }): Band {
    const info = this.db
      .prepare(`
        INSERT INTO bands (slug, name_th, name_en, description, accent_color, is_demo)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.slug,
        input.nameTh,
        input.nameEn,
        input.description ?? '',
        input.accentColor ?? '#ff5e3a',
        input.isDemo ? 1 : 0
      );
    return this.getBandById(Number(info.lastInsertRowid))!;
  }

  updateBand(
    id: number,
    patch: Partial<{ nameTh: string; nameEn: string; description: string; accentColor: string }>
  ): Band | null {
    const current = this.getBandById(id);
    if (!current) return null;
    this.db
      .prepare(`
        UPDATE bands
        SET name_th = ?, name_en = ?, description = ?, accent_color = ?
        WHERE id = ?
      `)
      .run(
        patch.nameTh ?? current.nameTh,
        patch.nameEn ?? current.nameEn,
        patch.description ?? current.description,
        patch.accentColor ?? current.accentColor,
        id
      );
    return this.getBandById(id);
  }

  deleteBand(id: number): boolean {
    const info = this.db.prepare('DELETE FROM bands WHERE id = ?').run(id);
    return Number(info.changes) > 0;
  }

  listSongs(opts?: { bandId?: number; includeDemo?: boolean }): Song[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (opts?.bandId !== undefined) {
      clauses.push('s.band_id = ?');
      params.push(opts.bandId);
    }
    if (opts?.includeDemo === false) {
      clauses.push('s.is_demo = 0');
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`
        SELECT s.*, b.slug AS band_slug, b.name_th AS band_name_th, b.name_en AS band_name_en
        FROM songs s
        JOIN bands b ON b.id = s.band_id
        ${where}
        ORDER BY s.is_demo ASC,
          CASE WHEN (s.audio_path IS NOT NULL OR s.youtube_video_id IS NOT NULL) THEN 0 ELSE 1 END,
          s.release_year ASC, s.title_th ASC
      `)
      .all(...params) as unknown as SongRow[];

    return rows.map((r) => this.mapSong(r));
  }

  getSongById(id: number): Song | null {
    const row = this.db
      .prepare(`
        SELECT s.*, b.slug AS band_slug, b.name_th AS band_name_th, b.name_en AS band_name_en
        FROM songs s
        JOIN bands b ON b.id = s.band_id
        WHERE s.id = ?
      `)
      .get(id) as unknown as SongRow | undefined;
    return row ? this.mapSong(row) : null;
  }

  getSongCoverPath(id: number): string | null {
    const row = this.db
      .prepare('SELECT cover_path FROM songs WHERE id = ?')
      .get(id) as { cover_path: string | null } | undefined;
    return row?.cover_path ?? null;
  }

  private getSongExternalCoverUrl(id: number): string | null {
    const row = this.db
      .prepare('SELECT external_cover_url FROM songs WHERE id = ?')
      .get(id) as { external_cover_url: string | null } | undefined;
    return row?.external_cover_url ?? null;
  }

  createSong(input: {
    bandId: number;
    titleTh: string;
    titleEn?: string;
    aliases?: string[];
    album?: string;
    releaseYear?: number | null;
    audioPath?: string | null;
    youtubeVideoId?: string | null;
    coverPath?: string | null;
    externalCoverUrl?: string | null;
    durationSec?: number | null;
    autoStartSec?: number;
    customStartSec?: number | null;
    isDemo?: boolean;
  }): Song {
    const info = this.db
      .prepare(`
        INSERT INTO songs (
          band_id, title_th, title_en, aliases_json, album, release_year,
          audio_path, youtube_video_id, cover_path, external_cover_url,
          duration_sec, auto_start_sec, custom_start_sec, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.bandId,
        input.titleTh,
        input.titleEn ?? '',
        JSON.stringify(input.aliases ?? []),
        input.album ?? '',
        input.releaseYear ?? null,
        input.audioPath ?? null,
        input.youtubeVideoId ?? null,
        input.coverPath ?? null,
        input.externalCoverUrl ?? null,
        input.durationSec ?? null,
        input.autoStartSec ?? 0,
        input.customStartSec ?? null,
        input.isDemo ? 1 : 0
      );
    return this.getSongById(Number(info.lastInsertRowid))!;
  }

  updateSong(
    id: number,
    patch: Partial<{
      bandId: number;
      titleTh: string;
      titleEn: string;
      aliases: string[];
      album: string;
      releaseYear: number | null;
      audioPath: string | null;
      youtubeVideoId: string | null;
      coverPath: string | null;
      externalCoverUrl: string | null;
      durationSec: number | null;
      autoStartSec: number;
      customStartSec: number | null;
    }>
  ): Song | null {
    const current = this.getSongById(id);
    if (!current) return null;
    const currentCover = this.getSongCoverPath(id);
    const currentExternalCover = this.getSongExternalCoverUrl(id);
    this.db
      .prepare(`
        UPDATE songs SET
          band_id = ?,
          title_th = ?,
          title_en = ?,
          aliases_json = ?,
          album = ?,
          release_year = ?,
          audio_path = ?,
          youtube_video_id = ?,
          cover_path = ?,
          external_cover_url = ?,
          duration_sec = ?,
          auto_start_sec = ?,
          custom_start_sec = ?
        WHERE id = ?
      `)
      .run(
        patch.bandId ?? current.bandId,
        patch.titleTh ?? current.titleTh,
        patch.titleEn ?? current.titleEn,
        JSON.stringify(patch.aliases ?? current.aliases),
        patch.album ?? current.album,
        patch.releaseYear !== undefined ? patch.releaseYear : current.releaseYear,
        patch.audioPath !== undefined ? patch.audioPath : current.audioPath,
        patch.youtubeVideoId !== undefined ? patch.youtubeVideoId : current.youtubeVideoId,
        patch.coverPath !== undefined ? patch.coverPath : currentCover,
        patch.externalCoverUrl !== undefined ? patch.externalCoverUrl : currentExternalCover,
        patch.durationSec !== undefined ? patch.durationSec : current.durationSec,
        patch.autoStartSec ?? current.autoStartSec,
        patch.customStartSec !== undefined ? patch.customStartSec : current.customStartSec,
        id
      );
    return this.getSongById(id);
  }

  deleteSong(id: number): boolean {
    const info = this.db.prepare('DELETE FROM songs WHERE id = ?').run(id);
    return Number(info.changes) > 0;
  }

  deleteAllDemoSongs(): number {
    const info = this.db.prepare('DELETE FROM songs WHERE is_demo = 1').run();
    return Number(info.changes);
  }

  getPlayableSongsForBands(bandIds: number[], includeDemo: boolean): Song[] {
    if (bandIds.length === 0) return [];
    const placeholders = bandIds.map(() => '?').join(',');
    const demoClause = includeDemo ? '' : 'AND s.is_demo = 0';
    const rows = this.db
      .prepare(`
        SELECT s.*, b.slug AS band_slug, b.name_th AS band_name_th, b.name_en AS band_name_en
        FROM songs s
        JOIN bands b ON b.id = s.band_id
        WHERE s.band_id IN (${placeholders})
          AND (s.audio_path IS NOT NULL OR s.youtube_video_id IS NOT NULL)
          ${demoClause}
      `)
      .all(...bandIds) as unknown as SongRow[];

    return rows.map((r) => this.mapSong(r)).filter((s) => s.isPlayable);
  }

  getPickerSongsForBands(bandIds: number[], includeDemo: boolean): PickerSong[] {
    if (bandIds.length === 0) return [];
    const playable = this.getPlayableSongsForBands(bandIds, includeDemo);
    const hasRealPlayable = playable.some((s) => !s.isDemo);

    const byId = new Map<number, PickerSong>();
    const add = (s: Song) => {
      byId.set(s.id, {
        id: s.id,
        bandId: s.bandId,
        bandNameTh: s.bandNameTh,
        bandNameEn: s.bandNameEn,
        titleTh: s.titleTh,
        titleEn: s.titleEn,
        aliases: s.aliases,
      });
    };

    for (const s of playable) add(s);

    if (hasRealPlayable) {
      for (const bandId of bandIds) {
        const bandSongs = this.listSongs({ bandId, includeDemo: false });
        for (const s of bandSongs) add(s);
      }
    }

    return Array.from(byId.values());
  }
}
