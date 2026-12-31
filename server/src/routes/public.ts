import fs from 'node:fs';
import { Router } from 'express';
import type { CatalogDB } from '../db.js';
import type { RoomManager } from '../game/roomManager.js';

export function createPublicRouter(db: CatalogDB, roomManager: RoomManager): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      rooms: roomManager.getRoomCount(),
      serverTimeMs: Date.now(),
    });
  });

  router.get('/bands', (req, res) => {
    const includeDemo = req.query.includeDemo !== 'false';
    const bands = db.listBands(includeDemo);
    res.json({ bands });
  });

  /** Opaque tokenized clip endpoint: returns sliced MP3 with zero song metadata. */
  router.get('/clips/:token', (req, res) => {
    const token = req.params.token;
    const filePath = roomManager.resolveClipToken(token);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(filePath).pipe(res);
  });

  /** Cover art endpoint (only referenced during reveal phase and Admin UI). */
  router.get('/covers/:songId', (req, res) => {
    const songId = Number(req.params.songId);
    if (!Number.isInteger(songId)) {
      res.status(400).end();
      return;
    }
    const coverPath = db.getSongCoverPath(songId);
    if (!coverPath || !fs.existsSync(coverPath)) {
      res.status(404).end();
      return;
    }
    const contentType = coverPath.endsWith('.png') ? 'image/png' : 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    fs.createReadStream(coverPath).pipe(res);
  });

  return router;
}
