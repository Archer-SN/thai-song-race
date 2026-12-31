import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Workspace root is two levels up from server/src or server/dist
export const ROOT_DIR = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function resolveDir(envValue: string | undefined, fallbackRelative: string): string {
  if (!envValue) return path.resolve(ROOT_DIR, fallbackRelative);
  return path.isAbsolute(envValue) ? envValue : path.resolve(ROOT_DIR, envValue);
}

export const config = {
  port: Number(process.env.PORT || 3000),
  adminPassword: process.env.ADMIN_PASSWORD || 'changeme',
  libraryDir: resolveDir(process.env.LIBRARY_DIR, 'library'),
  dataDir: resolveDir(process.env.DATA_DIR, 'data'),
  seedDemoTracks: process.env.SEED_DEMO_TRACKS !== 'false',
  youtubeApiKey: (process.env.YOUTUBE_API_KEY || '').trim(),
  catalogSeedPath: path.resolve(ROOT_DIR, 'server', 'catalog-seed.json'),
  clientDistDir: path.resolve(ROOT_DIR, 'client', 'dist'),
};

export const paths = {
  dbPath: path.join(config.dataDir, 'catalog.sqlite'),
  clipsCacheDir: path.join(config.dataDir, 'clips'),
  coversDir: path.join(config.dataDir, 'covers'),
  demoAudioDir: path.join(config.dataDir, 'demo-audio'),
};

export function ensureRuntimeDirs(): void {
  for (const dir of [
    config.libraryDir,
    config.dataDir,
    paths.clipsCacheDir,
    paths.coversDir,
    paths.demoAudioDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
