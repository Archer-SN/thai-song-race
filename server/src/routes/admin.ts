import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { CatalogDB } from '../db.js';
import { getOrCreateClip, isSupportedAudioFile, probeAudioFile } from '../audio.js';
import { scanLibraryDirectory } from '../scanner.js';
import {
  fetchYouTubeOEmbed,
  fetchYouTubePlaylistTracks,
  importYouTubeTracksIntoBand,
  parseYouTubeInput,
  searchYouTubeMusicVideos,
  searchYouTubePlaylists,
} from '../youtube.js';

function slugify(input: string): string {
  const s = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || `band-${Date.now()}`;
}

export function createAdminRouter(opts: {
  db: CatalogDB;
  adminPassword: string;
  libraryDir: string;
  clipsCacheDir: string;
  coversDir: string;
  youtubeApiKey: string;
}): Router {
  const { db, adminPassword, libraryDir, clipsCacheDir, coversDir, youtubeApiKey } = opts;
  const router = Router();
  const validTokens = new Set<string>();

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    const token = bearer || queryToken;

    if (!token || !validTokens.has(token)) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    next();
  };

  router.post('/login', (req, res) => {
    const password = String(req.body?.password ?? '');
    if (password !== adminPassword) {
      res.status(401).json({ error: 'invalid_password' });
      return;
    }
    const token = crypto.randomBytes(24).toString('hex');
    validTokens.add(token);
    res.json({ ok: true, token });
  });

  router.get('/session', requireAdmin, (_req, res) => {
    res.json({ ok: true, hasYoutubeApiKey: Boolean(youtubeApiKey) });
  });

  router.get('/bands', requireAdmin, (_req, res) => {
    res.json({ bands: db.listBands(true) });
  });

  router.post('/bands', requireAdmin, (req, res) => {
    const nameTh = String(req.body?.nameTh ?? '').trim();
    const nameEn = String(req.body?.nameEn ?? '').trim();
    if (!nameTh && !nameEn) {
      res.status(400).json({ error: 'band_name_required' });
      return;
    }
    const slug = slugify(String(req.body?.slug || nameEn || nameTh));
    if (db.getBandBySlug(slug)) {
      res.status(409).json({ error: 'band_slug_exists' });
      return;
    }
    const band = db.createBand({
      slug,
      nameTh: nameTh || nameEn,
      nameEn: nameEn || nameTh,
      description: String(req.body?.description ?? ''),
      accentColor: String(req.body?.accentColor || '#ff5e3a'),
    });
    fs.mkdirSync(path.join(libraryDir, slug), { recursive: true });
    res.status(201).json({ band });
  });

  router.patch('/bands/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const updated = db.updateBand(id, {
      nameTh: req.body?.nameTh,
      nameEn: req.body?.nameEn,
      description: req.body?.description,
      accentColor: req.body?.accentColor,
    });
    if (!updated) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json({ band: updated });
  });

  router.delete('/bands/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const ok = db.deleteBand(id);
    if (!ok) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/songs', requireAdmin, (req, res) => {
    const bandId = req.query.bandId ? Number(req.query.bandId) : undefined;
    const songs = db.listSongs({ bandId, includeDemo: true });
    res.json({ songs });
  });

  router.post('/songs', requireAdmin, (req, res) => {
    const bandId = Number(req.body?.bandId);
    const titleTh = String(req.body?.titleTh ?? '').trim();
    const titleEn = String(req.body?.titleEn ?? '').trim();
    if (!bandId || (!titleTh && !titleEn)) {
      res.status(400).json({ error: 'missing_required_fields' });
      return;
    }
    const aliases = Array.isArray(req.body?.aliases)
      ? req.body.aliases.map((a: unknown) => String(a).trim()).filter(Boolean)
      : String(req.body?.aliases ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

    const song = db.createSong({
      bandId,
      titleTh: titleTh || titleEn,
      titleEn: titleEn || '',
      aliases,
      album: String(req.body?.album ?? '').trim(),
      releaseYear: req.body?.releaseYear ? Number(req.body.releaseYear) : null,
      customStartSec:
        req.body?.customStartSec !== undefined && req.body?.customStartSec !== '' && req.body?.customStartSec !== null
          ? Number(req.body.customStartSec)
          : null,
    });
    res.status(201).json({ song });
  });

  router.patch('/songs/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const patch: Record<string, unknown> = {};
    if (req.body?.titleTh !== undefined) patch.titleTh = String(req.body.titleTh).trim();
    if (req.body?.titleEn !== undefined) patch.titleEn = String(req.body.titleEn).trim();
    if (req.body?.album !== undefined) patch.album = String(req.body.album).trim();
    if (req.body?.releaseYear !== undefined) {
      patch.releaseYear =
        req.body.releaseYear === '' || req.body.releaseYear === null
          ? null
          : Number(req.body.releaseYear);
    }
    if (req.body?.aliases !== undefined) {
      patch.aliases = Array.isArray(req.body.aliases)
        ? req.body.aliases.map((a: unknown) => String(a).trim()).filter(Boolean)
        : String(req.body.aliases)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    }
    if (req.body?.customStartSec !== undefined) {
      patch.customStartSec =
        req.body.customStartSec === '' || req.body.customStartSec === null
          ? null
          : Math.max(0, Number(req.body.customStartSec));
    }
    if (req.body?.youtubeVideoId !== undefined) {
      const rawYt = String(req.body.youtubeVideoId ?? '').trim();
      if (!rawYt) {
        patch.youtubeVideoId = null;
      } else {
        const parsed = parseYouTubeInput(rawYt);
        if (!parsed.videoId) {
          res.status(400).json({ error: 'invalid_youtube_url' });
          return;
        }
        patch.youtubeVideoId = parsed.videoId;
      }
    }

    const updated = db.updateSong(id, patch);
    if (!updated) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json({ song: updated });
  });

  router.delete('/songs/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const ok = db.deleteSong(id);
    if (!ok) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json({ ok: true });
  });

  router.delete('/demo-songs', requireAdmin, (_req, res) => {
    const removed = db.deleteAllDemoSongs();
    res.json({ ok: true, removed });
  });

  // Upload audio file (either attaching to an existing songId, or creating a new song in bandId)
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 80 * 1024 * 1024 },
  });

  router.post('/upload', requireAdmin, upload.single('audio'), async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'audio_file_required' });
        return;
      }

      // Multer decodes originalname as latin1 by default; recover UTF-8 for Thai filenames
      const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      if (!isSupportedAudioFile(originalName)) {
        res.status(400).json({ error: 'unsupported_audio_format' });
        return;
      }

      const songId = req.body?.songId ? Number(req.body.songId) : null;
      const bandId = req.body?.bandId ? Number(req.body.bandId) : null;

      let targetBandSlug = 'uploads';
      let existingSong = songId ? db.getSongById(songId) : null;

      if (existingSong) {
        targetBandSlug = existingSong.bandSlug;
      } else if (bandId) {
        const band = db.getBandById(bandId);
        if (!band) {
          res.status(404).json({ error: 'band_not_found' });
          return;
        }
        targetBandSlug = band.slug;
      } else {
        res.status(400).json({ error: 'band_or_song_required' });
        return;
      }

      const bandDir = path.join(libraryDir, targetBandSlug);
      fs.mkdirSync(bandDir, { recursive: true });

      const ext = path.extname(originalName).toLowerCase();
      const baseStem = path
        .basename(originalName, path.extname(originalName))
        .replace(/[/\\:*?"<>|]/g, '_')
        .trim();
      const safeFileName = `${baseStem || 'track'}-${Date.now().toString(36)}${ext}`;
      const savedPath = path.join(bandDir, safeFileName);
      fs.writeFileSync(savedPath, file.buffer);

      const probe = await probeAudioFile(savedPath, coversDir, `upload-${Date.now()}`);

      if (existingSong) {
        const updated = db.updateSong(existingSong.id, {
          audioPath: savedPath,
          coverPath: probe.coverPath ?? undefined,
          durationSec: probe.durationSec,
          autoStartSec: probe.autoStartSec,
          album: existingSong.album || probe.album || '',
          releaseYear: existingSong.releaseYear ?? probe.year ?? null,
        });
        res.json({ song: updated });
        return;
      }

      const titleTh = String(req.body?.titleTh || probe.title || baseStem).trim();
      const titleEn = String(req.body?.titleEn || '').trim();
      const aliases = String(req.body?.aliases || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const created = db.createSong({
        bandId: bandId!,
        titleTh,
        titleEn,
        aliases,
        album: String(req.body?.album || probe.album || '').trim(),
        releaseYear: req.body?.releaseYear ? Number(req.body.releaseYear) : (probe.year ?? null),
        audioPath: savedPath,
        coverPath: probe.coverPath,
        durationSec: probe.durationSec,
        autoStartSec: probe.autoStartSec,
        customStartSec:
          req.body?.customStartSec !== undefined && req.body?.customStartSec !== ''
            ? Number(req.body.customStartSec)
            : null,
        isDemo: false,
      });

      res.status(201).json({ song: created });
    } catch (err) {
      console.error('Upload error:', err);
      res.status(500).json({ error: 'upload_failed' });
    }
  });

  router.post('/rescan', requireAdmin, async (_req, res) => {
    try {
      const summary = await scanLibraryDirectory(db, libraryDir, coversDir);
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('Rescan error:', err);
      res.status(500).json({ error: 'rescan_failed' });
    }
  });

  /** Official YouTube Data API v3: search album playlists & music videos for a band. */
  router.get('/youtube/search', requireAdmin, async (req, res) => {
    const query = String(req.query.q ?? '').trim();
    const type = String(req.query.type ?? 'playlist');
    const apiKey = String(req.headers['x-youtube-api-key'] || youtubeApiKey || '').trim();
    if (!query) {
      res.status(400).json({ error: 'query_required' });
      return;
    }
    if (!apiKey) {
      res.status(400).json({ error: 'youtube_api_key_required' });
      return;
    }

    try {
      if (type === 'video') {
        const videos = await searchYouTubeMusicVideos(query, apiKey, 20);
        res.json({ videos });
      } else {
        const playlists = await searchYouTubePlaylists(`${query} album`, apiKey, 15);
        res.json({ playlists });
      }
    } catch (err) {
      console.error('YouTube search error:', err);
      res.status(502).json({ error: err instanceof Error ? err.message : 'youtube_search_failed' });
    }
  });

  /** Import all tracks from an official YouTube / YouTube Music playlist URL or ID into a band. */
  router.post('/youtube/import-playlist', requireAdmin, async (req, res) => {
    const bandId = Number(req.body?.bandId);
    const rawPlaylist = String(req.body?.playlistUrl ?? req.body?.playlistId ?? '').trim();
    const apiKey = String(req.headers['x-youtube-api-key'] || req.body?.apiKey || youtubeApiKey || '').trim();

    if (!bandId || !rawPlaylist) {
      res.status(400).json({ error: 'band_and_playlist_required' });
      return;
    }
    if (!apiKey) {
      res.status(400).json({ error: 'youtube_api_key_required' });
      return;
    }

    const parsed = parseYouTubeInput(rawPlaylist);
    const playlistId = parsed.playlistId || (!rawPlaylist.includes('http') ? rawPlaylist : null);
    if (!playlistId) {
      res.status(400).json({ error: 'invalid_playlist_url' });
      return;
    }

    try {
      const { playlistTitle, tracks } = await fetchYouTubePlaylistTracks(playlistId, apiKey, 100);
      const summary = importYouTubeTracksIntoBand(db, bandId, tracks, playlistTitle);
      res.json({ ok: true, playlistTitle, summary });
    } catch (err) {
      console.error('YouTube playlist import error:', err);
      res.status(502).json({ error: err instanceof Error ? err.message : 'youtube_import_failed' });
    }
  });

  /** Import one or many YouTube video URLs (works WITHOUT an API key using official YouTube oEmbed). */
  router.post('/youtube/import-urls', requireAdmin, async (req, res) => {
    const bandId = Number(req.body?.bandId);
    const rawText = String(req.body?.urls ?? '').trim();
    const defaultAlbum = String(req.body?.album ?? '').trim();

    if (!bandId || !rawText) {
      res.status(400).json({ error: 'band_and_urls_required' });
      return;
    }

    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const tracks = [];
    for (const line of lines.slice(0, 60)) {
      // Support either bare URL or "Custom Title | https://youtu.be/..."
      const parts = line.split('|').map((p) => p.trim());
      const urlCandidate = parts.length > 1 ? parts[parts.length - 1] : parts[0];
      const parsed = parseYouTubeInput(urlCandidate);
      if (!parsed.videoId) continue;

      if (parts.length > 1 && parts[0]) {
        tracks.push({
          videoId: parsed.videoId,
          rawTitle: parts[0],
          thumbnailUrl: `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`,
          album: defaultAlbum || undefined,
        });
      } else {
        const meta = await fetchYouTubeOEmbed(parsed.videoId);
        tracks.push({ ...meta, album: defaultAlbum || undefined });
      }
    }

    if (tracks.length === 0) {
      res.status(400).json({ error: 'no_valid_youtube_urls' });
      return;
    }

    const summary = importYouTubeTracksIntoBand(db, bandId, tracks, defaultAlbum);
    res.json({ ok: true, summary });
  });

  /** Preview a sliced clip (default 0.5s) at the song's active or custom start offset. */
  router.get('/songs/:id/preview', requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const song = db.getSongById(id);
    if (!song || !song.audioPath || !fs.existsSync(song.audioPath)) {
      res.status(404).json({ error: 'audio_not_found' });
      return;
    }

    const duration = Math.max(0.3, Math.min(15, Number(req.query.duration || 0.5)));
    const startSec =
      req.query.startSec !== undefined && req.query.startSec !== ''
        ? Math.max(0, Number(req.query.startSec))
        : song.customStartSec !== null
          ? song.customStartSec
          : song.autoStartSec;

    try {
      const clipPath = await getOrCreateClip(song.audioPath, startSec, duration, clipsCacheDir);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(clipPath).pipe(res);
    } catch (err) {
      console.error('Preview slice error:', err);
      res.status(500).json({ error: 'preview_failed' });
    }
  });

  return router;
}
