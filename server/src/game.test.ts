import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import {
  filterPickerSongs,
  formatSongDisplay,
  type ClientToServerEvents,
  type PickerSong,
  type RoomSnapshot,
  type ServerToClientEvents,
} from '@thai-song-race/shared';
import { computeGuessScore } from './game/scoring.js';
import { detectLeadingSilenceEnd, getOrCreateClip } from './audio.js';
import {
  cleanYouTubeTrackTitle,
  importYouTubeTracksIntoBand,
  parseIso8601Duration,
  parseYouTubeInput,
} from './youtube.js';
import { createAppServer, type AppServerHandle } from './index.js';

const execFileAsync = promisify(execFile);

describe('Scoring formula', () => {
  it('rewards earlier stages, faster reactions, and streaks up to cap', () => {
    const fast05 = computeGuessScore({
      stageIndex: 0,
      reactionMs: 500,
      maxReactionMs: 12500,
      priorStreak: 0,
    });
    const slow05 = computeGuessScore({
      stageIndex: 0,
      reactionMs: 11000,
      maxReactionMs: 12500,
      priorStreak: 0,
    });
    const stage3WithStreak = computeGuessScore({
      stageIndex: 3,
      reactionMs: 2000,
      maxReactionMs: 16000,
      priorStreak: 10,
    });

    expect(fast05.basePoints).toBe(1000);
    expect(fast05.speedBonus).toBeGreaterThan(slow05.speedBonus);
    expect(fast05.total).toBeGreaterThan(slow05.total);
    expect(stage3WithStreak.basePoints).toBe(400);
    expect(stage3WithStreak.streakBonus).toBe(250);
  });
});

describe('Bilingual Thai/English autocomplete search', () => {
  const sample: PickerSong[] = [
    {
      id: 1,
      bandId: 1,
      bandNameTh: 'แทททูคัลเลอร์',
      bandNameEn: 'Tattoo Colour',
      titleTh: 'ขาหมู',
      titleEn: 'Kha Moo',
      aliases: ['Ka Moo', 'Pork Leg'],
    },
    {
      id: 2,
      bandId: 1,
      bandNameTh: 'แทททูคัลเลอร์',
      bandNameEn: 'Tattoo Colour',
      titleTh: 'โกหก',
      titleEn: 'Gohok',
      aliases: ['Liar', 'Ko Hok'],
    },
    {
      id: 3,
      bandId: 2,
      bandNameTh: 'โพลีแคท',
      bandNameEn: 'Polycat',
      titleTh: 'พบกันใหม่',
      titleEn: 'So Long',
      aliases: ['Phob Kan Mai'],
    },
  ];

  it('matches Thai, compact romanized, and English aliases', () => {
    expect(filterPickerSongs(sample, 'ขาหมู', false)[0]?.id).toBe(1);
    expect(filterPickerSongs(sample, 'khamoo', false)[0]?.id).toBe(1);
    expect(filterPickerSongs(sample, 'liar', false)[0]?.id).toBe(2);
    expect(filterPickerSongs(sample, 'polycat so', true)[0]?.id).toBe(3);
  });

  it('formats display with band suffix only in multi-band mode', () => {
    const single = formatSongDisplay(sample[0], false);
    expect(single.primary).toBe('ขาหมู');
    expect(single.secondary).toBe('Kha Moo');
    expect(single.bandLabel).toBeNull();

    const multi = formatSongDisplay(sample[0], true);
    expect(multi.bandLabel).toBe('Tattoo Colour');
  });
});

describe('FFmpeg silence trimming and 0.5s clip slicing', () => {
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsr-audio-test-'));
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('detects leading silence and slices cached 0.5s clips without metadata', async () => {
    const wavPath = path.join(tmpDir, 'padded.wav');
    // Generate 0.8s silence followed by 2.5s 440Hz tone
    await execFileAsync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo:d=0.8',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100:duration=2.5',
      '-filter_complex',
      '[0:a][1:a]concat=n=2:v=0:a=1[out]',
      '-map',
      '[out]',
      wavPath,
    ]);

    const silenceEnd = await detectLeadingSilenceEnd(wavPath);
    expect(silenceEnd).toBeGreaterThanOrEqual(0.65);
    expect(silenceEnd).toBeLessThanOrEqual(0.95);

    const clip1 = await getOrCreateClip(wavPath, silenceEnd, 0.5, tmpDir);
    const clip2 = await getOrCreateClip(wavPath, silenceEnd, 0.5, tmpDir);
    expect(clip1).toBe(clip2);
    expect(fs.existsSync(clip1)).toBe(true);
    expect(fs.statSync(clip1).size).toBeGreaterThan(500);
  });
});

describe('Multiplayer Race Server & Admin API integration', () => {
  let tmpDir: string;
  let server: AppServerHandle;
  let baseUrl: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsr-int-test-'));
    server = await createAppServer({
      dbPath: path.join(tmpDir, 'catalog.sqlite'),
      libraryDir: path.join(tmpDir, 'library'),
      clipsCacheDir: path.join(tmpDir, 'clips'),
      coversDir: path.join(tmpDir, 'covers'),
      demoAudioDir: path.join(tmpDir, 'demo-audio'),
      adminPassword: 'secret-test-password',
      seedDemoTracks: true,
      catalogSeedPath: null,
      clientDistDir: path.join(tmpDir, 'no-client'),
    });
    await new Promise<void>((resolve) => {
      server.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('seeds Tattoo Colour catalog + playable demo tracks and enforces Admin auth', async () => {
    const bandsRes = await fetch(`${baseUrl}/api/bands`);
    expect(bandsRes.status).toBe(200);
    const { bands } = (await bandsRes.json()) as { bands: Array<{ slug: string; playableSongs: number; totalSongs: number }> };
    const tc = bands.find((b) => b.slug === 'tattoo-colour');
    expect(tc).toBeDefined();
    expect(tc!.playableSongs).toBe(6);
    expect(tc!.totalSongs).toBeGreaterThanOrEqual(35);

    // Wrong admin password rejected
    const badLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    expect(badLogin.status).toBe(401);

    // Correct admin login works and can add a new Thai band + preview a 0.5s demo clip
    const goodLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'secret-test-password' }),
    });
    expect(goodLogin.status).toBe(200);
    const { token } = (await goodLogin.json()) as { token: string };

    const addBandRes = await fetch(`${baseUrl}/api/admin/bands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ nameTh: 'โพลีแคท', nameEn: 'Polycat', accentColor: '#f59e0b' }),
    });
    expect(addBandRes.status).toBe(201);

    const songsRes = await fetch(`${baseUrl}/api/admin/songs`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { songs } = (await songsRes.json()) as { songs: Array<{ id: number; isPlayable: boolean }> };
    const playable = songs.find((s) => s.isPlayable)!;
    const previewRes = await fetch(`${baseUrl}/api/admin/songs/${playable.id}/preview?token=${token}&duration=0.5`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get('content-type')).toContain('audio/mpeg');
  });

  it('runs a full 2-player race with preload sync, skip fast-forward, solve, reveal, podium, and play again', async () => {
    const host: Socket<ServerToClientEvents, ClientToServerEvents> = createClient(baseUrl);
    const friend: Socket<ServerToClientEvents, ClientToServerEvents> = createClient(baseUrl);

    const hostStates: RoomSnapshot[] = [];
    host.on('room:state', (s) => hostStates.push(s));

    const waitForState = (predicate: (s: RoomSnapshot) => boolean, timeoutMs = 6000) =>
      new Promise<RoomSnapshot>((resolve, reject) => {
        const existing = [...hostStates].reverse().find(predicate);
        if (existing) {
          resolve(existing);
          return;
        }
        const timer = setTimeout(() => reject(new Error('Timed out waiting for room state')), timeoutMs);
        const listener = (s: RoomSnapshot) => {
          if (predicate(s)) {
            clearTimeout(timer);
            host.off('room:state', listener);
            resolve(s);
          }
        };
        host.on('room:state', listener);
      });

    try {
      await Promise.all([
        new Promise<void>((r) => host.on('connect', () => r())),
        new Promise<void>((r) => friend.on('connect', () => r())),
      ]);

      const created = await new Promise<{ ok: true; roomCode: string; playerId: string; sessionToken: string }>((resolve) => {
        host.emit('room:create', { nickname: 'Archer' }, (res) => resolve(res as never));
      });
      expect(created.ok).toBe(true);

      const joined = await new Promise<{ ok: true; roomCode: string }>((resolve) => {
        friend.emit('room:join', { roomCode: created.roomCode, nickname: 'Friend' }, (res) => resolve(res as never));
      });
      expect(joined.ok).toBe(true);

      // Configure 1-round fast test match
      await new Promise<void>((resolve) => {
        host.emit(
          'room:update_settings',
          { roundCount: 1, graceSec: 2, revealSec: 3, includeDemo: true },
          () => resolve()
        );
      });

      await new Promise<void>((resolve) => {
        host.emit('room:start', () => resolve());
      });

      const loadingStage0 = await waitForState((s) => s.phase === 'loading_stage' && s.stage?.stageIndex === 0);
      expect(loadingStage0.stage?.clipDurationSec).toBe(0.5);

      // Opaque clip endpoint serves audio/mpeg with no-store
      const clipRes = await fetch(`${baseUrl}${loadingStage0.stage!.clipUrl}`);
      expect(clipRes.status).toBe(200);
      expect(clipRes.headers.get('content-type')).toContain('audio/mpeg');
      expect(clipRes.headers.get('cache-control')).toContain('no-store');

      // Both clients finish preloading -> triggers synchronized play_now
      host.emit('game:clip_ready', { clipToken: loadingStage0.stage!.clipToken });
      friend.emit('game:clip_ready', { clipToken: loadingStage0.stage!.clipToken });

      const playingStage0 = await waitForState((s) => s.phase === 'playing_stage' && s.stage?.stageIndex === 0);
      expect(playingStage0.stage?.playAtServerMs).not.toBeNull();

      // Both players skip stage 0 -> instant fast-forward to stage 1 (1s)
      host.emit('game:skip');
      friend.emit('game:skip');

      const loadingStage1 = await waitForState((s) => s.phase === 'loading_stage' && s.stage?.stageIndex === 1);
      expect(loadingStage1.stage?.clipDurationSec).toBe(1);

      host.emit('game:clip_ready', { clipToken: loadingStage1.stage!.clipToken });
      friend.emit('game:clip_ready', { clipToken: loadingStage1.stage!.clipToken });

      await waitForState((s) => s.phase === 'playing_stage' && s.stage?.stageIndex === 1);

      // Friend submits an invalid songId -> locked for stage 1; Host skips -> moves to stage 2 (2s)
      const wrongFeedback = await new Promise<{ correct: boolean; lockedUntilNextStage: boolean }>((resolve) => {
        friend.emit('game:guess', { songId: 999999 }, (fb) => resolve(fb));
      });
      expect(wrongFeedback.correct).toBe(false);
      expect(wrongFeedback.lockedUntilNextStage).toBe(true);

      // Have host advance to reveal by skipping all remaining stages
      host.emit('game:skip');
      const loadingStage2 = await waitForState((s) => s.phase === 'loading_stage' && s.stage?.stageIndex === 2);
      expect(loadingStage2.stage?.clipDurationSec).toBe(2);

      // Let host guess all playable songs across stages or test direct reveal on final skip
      // Fast-forward remaining stages to verify reveal -> podium -> play again
      for (let idx = 2; idx < 6; idx++) {
        const st = await waitForState((s) => s.phase === 'loading_stage' && s.stage?.stageIndex === idx);
        host.emit('game:clip_ready', { clipToken: st.stage!.clipToken });
        friend.emit('game:clip_ready', { clipToken: st.stage!.clipToken });
        await waitForState((s) => s.phase === 'playing_stage' && s.stage?.stageIndex === idx);
        host.emit('game:skip');
        friend.emit('game:skip');
      }

      const revealState = await waitForState((s) => s.phase === 'reveal');
      expect(revealState.reveal?.song.titleTh).toBeTruthy();

      // Host skips reveal -> podium
      host.emit('game:next_round');
      const podiumState = await waitForState((s) => s.phase === 'podium');
      expect(podiumState.history.length).toBe(1);

      // Play again -> back to lobby with both players still in room
      await new Promise<void>((resolve) => {
        host.emit('room:play_again', () => resolve());
      });
      const lobbyAgain = await waitForState((s) => s.phase === 'lobby' && s.history.length === 0);
      expect(lobbyAgain.players.length).toBe(2);
    } finally {
      host.disconnect();
      friend.disconnect();
    }
  });

  it('auto-links dropped Tattoo Colour audio files on rescan and supports session reconnect', async () => {
    // Drop a WAV named "ฟ้า.wav" into library/tattoo-colour and trigger admin rescan
    const tcDir = path.join(tmpDir, 'library', 'tattoo-colour');
    fs.mkdirSync(tcDir, { recursive: true });
    const fahWav = path.join(tcDir, 'ฟ้า.wav');
    await execFileAsync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=523.25:sample_rate=44100:duration=4',
      fahWav,
    ]);

    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'secret-test-password' }),
    });
    const { token } = (await loginRes.json()) as { token: string };

    const rescanRes = await fetch(`${baseUrl}/api/admin/rescan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(rescanRes.status).toBe(200);
    const { summary } = (await rescanRes.json()) as { summary: { songsLinked: number } };
    expect(summary.songsLinked).toBe(1);

    // Verify reconnect restores same playerId & host status
    const c1: Socket<ServerToClientEvents, ClientToServerEvents> = createClient(baseUrl);
    await new Promise<void>((r) => c1.on('connect', () => r()));
    const created = await new Promise<{ ok: true; roomCode: string; playerId: string; sessionToken: string }>((resolve) => {
      c1.emit('room:create', { nickname: 'Reconnector' }, (res) => resolve(res as never));
    });
    c1.disconnect();

    const c2: Socket<ServerToClientEvents, ClientToServerEvents> = createClient(baseUrl);
    await new Promise<void>((r) => c2.on('connect', () => r()));
    const rejoined = await new Promise<{ ok: true; playerId: string }>((resolve) => {
      c2.emit(
        'room:join',
        { roomCode: created.roomCode, nickname: 'Reconnector', sessionToken: created.sessionToken },
        (res) => resolve(res as never)
      );
    });
    expect(rejoined.ok).toBe(true);
    expect(rejoined.playerId).toBe(created.playerId);
    c2.disconnect();
  });

  it('parses YouTube/YouTube Music URLs, links seeded Tattoo Colour tracks, and runs a YouTube-streamed round', async () => {
    expect(parseYouTubeInput('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=PL12345')).toEqual({
      videoId: 'dQw4w9WgXcQ',
      playlistId: 'PL12345',
    });
    expect(parseYouTubeInput('https://youtu.be/abcDEF12345')).toEqual({
      videoId: 'abcDEF12345',
      playlistId: null,
    });
    expect(parseIso8601Duration('PT3M42S')).toBe(222);
    expect(cleanYouTubeTrackTitle('Tattoo Colour - ขาหมู [Official MV]', ['แทททูคัลเลอร์', 'Tattoo Colour'])).toBe(
      'ขาหมู'
    );

    const tc = server.db.getBandBySlug('tattoo-colour')!;
    const summary = importYouTubeTracksIntoBand(
      server.db,
      tc.id,
      [
        {
          videoId: 'TCKhaMoo123',
          rawTitle: 'Tattoo Colour - ขาหมู [Official MV]',
          durationSec: 230,
          album: 'ชุดที่ 8 จงเพราะ',
        },
      ],
      'ชุดที่ 8 จงเพราะ'
    );
    expect(summary.linked).toBe(1);
    expect(summary.created).toBe(0);

    // Run a solo room using ONLY non-demo songs (picking the YouTube-linked ขาหมู track)
    const solo: Socket<ServerToClientEvents, ClientToServerEvents> = createClient(baseUrl);
    const states: RoomSnapshot[] = [];
    solo.on('room:state', (s) => states.push(s));

    const waitState = (pred: (s: RoomSnapshot) => boolean, ms = 5000) =>
      new Promise<RoomSnapshot>((resolve, reject) => {
        const hit = [...states].reverse().find(pred);
        if (hit) return resolve(hit);
        const timer = setTimeout(() => reject(new Error('timeout')), ms);
        const fn = (s: RoomSnapshot) => {
          if (pred(s)) {
            clearTimeout(timer);
            solo.off('room:state', fn);
            resolve(s);
          }
        };
        solo.on('room:state', fn);
      });

    try {
      await new Promise<void>((r) => solo.on('connect', () => r()));
      await new Promise<void>((r) => {
        solo.emit('room:create', { nickname: 'YTSolo', isSolo: true }, () => r());
      });

      // Remove local audio from ฟ้า so only ขาหมู (YouTube) is playable when includeDemo=false
      const fah = server.db.listSongs({ bandId: tc.id, includeDemo: false }).find((s) => s.titleTh === 'ฟ้า');
      if (fah) server.db.updateSong(fah.id, { audioPath: null });

      await new Promise<void>((r) => {
        solo.emit('room:update_settings', { includeDemo: false, roundCount: 1 }, () => r());
      });
      await new Promise<void>((r) => {
        solo.emit('room:start', () => r());
      });

      const ytStage = await waitState((s) => s.phase === 'loading_stage' && s.stage?.sourceType === 'youtube');
      expect(ytStage.stage?.youtubeVideoId).toBe('TCKhaMoo123');
      expect(ytStage.stage?.clipDurationSec).toBe(0.5);

      solo.emit('game:clip_ready', { clipToken: ytStage.stage!.clipToken });
      const playing0 = await waitState((s) => s.phase === 'playing_stage' && s.stage?.stageIndex === 0);
      // Incremental gameplay updates omit bulky pickerSongs payload
      expect(playing0.pickerSongs).toBeUndefined();

      // Skipping stage 0 on YouTube jumps straight to playing_stage stage 1 (1s) without re-entering loading_stage!
      solo.emit('game:skip');
      const playing1 = await waitState((s) => s.phase === 'playing_stage' && s.stage?.stageIndex === 1);
      expect(playing1.stage?.clipDurationSec).toBe(1);
      expect(states.some((s) => s.phase === 'loading_stage' && s.stage?.stageIndex === 1 && s.stage?.sourceType === 'youtube')).toBe(false);

      // Solve with the exact YouTube-linked ขาหมู song!
      const khaMoo = (ytStage.pickerSongs ?? []).find((p) => p.titleTh === 'ขาหมู')!;
      const fb = await new Promise<{ correct: boolean; points: number }>((resolve) => {
        solo.emit('game:guess', { songId: khaMoo.id }, (res) => resolve(res));
      });
      expect(fb.correct).toBe(true);
      expect(fb.points).toBeGreaterThanOrEqual(800);

      const reveal = await waitState((s) => s.phase === 'reveal');
      expect(reveal.reveal?.sourceType).toBe('youtube');
      expect(reveal.reveal?.youtubeVideoId).toBe('TCKhaMoo123');
    } finally {
      solo.disconnect();
    }
  });

  it('hydrates a fresh database from portable server/catalog-seed.json', async () => {
    const seedTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsr-seed-test-'));
    const seededServer = await createAppServer({
      dbPath: path.join(seedTmp, 'catalog.sqlite'),
      libraryDir: path.join(seedTmp, 'library'),
      clipsCacheDir: path.join(seedTmp, 'clips'),
      coversDir: path.join(seedTmp, 'covers'),
      demoAudioDir: path.join(seedTmp, 'demo-audio'),
      seedDemoTracks: false,
      clientDistDir: path.join(seedTmp, 'no-client'),
    });
    try {
      const bands = seededServer.db.listBands(false);
      expect(bands.length).toBeGreaterThanOrEqual(4);
      const totalPlayable = bands.reduce((acc, b) => acc + b.playableSongs, 0);
      expect(totalPlayable).toBeGreaterThanOrEqual(490);
    } finally {
      await seededServer.close();
      fs.rmSync(seedTmp, { recursive: true, force: true });
    }
  });
});
