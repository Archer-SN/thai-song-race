import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseFile } from 'music-metadata';
import type { Song } from '@thai-song-race/shared';

const execFileAsync = promisify(execFile);

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.m4a',
  '.flac',
  '.ogg',
  '.wav',
  '.opus',
  '.webm',
  '.aac',
]);

export function isSupportedAudioFile(filename: string): boolean {
  return SUPPORTED_AUDIO_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

export interface AudioProbeInfo {
  durationSec: number;
  autoStartSec: number;
  title?: string;
  album?: string;
  year?: number;
  artist?: string;
}

/** Detect where leading silence ends so a 0.5s clip starts immediately on audio. */
export async function detectLeadingSilenceEnd(filePath: string): Promise<number> {
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      [
        '-hide_banner',
        '-i',
        filePath,
        '-t',
        '20',
        '-af',
        'silencedetect=noise=-35dB:d=0.08',
        '-f',
        'null',
        '-',
      ],
      { maxBuffer: 4 * 1024 * 1024 }
    );

    // Look for a silence interval starting near 0.0s
    const startMatch = stderr.match(/silence_start:\s*([0-9.]+)/);
    const endMatch = stderr.match(/silence_end:\s*([0-9.]+)/);

    if (startMatch && endMatch) {
      const silenceStart = Number(startMatch[1]);
      const silenceEnd = Number(endMatch[1]);
      if (Number.isFinite(silenceStart) && Number.isFinite(silenceEnd) && silenceStart <= 0.12) {
        return Math.min(Math.max(0, Number(silenceEnd.toFixed(2))), 15);
      }
    }
    return 0;
  } catch {
    return 0;
  }
}

export async function probeAudioFile(
  filePath: string,
  coverOutDir?: string,
  coverStem?: string
): Promise<AudioProbeInfo & { coverPath: string | null }> {
  let durationSec = 0;
  let title: string | undefined;
  let album: string | undefined;
  let year: number | undefined;
  let artist: string | undefined;
  let coverPath: string | null = null;

  try {
    const meta = await parseFile(filePath, { duration: true });
    if (meta.format.duration && Number.isFinite(meta.format.duration)) {
      durationSec = Number(meta.format.duration.toFixed(2));
    }
    title = meta.common.title?.trim() || undefined;
    album = meta.common.album?.trim() || undefined;
    year = meta.common.year || undefined;
    artist = meta.common.artist?.trim() || undefined;

    if (coverOutDir && coverStem && meta.common.picture && meta.common.picture.length > 0) {
      const pic = meta.common.picture[0];
      const ext = pic.format.includes('png') ? '.png' : '.jpg';
      const target = path.join(coverOutDir, `${coverStem}${ext}`);
      fs.writeFileSync(target, pic.data);
      coverPath = target;
    }
  } catch {
    // Fallback to ffprobe below if music-metadata fails
  }

  if (durationSec <= 0) {
    try {
      const { stdout } = await execFileAsync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ]);
      const parsed = Number(stdout.trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        durationSec = Number(parsed.toFixed(2));
      }
    } catch {
      durationSec = 20;
    }
  }

  const autoStartSec = await detectLeadingSilenceEnd(filePath);
  // Don't skip past track end
  const safeAutoStart = durationSec > 2 ? Math.min(autoStartSec, Math.max(0, durationSec - 2)) : 0;

  return {
    durationSec,
    autoStartSec: safeAutoStart,
    title,
    album,
    year,
    artist,
    coverPath,
  };
}

/** Resolve effective start timestamp for a song in intro or random mode. */
export function resolveSongStartSec(
  song: Pick<Song, 'autoStartSec' | 'customStartSec' | 'durationSec'>,
  mode: 'intro' | 'random',
  maxStageDurationSec: number
): number {
  const duration = song.durationSec ?? 30;
  const baseStart = song.customStartSec !== null ? song.customStartSec : song.autoStartSec;

  if (mode === 'intro') {
    const maxAllowed = Math.max(0, duration - Math.min(maxStageDurationSec, duration * 0.5));
    return Number(Math.min(Math.max(0, baseStart), maxAllowed).toFixed(2));
  }

  // Random segment: pick between 15% and 70% of track while leaving room for max stage duration
  const minStart = Math.max(baseStart, duration * 0.15);
  const maxStart = Math.max(minStart, Math.min(duration * 0.72, duration - maxStageDurationSec - 1));
  if (maxStart <= minStart + 0.5) {
    return Number(Math.max(0, baseStart).toFixed(2));
  }
  const picked = minStart + Math.random() * (maxStart - minStart);
  return Number(picked.toFixed(2));
}

/**
 * Slice and cache an opaque audio snippet via ffmpeg.
 * Strips all metadata (`-map_metadata -1`) so no song info leaks in headers or tags.
 */
export async function getOrCreateClip(
  audioPath: string,
  startSec: number,
  durationSec: number,
  clipsCacheDir: string
): Promise<string> {
  const stat = fs.statSync(audioPath);
  const key = crypto
    .createHash('sha256')
    .update(`${audioPath}|${stat.mtimeMs}|${stat.size}|${startSec.toFixed(2)}|${durationSec.toFixed(2)}`)
    .digest('hex')
    .slice(0, 24);

  const outPath = path.join(clipsCacheDir, `${key}.mp3`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 256) {
    return outPath;
  }

  const tmpPath = `${outPath}.${process.pid}.${Date.now()}.tmp.mp3`;
  const fadeOutDur = Math.min(0.05, durationSec * 0.12);
  const fadeOutStart = Math.max(0, durationSec - fadeOutDur);
  const fadeInDur = Math.min(0.015, durationSec * 0.05);

  await execFileAsync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-ss',
    startSec.toFixed(3),
    '-i',
    audioPath,
    '-t',
    durationSec.toFixed(3),
    '-vn',
    '-ac',
    '2',
    '-ar',
    '44100',
    '-b:a',
    '128k',
    '-af',
    `afade=t=in:st=0:d=${fadeInDur.toFixed(3)},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOutDur.toFixed(3)}`,
    '-map_metadata',
    '-1',
    tmpPath,
  ]);

  fs.renameSync(tmpPath, outPath);
  return outPath;
}
