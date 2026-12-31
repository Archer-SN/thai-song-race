import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@thai-song-race/shared';
import { config, ensureRuntimeDirs, paths } from './config.js';
import { CatalogDB } from './db.js';
import { seedInitialCatalog } from './seed.js';
import { scanLibraryDirectory } from './scanner.js';
import { RoomManager } from './game/roomManager.js';
import { createPublicRouter } from './routes/public.js';
import { createAdminRouter } from './routes/admin.js';

export interface AppServerHandle {
  app: express.Express;
  httpServer: http.Server;
  io: Server<ClientToServerEvents, ServerToClientEvents>;
  db: CatalogDB;
  roomManager: RoomManager;
  close: () => Promise<void>;
}

export async function createAppServer(overrides?: {
  dbPath?: string;
  libraryDir?: string;
  clipsCacheDir?: string;
  coversDir?: string;
  demoAudioDir?: string;
  adminPassword?: string;
  seedDemoTracks?: boolean;
  youtubeApiKey?: string;
  catalogSeedPath?: string | null;
  clientDistDir?: string;
}): Promise<AppServerHandle> {
  const dbPath = overrides?.dbPath ?? paths.dbPath;
  const libraryDir = overrides?.libraryDir ?? config.libraryDir;
  const clipsCacheDir = overrides?.clipsCacheDir ?? paths.clipsCacheDir;
  const coversDir = overrides?.coversDir ?? paths.coversDir;
  const demoAudioDir = overrides?.demoAudioDir ?? paths.demoAudioDir;
  const adminPassword = overrides?.adminPassword ?? config.adminPassword;
  const seedDemoTracks = overrides?.seedDemoTracks ?? config.seedDemoTracks;
  const youtubeApiKey = overrides?.youtubeApiKey ?? config.youtubeApiKey;
  const catalogSeedPath =
    overrides?.catalogSeedPath !== undefined ? overrides.catalogSeedPath : config.catalogSeedPath;
  const clientDistDir = overrides?.clientDistDir ?? config.clientDistDir;

  for (const dir of [path.dirname(dbPath), libraryDir, clipsCacheDir, coversDir, demoAudioDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new CatalogDB(dbPath);
  await seedInitialCatalog(db, demoAudioDir, seedDemoTracks, catalogSeedPath);
  await scanLibraryDirectory(db, libraryDir, coversDir);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  const httpServer = http.createServer(app);
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: '*' },
  });

  const roomManager = new RoomManager(io, db, clipsCacheDir);
  io.on('connection', (socket) => {
    roomManager.attachSocket(socket);
  });

  app.use('/api', createPublicRouter(db, roomManager));
  app.use(
    '/api/admin',
    createAdminRouter({
      db,
      adminPassword,
      libraryDir,
      clipsCacheDir,
      coversDir,
      youtubeApiKey,
    })
  );

  // Serve built frontend on the same port in production
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get(/^(?!\/api\/|\/socket\.io\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  const close = async () => {
    roomManager.destroy();
    await new Promise<void>((resolve) => io.close(() => resolve()));
    db.close();
  };

  return { app, httpServer, io, db, roomManager, close };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join('src', 'index.ts')) ||
  (process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('dist', 'index.js')));

function getLanUrls(port: number): string[] {
  const urls: string[] = [];
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs || /^(lo|docker|br-|veth|tun|tap)/i.test(name)) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port} (${name})`);
      }
    }
  }
  return urls;
}

if (isMain) {
  ensureRuntimeDirs();
  createAppServer()
    .then(({ httpServer }) => {
      httpServer.listen(config.port, '0.0.0.0', () => {
        console.log(`🎵 Thai Song Race listening on http://localhost:${config.port}`);
        for (const url of getLanUrls(config.port)) {
          console.log(`📱 Mobile / LAN: ${url}`);
        }
        console.log(`📁 Library folder: ${config.libraryDir}`);
        console.log(`🔐 Admin UI: http://localhost:${config.port}/admin`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
