import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  DEFAULT_LADDER,
  DEFAULT_ROOM_SETTINGS,
  LADDER_PRESETS,
  type ClientToServerEvents,
  type GuessFeedback,
  type PlayerState,
  type PickerSong,
  type RevealState,
  type RoundHistoryEntry,
  type RoomPhase,
  type RoomSettings,
  type RoomSnapshot,
  type RoundHint,
  type RoundSolverSummary,
  type ServerToClientEvents,
  type Song,
  type StageState,
  type TrackSourceType,
} from '@thai-song-race/shared';
import type { CatalogDB } from '../db.js';
import { getOrCreateClip, resolveSongStartSec } from '../audio.js';
import { computeGuessScore } from './scoring.js';

export type TypedIO = Server<ClientToServerEvents, ServerToClientEvents>;
export type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const ROOM_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_PLAYERS_PER_ROOM = 16;
const HOST_TRANSFER_DELAY_MS = 15_000;
const PRELOAD_TIMEOUT_MS = 2_200;
const YOUTUBE_PRELOAD_TIMEOUT_MS = 2_000;
const SYNC_LEAD_MS = 220;
const ROOM_IDLE_CLEANUP_MS = 5 * 60_000;

interface InternalPlayer extends PlayerState {
  socketId: string | null;
  sessionToken: string;
  joinedOrder: number;
  disconnectedAt: number | null;
}

interface InternalRound {
  roundNumber: number;
  song: Song;
  sourceType: TrackSourceType;
  startSec: number;
  stageIndex: number;
  stageToken: string;
  stageClipUrl: string | null;
  readyPlayerIds: Set<string>;
  playAtServerMs: number | null;
  stageEndsAtServerMs: number | null;
  graceEndsAtServerMs: number | null;
  solvers: RoundSolverSummary[];
}

interface InternalRoom {
  code: string;
  phase: RoomPhase;
  isSolo: boolean;
  settings: RoomSettings;
  players: Map<string, InternalPlayer>; // keyed by playerId
  nextJoinOrder: number;
  cachedPlayableCount: number;
  cachedPickerSongs: PickerSong[];
  songQueue: Song[];
  currentRound: InternalRound | null;
  reveal: RevealState | null;
  history: RoundHistoryEntry[];
  stageTimer: NodeJS.Timeout | null;
  preloadTimer: NodeJS.Timeout | null;
  revealTimer: NodeJS.Timeout | null;
  hostTransferTimer: NodeJS.Timeout | null;
  idleCleanupTimer: NodeJS.Timeout | null;
}

export interface ClipTokenEntry {
  filePath: string;
  expiresAt: number;
}

function generateRoomCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += ROOM_CODE_CHARS[crypto.randomInt(ROOM_CODE_CHARS.length)];
    }
    if (!existing.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function sanitizeNickname(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  return trimmed.slice(0, 24);
}

export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly socketToMembership = new Map<string, { roomCode: string; playerId: string }>();
  private readonly clipTokens = new Map<string, ClipTokenEntry>();
  private readonly clipSweepInterval: NodeJS.Timeout;

  constructor(
    private readonly io: TypedIO,
    private readonly db: CatalogDB,
    private readonly clipsCacheDir: string
  ) {
    this.clipSweepInterval = setInterval(() => this.sweepExpiredClipTokens(), 60_000);
    this.clipSweepInterval.unref();
  }

  destroy(): void {
    clearInterval(this.clipSweepInterval);
    for (const room of this.rooms.values()) {
      this.clearAllRoomTimers(room);
    }
    this.rooms.clear();
  }

  /** Register an opaque single-use/short-lived audio clip URL with zero song metadata. */
  registerClipToken(filePath: string, ttlMs = 120_000): string {
    const token = crypto.randomBytes(16).toString('hex');
    this.clipTokens.set(token, { filePath, expiresAt: Date.now() + ttlMs });
    return token;
  }

  resolveClipToken(token: string): string | null {
    const entry = this.clipTokens.get(token);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.clipTokens.delete(token);
      return null;
    }
    return entry.filePath;
  }

  private sweepExpiredClipTokens(): void {
    const now = Date.now();
    for (const [token, entry] of this.clipTokens.entries()) {
      if (now > entry.expiresAt) this.clipTokens.delete(token);
    }
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  attachSocket(socket: TypedSocket): void {
    socket.on('room:create', (payload, cb) => {
      const nickname = sanitizeNickname(payload.nickname || '');
      if (!nickname) {
        cb({ ok: false, error: 'nickname_required' });
        return;
      }

      this.leaveCurrentRoom(socket);

      const code = generateRoomCode(new Set(this.rooms.keys()));
      const bands = this.db.listBands(true);
      const tattoo = bands.find((b) => b.slug === 'tattoo-colour') ?? bands[0];
      const defaultBandIds = tattoo ? [tattoo.id] : [];

      // Default includeDemo = true only if selected band has no real songs yet, else default false
      const hasRealSongs = tattoo
        ? this.db.getPlayableSongsForBands([tattoo.id], false).length > 0
        : false;

      const settings: RoomSettings = {
        ...DEFAULT_ROOM_SETTINGS,
        bandIds: defaultBandIds,
        includeDemo: !hasRealSongs,
        stageDurations: [...DEFAULT_LADDER],
      };

      const playerId = crypto.randomUUID();
      const sessionToken = payload.sessionToken || crypto.randomBytes(16).toString('hex');

      const player: InternalPlayer = {
        id: playerId,
        nickname,
        isHost: true,
        connected: true,
        isSpectator: false,
        score: 0,
        streak: 0,
        bestStreak: 0,
        correctCount: 0,
        roundStatus: 'idle',
        solvedStageIndex: null,
        solvedReactionMs: null,
        lastRoundPoints: 0,
        joinedMidGame: false,
        socketId: socket.id,
        sessionToken,
        joinedOrder: 1,
        disconnectedAt: null,
      };

      const room: InternalRoom = {
        code,
        phase: 'lobby',
        isSolo: Boolean(payload.isSolo),
        settings,
        players: new Map([[playerId, player]]),
        nextJoinOrder: 2,
        cachedPlayableCount: 0,
        cachedPickerSongs: [],
        songQueue: [],
        currentRound: null,
        reveal: null,
        history: [],
        stageTimer: null,
        preloadTimer: null,
        revealTimer: null,
        hostTransferTimer: null,
        idleCleanupTimer: null,
      };

      this.refreshRoomCatalogCache(room);
      this.rooms.set(code, room);
      this.socketToMembership.set(socket.id, { roomCode: code, playerId });
      socket.join(code);

      cb({ ok: true, roomCode: code, playerId, sessionToken });
      this.broadcastRoomState(room, true);
    });

    socket.on('room:join', (payload, cb) => {
      const code = (payload.roomCode || '').trim().toUpperCase();
      const room = this.rooms.get(code);
      if (!room) {
        cb({ ok: false, error: 'room_not_found' });
        return;
      }

      if (room.idleCleanupTimer) {
        clearTimeout(room.idleCleanupTimer);
        room.idleCleanupTimer = null;
      }

      // Check for sessionToken reconnect first!
      if (payload.sessionToken) {
        const existing = Array.from(room.players.values()).find(
          (p) => p.sessionToken === payload.sessionToken
        );
        if (existing) {
          this.leaveCurrentRoom(socket);
          if (existing.socketId && existing.socketId !== socket.id) {
            this.socketToMembership.delete(existing.socketId);
          }
          existing.socketId = socket.id;
          existing.connected = true;
          existing.disconnectedAt = null;
          if (payload.nickname && sanitizeNickname(payload.nickname)) {
            existing.nickname = sanitizeNickname(payload.nickname);
          }

          if (existing.isHost && room.hostTransferTimer) {
            clearTimeout(room.hostTransferTimer);
            room.hostTransferTimer = null;
          }

          this.socketToMembership.set(socket.id, { roomCode: code, playerId: existing.id });
          socket.join(code);
          cb({ ok: true, roomCode: code, playerId: existing.id, sessionToken: existing.sessionToken });
          this.broadcastRoomState(room, true);
          return;
        }
      }

      if (room.isSolo) {
        cb({ ok: false, error: 'room_is_solo' });
        return;
      }

      const nickname = sanitizeNickname(payload.nickname || '');
      if (!nickname) {
        cb({ ok: false, error: 'nickname_required' });
        return;
      }

      if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
        cb({ ok: false, error: 'room_full' });
        return;
      }

      this.leaveCurrentRoom(socket);

      const playerId = crypto.randomUUID();
      const sessionToken = payload.sessionToken || crypto.randomBytes(16).toString('hex');
      const isMidGame = room.phase !== 'lobby' && room.phase !== 'podium';
      const asSpectator = Boolean(payload.asSpectator);

      const player: InternalPlayer = {
        id: playerId,
        nickname,
        isHost: false,
        connected: true,
        isSpectator: asSpectator,
        score: 0,
        streak: 0,
        bestStreak: 0,
        correctCount: 0,
        roundStatus: isMidGame || asSpectator ? 'spectating' : 'idle',
        solvedStageIndex: null,
        solvedReactionMs: null,
        lastRoundPoints: 0,
        joinedMidGame: isMidGame && !asSpectator,
        socketId: socket.id,
        sessionToken,
        joinedOrder: room.nextJoinOrder++,
        disconnectedAt: null,
      };

      room.players.set(playerId, player);
      this.socketToMembership.set(socket.id, { roomCode: code, playerId });
      socket.join(code);

      cb({ ok: true, roomCode: code, playerId, sessionToken });
      this.io.to(code).emit('room:toast', {
        type: 'info',
        messageKey: isMidGame ? 'toast.joinedMidGame' : 'toast.playerJoined',
        params: { name: nickname },
      });
      this.broadcastRoomState(room, true);
    });

    socket.on('room:leave', () => {
      this.leaveCurrentRoom(socket, true);
    });

    socket.on('room:update_settings', (patch, cb) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx || !ctx.player.isHost) {
        cb?.({ ok: false, error: 'host_only' });
        return;
      }
      if (ctx.room.phase !== 'lobby') {
        cb?.({ ok: false, error: 'lobby_only' });
        return;
      }

      const next: RoomSettings = { ...ctx.room.settings };
      if (Array.isArray(patch.bandIds)) {
        next.bandIds = patch.bandIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
      }
      if (typeof patch.includeDemo === 'boolean') {
        next.includeDemo = patch.includeDemo;
      }
      if (typeof patch.roundCount === 'number') {
        next.roundCount = Math.max(0, Math.min(50, Math.floor(patch.roundCount)));
      }
      if (patch.ladderPreset && patch.ladderPreset !== 'custom' && LADDER_PRESETS[patch.ladderPreset]) {
        next.ladderPreset = patch.ladderPreset;
        next.stageDurations = [...LADDER_PRESETS[patch.ladderPreset]];
      } else if (Array.isArray(patch.stageDurations) && patch.stageDurations.length >= 2) {
        const cleaned = patch.stageDurations
          .map(Number)
          .filter((d) => Number.isFinite(d) && d >= 0.3 && d <= 30)
          .slice(0, 8);
        if (cleaned.length >= 2) {
          cleaned.sort((a, b) => a - b);
          next.ladderPreset = 'custom';
          next.stageDurations = cleaned;
        }
      }
      if (patch.startMode === 'intro' || patch.startMode === 'random') {
        next.startMode = patch.startMode;
      }
      if (typeof patch.suddenDeath === 'boolean') {
        next.suddenDeath = patch.suddenDeath;
      }
      if (typeof patch.showHints === 'boolean') {
        next.showHints = patch.showHints;
      }
      if (typeof patch.stageThinkSec === 'number') {
        next.stageThinkSec = Math.max(5, Math.min(25, Math.floor(patch.stageThinkSec)));
      }
      if (typeof patch.graceSec === 'number') {
        next.graceSec = Math.max(2, Math.min(12, Math.floor(patch.graceSec)));
      }
      if (typeof patch.revealSec === 'number') {
        next.revealSec = Math.max(3, Math.min(15, Math.floor(patch.revealSec)));
      }

      ctx.room.settings = next;
      this.refreshRoomCatalogCache(ctx.room);
      cb?.({ ok: true });
      this.broadcastRoomState(ctx.room, true);
    });

    socket.on('room:start', async (cb) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx || !ctx.player.isHost) {
        cb?.({ ok: false, error: 'host_only' });
        return;
      }
      if (ctx.room.phase !== 'lobby') {
        cb?.({ ok: false, error: 'already_started' });
        return;
      }

      const playable = this.db.getPlayableSongsForBands(
        ctx.room.settings.bandIds,
        ctx.room.settings.includeDemo
      );
      if (playable.length === 0) {
        cb?.({ ok: false, error: 'no_playable_songs' });
        return;
      }

      const shuffled = shuffleArray(playable);
      const count =
        ctx.room.settings.roundCount === 0
          ? shuffled.length
          : Math.min(ctx.room.settings.roundCount, shuffled.length);

      ctx.room.songQueue = shuffled.slice(0, count);
      ctx.room.history = [];
      ctx.room.reveal = null;

      for (const p of ctx.room.players.values()) {
        p.score = 0;
        p.streak = 0;
        p.bestStreak = 0;
        p.correctCount = 0;
        p.lastRoundPoints = 0;
        p.joinedMidGame = false;
        p.solvedStageIndex = null;
        p.solvedReactionMs = null;
        p.roundStatus = p.isSpectator ? 'spectating' : 'idle';
      }

      this.refreshRoomCatalogCache(ctx.room);
      cb?.({ ok: true });
      await this.startRound(ctx.room, 1);
    });

    socket.on('room:play_again', (cb) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx || !ctx.player.isHost) {
        cb?.({ ok: false, error: 'host_only' });
        return;
      }
      this.clearAllRoomTimers(ctx.room);
      ctx.room.phase = 'lobby';
      ctx.room.songQueue = [];
      ctx.room.currentRound = null;
      ctx.room.reveal = null;
      ctx.room.history = [];
      for (const p of ctx.room.players.values()) {
        p.score = 0;
        p.streak = 0;
        p.bestStreak = 0;
        p.correctCount = 0;
        p.lastRoundPoints = 0;
        p.solvedStageIndex = null;
        p.solvedReactionMs = null;
        p.joinedMidGame = false;
        p.roundStatus = p.isSpectator ? 'spectating' : 'idle';
      }
      this.refreshRoomCatalogCache(ctx.room);
      cb?.({ ok: true });
      this.broadcastRoomState(ctx.room, true);
    });

    socket.on('game:clip_ready', ({ clipToken }) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return;
      const { room, player } = ctx;
      if (room.phase !== 'loading_stage' || !room.currentRound) return;
      if (room.currentRound.stageToken !== clipToken) return;

      room.currentRound.readyPlayerIds.add(player.id);
      const activePlayers = this.getActiveConnectedPlayers(room);
      if (activePlayers.every((p) => room.currentRound!.readyPlayerIds.has(p.id))) {
        this.beginSynchronizedPlayback(room);
      }
    });

    socket.on('game:guess', ({ songId, clientReactionMs }, cb) => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) {
        cb({
          correct: false,
          points: 0,
          basePoints: 0,
          speedBonus: 0,
          streakBonus: 0,
          reactionMs: 0,
          lockedUntilNextStage: false,
          reason: 'not_in_room',
        });
        return;
      }

      const { room, player } = ctx;
      const round = room.currentRound;
      if (!round || (room.phase !== 'playing_stage' && room.phase !== 'grace')) {
        cb({
          correct: false,
          points: 0,
          basePoints: 0,
          speedBonus: 0,
          streakBonus: 0,
          reactionMs: 0,
          lockedUntilNextStage: false,
          reason: 'not_accepting_guesses',
        });
        return;
      }

      if (player.isSpectator || player.joinedMidGame || player.roundStatus !== 'ready') {
        cb({
          correct: false,
          points: 0,
          basePoints: 0,
          speedBonus: 0,
          streakBonus: 0,
          reactionMs: 0,
          lockedUntilNextStage: player.roundStatus === 'wrong_stage',
          reason: 'already_acted',
        });
        return;
      }

      const now = Date.now();
      const playAt = round.playAtServerMs ?? now;
      const serverReactionMs = Math.max(0, now - playAt);
      let reactionMs = serverReactionMs;
      if (
        typeof clientReactionMs === 'number' &&
        Number.isFinite(clientReactionMs) &&
        clientReactionMs >= 0 &&
        Math.abs(clientReactionMs - serverReactionMs) <= 800
      ) {
        reactionMs = Math.round(clientReactionMs);
      }

      const clipDurationSec = room.settings.stageDurations[round.stageIndex];
      const maxReactionMs = clipDurationSec * 1000 + room.settings.stageThinkSec * 1000;

      if (songId === round.song.id) {
        const breakdown = computeGuessScore({
          stageIndex: round.stageIndex,
          reactionMs,
          maxReactionMs,
          priorStreak: player.streak,
        });

        player.roundStatus = 'correct';
        player.score += breakdown.total;
        player.streak += 1;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        player.correctCount += 1;
        player.solvedStageIndex = round.stageIndex;
        player.solvedReactionMs = reactionMs;
        player.lastRoundPoints = breakdown.total;

        const isFirst = round.solvers.length === 0;
        const summary: RoundSolverSummary = {
          playerId: player.id,
          nickname: player.nickname,
          stageIndex: round.stageIndex,
          clipDurationSec,
          reactionMs,
          points: breakdown.total,
          rank: round.solvers.length + 1,
        };
        round.solvers.push(summary);

        cb({
          correct: true,
          points: breakdown.total,
          basePoints: breakdown.basePoints,
          speedBonus: breakdown.speedBonus,
          streakBonus: breakdown.streakBonus,
          reactionMs,
          lockedUntilNextStage: false,
        });

        this.io.to(room.code).emit('game:player_solved', {
          playerId: player.id,
          nickname: player.nickname,
          stageIndex: round.stageIndex,
          reactionMs,
          points: breakdown.total,
          isFirst,
        });

        const allDone = this.areAllActivePlayersDoneStage(room);
        if (room.settings.suddenDeath || room.isSolo || allDone) {
          void this.enterRevealPhase(room);
        } else if (isFirst) {
          this.enterGraceCountdown(room);
        } else {
          this.broadcastRoomState(room);
        }
      } else {
        player.roundStatus = 'wrong_stage';
        cb({
          correct: false,
          points: 0,
          basePoints: 0,
          speedBonus: 0,
          streakBonus: 0,
          reactionMs,
          lockedUntilNextStage: true,
        });

        this.checkStageFastForward(room);
      }
    });

    socket.on('game:skip', () => {
      const ctx = this.getSocketContext(socket);
      if (!ctx) return;
      const { room, player } = ctx;
      if (!room.currentRound || (room.phase !== 'playing_stage' && room.phase !== 'grace')) return;
      if (player.isSpectator || player.joinedMidGame || player.roundStatus !== 'ready') return;

      player.roundStatus = 'skipped';
      this.checkStageFastForward(room);
    });

    socket.on('game:next_round', () => {
      const ctx = this.getSocketContext(socket);
      if (!ctx || !ctx.player.isHost) return;
      if (ctx.room.phase !== 'reveal') return;
      if (ctx.room.revealTimer) {
        clearTimeout(ctx.room.revealTimer);
        ctx.room.revealTimer = null;
      }
      void this.advanceAfterReveal(ctx.room);
    });

    socket.on('disconnect', () => {
      this.leaveCurrentRoom(socket, false);
    });
  }

  private getSocketContext(socket: TypedSocket): { room: InternalRoom; player: InternalPlayer } | null {
    const membership = this.socketToMembership.get(socket.id);
    if (!membership) return null;
    const room = this.rooms.get(membership.roomCode);
    if (!room) return null;
    const player = room.players.get(membership.playerId);
    if (!player) return null;
    return { room, player };
  }

  private leaveCurrentRoom(socket: TypedSocket, explicitLeave = false): void {
    const membership = this.socketToMembership.get(socket.id);
    if (!membership) return;
    this.socketToMembership.delete(socket.id);

    const room = this.rooms.get(membership.roomCode);
    if (!room) return;
    socket.leave(room.code);

    const player = room.players.get(membership.playerId);
    if (!player) return;

    if (explicitLeave) {
      room.players.delete(player.id);
      if (player.isHost) {
        this.transferHostImmediately(room);
      }
    } else {
      player.connected = false;
      player.socketId = null;
      player.disconnectedAt = Date.now();
      if (player.isHost) {
        this.scheduleHostTransfer(room, player.id);
      }
    }

    const connectedCount = Array.from(room.players.values()).filter((p) => p.connected).length;
    if (connectedCount === 0) {
      if (room.players.size === 0) {
        this.clearAllRoomTimers(room);
        this.rooms.delete(room.code);
        return;
      }
      if (!room.idleCleanupTimer) {
        room.idleCleanupTimer = setTimeout(() => {
          const stillEmpty = Array.from(room.players.values()).every((p) => !p.connected);
          if (stillEmpty) {
            this.clearAllRoomTimers(room);
            this.rooms.delete(room.code);
          }
        }, ROOM_IDLE_CLEANUP_MS);
      }
    } else {
      // Check if disconnect unblocked preload or stage fast-forward
      if (room.phase === 'loading_stage' && room.currentRound) {
        const active = this.getActiveConnectedPlayers(room);
        if (active.length > 0 && active.every((p) => room.currentRound!.readyPlayerIds.has(p.id))) {
          this.beginSynchronizedPlayback(room);
          return;
        }
      } else if (room.phase === 'playing_stage' || room.phase === 'grace') {
        this.checkStageFastForward(room);
        return;
      }
    }

    this.broadcastRoomState(room);
  }

  private scheduleHostTransfer(room: InternalRoom, departingHostId: string): void {
    if (room.hostTransferTimer) clearTimeout(room.hostTransferTimer);
    room.hostTransferTimer = setTimeout(() => {
      room.hostTransferTimer = null;
      const oldHost = room.players.get(departingHostId);
      if (oldHost && oldHost.connected) return;
      this.transferHostImmediately(room);
      this.broadcastRoomState(room);
    }, HOST_TRANSFER_DELAY_MS);
  }

  private transferHostImmediately(room: InternalRoom): void {
    for (const p of room.players.values()) p.isHost = false;
    const candidates = Array.from(room.players.values())
      .filter((p) => p.connected)
      .sort((a, b) => a.joinedOrder - b.joinedOrder);
    if (candidates.length > 0) {
      candidates[0].isHost = true;
      this.io.to(room.code).emit('room:toast', {
        type: 'info',
        messageKey: 'toast.hostTransferred',
        params: { name: candidates[0].nickname },
      });
    }
  }

  private getActiveConnectedPlayers(room: InternalRoom): InternalPlayer[] {
    return Array.from(room.players.values()).filter(
      (p) => p.connected && !p.isSpectator && !p.joinedMidGame
    );
  }

  private areAllActivePlayersDoneStage(room: InternalRoom): boolean {
    const active = this.getActiveConnectedPlayers(room);
    if (active.length === 0) return true;
    return active.every((p) => p.roundStatus !== 'ready');
  }

  private checkStageFastForward(room: InternalRoom): void {
    if (!room.currentRound) return;
    if (!this.areAllActivePlayersDoneStage(room)) {
      this.broadcastRoomState(room);
      return;
    }

    if (room.phase === 'grace' || room.currentRound.solvers.length > 0) {
      void this.enterRevealPhase(room);
      return;
    }

    const nextStageIndex = room.currentRound.stageIndex + 1;
    if (nextStageIndex < room.settings.stageDurations.length) {
      void this.startStage(room, nextStageIndex);
    } else {
      void this.enterRevealPhase(room);
    }
  }

  private async startRound(room: InternalRoom, roundNumber: number): Promise<void> {
    this.clearRoundTimers(room);
    const song = room.songQueue[roundNumber - 1];
    if (!song || !song.sourceType) {
      room.phase = 'podium';
      room.currentRound = null;
      this.broadcastRoomState(room);
      return;
    }

    // Activate any players who joined mid-game during the previous round
    for (const p of room.players.values()) {
      p.lastRoundPoints = 0;
      p.solvedStageIndex = null;
      p.solvedReactionMs = null;
      if (p.joinedMidGame && !p.isSpectator) {
        p.joinedMidGame = false;
      }
      p.roundStatus = p.isSpectator ? 'spectating' : 'ready';
    }

    const maxStageSec = room.settings.stageDurations[room.settings.stageDurations.length - 1] ?? 12;
    const startSec = resolveSongStartSec(song, room.settings.startMode, maxStageSec);

    room.reveal = null;
    room.currentRound = {
      roundNumber,
      song,
      sourceType: song.sourceType,
      startSec,
      stageIndex: 0,
      stageToken: '',
      stageClipUrl: null,
      readyPlayerIds: new Set(),
      playAtServerMs: null,
      stageEndsAtServerMs: null,
      graceEndsAtServerMs: null,
      solvers: [],
    };

    await this.startStage(room, 0);
  }

  private async startStage(room: InternalRoom, stageIndex: number): Promise<void> {
    this.clearRoundTimers(room);
    const round = room.currentRound;
    if (!round) return;

    const clipDurationSec = room.settings.stageDurations[stageIndex];
    if (!clipDurationSec) {
      await this.enterRevealPhase(room);
      return;
    }

    let token: string;
    let stageClipUrl: string | null = null;

    if (round.sourceType === 'local' && round.song.audioPath) {
      let clipPath: string;
      try {
        clipPath = await getOrCreateClip(
          round.song.audioPath,
          round.startSec,
          clipDurationSec,
          this.clipsCacheDir
        );
      } catch (err) {
        console.error('Failed to slice clip:', err);
        await this.enterRevealPhase(room);
        return;
      }

      // Pre-warm next stage in background so transitions are instant
      const nextDuration = room.settings.stageDurations[stageIndex + 1];
      if (nextDuration && round.song.audioPath) {
        void getOrCreateClip(
          round.song.audioPath,
          round.startSec,
          nextDuration,
          this.clipsCacheDir
        ).catch(() => {});
      }

      token = this.registerClipToken(clipPath, 120_000);
      stageClipUrl = `/api/clips/${token}`;
    } else if (round.sourceType === 'youtube' && round.song.youtubeVideoId) {
      token = `yt-${crypto.randomBytes(12).toString('hex')}`;
      stageClipUrl = null;
    } else {
      await this.enterRevealPhase(room);
      return;
    }

    round.stageIndex = stageIndex;
    round.stageToken = token;
    round.stageClipUrl = stageClipUrl;
    round.readyPlayerIds = new Set();
    round.playAtServerMs = null;
    round.stageEndsAtServerMs = null;
    round.graceEndsAtServerMs = null;

    // Unlock players who guessed wrong or skipped on the previous stage
    for (const p of room.players.values()) {
      if (!p.isSpectator && !p.joinedMidGame && p.roundStatus !== 'correct') {
        p.roundStatus = 'ready';
      }
    }

    // For YouTube stages 1..N of the same song, the video is already loaded on every client:
    // skip the "Syncing..." barrier completely so 0.5s -> 1s -> 2s -> 4s -> 7s -> 12s is instant!
    if (round.sourceType === 'youtube' && stageIndex > 0) {
      room.phase = 'loading_stage';
      this.beginSynchronizedPlayback(room);
      return;
    }

    room.phase = 'loading_stage';
    this.broadcastRoomState(room, stageIndex === 0 && round.roundNumber === 1);

    // Cap preload wait so one stalled connection never freezes the room
    const preloadTimeout =
      round.sourceType === 'youtube' ? YOUTUBE_PRELOAD_TIMEOUT_MS : PRELOAD_TIMEOUT_MS;
    room.preloadTimer = setTimeout(() => {
      if (room.phase === 'loading_stage' && room.currentRound?.stageToken === token) {
        this.beginSynchronizedPlayback(room);
      }
    }, preloadTimeout);
  }

  private beginSynchronizedPlayback(room: InternalRoom): void {
    if (room.preloadTimer) {
      clearTimeout(room.preloadTimer);
      room.preloadTimer = null;
    }
    const round = room.currentRound;
    if (!round || room.phase !== 'loading_stage') return;

    const clipDurationSec = room.settings.stageDurations[round.stageIndex];
    const playAtServerMs = Date.now() + SYNC_LEAD_MS;
    const stageDurationMs = clipDurationSec * 1000 + room.settings.stageThinkSec * 1000;
    const stageEndsAtServerMs = playAtServerMs + stageDurationMs;

    round.playAtServerMs = playAtServerMs;
    round.stageEndsAtServerMs = stageEndsAtServerMs;
    room.phase = 'playing_stage';

    // Broadcast updated stage snapshot BEFORE game:play_now so clients always have
    // the exact new clipDurationSec/startSec/youtubeVideoId ready when play_now fires.
    this.broadcastRoomState(room);
    this.io.to(room.code).emit('game:play_now', {
      clipToken: round.stageToken,
      playAtServerMs,
      stageEndsAtServerMs,
    });

    const waitMs = Math.max(500, stageEndsAtServerMs - Date.now());
    room.stageTimer = setTimeout(() => {
      if (!room.currentRound || room.currentRound.stageToken !== round.stageToken) return;
      if (room.currentRound.solvers.length > 0) {
        void this.enterRevealPhase(room);
        return;
      }
      const nextStageIndex = round.stageIndex + 1;
      if (nextStageIndex < room.settings.stageDurations.length) {
        void this.startStage(room, nextStageIndex);
      } else {
        void this.enterRevealPhase(room);
      }
    }, waitMs);
  }

  private enterGraceCountdown(room: InternalRoom): void {
    const round = room.currentRound;
    if (!round) return;
    if (room.stageTimer) {
      clearTimeout(room.stageTimer);
      room.stageTimer = null;
    }

    const graceMs = room.settings.graceSec * 1000;
    round.graceEndsAtServerMs = Date.now() + graceMs;
    room.phase = 'grace';
    this.broadcastRoomState(room);

    room.stageTimer = setTimeout(() => {
      if (room.phase === 'grace' && room.currentRound?.roundNumber === round.roundNumber) {
        void this.enterRevealPhase(room);
      }
    }, graceMs);
  }

  private async enterRevealPhase(room: InternalRoom): Promise<void> {
    this.clearRoundTimers(room);
    const round = room.currentRound;
    if (!round) return;

    // Reset streaks for active players who failed to solve this song
    const solverIds = new Set(round.solvers.map((s) => s.playerId));
    for (const p of room.players.values()) {
      if (!p.isSpectator && !p.joinedMidGame && !solverIds.has(p.id)) {
        p.streak = 0;
      }
    }

    // Create a ~7s reveal snippet for local audio (YouTube streams directly on Reveal)
    let revealClipUrl: string | null = round.stageClipUrl;
    if (round.sourceType === 'local' && round.song.audioPath) {
      try {
        const revealDuration = Math.min(8, Math.max(5, room.settings.revealSec + 1));
        const revealPath = await getOrCreateClip(
          round.song.audioPath,
          round.startSec,
          revealDuration,
          this.clipsCacheDir
        );
        const revealToken = this.registerClipToken(revealPath, 60_000);
        revealClipUrl = `/api/clips/${revealToken}`;
      } catch {
        // Fallback to last stage clip
      }
    }

    const nextStartsAtServerMs = Date.now() + room.settings.revealSec * 1000;
    room.reveal = {
      roundNumber: round.roundNumber,
      totalRounds: room.songQueue.length,
      sourceType: round.sourceType,
      song: {
        id: round.song.id,
        titleTh: round.song.titleTh,
        titleEn: round.song.titleEn,
        bandNameTh: round.song.bandNameTh,
        bandNameEn: round.song.bandNameEn,
        album: round.song.album,
        releaseYear: round.song.releaseYear,
        coverUrl: round.song.coverUrl,
      },
      revealClipUrl,
      youtubeVideoId: round.sourceType === 'youtube' ? round.song.youtubeVideoId : null,
      startSec: round.startSec,
      solvers: [...round.solvers],
      nextStartsAtServerMs,
    };

    room.history.push({
      roundNumber: round.roundNumber,
      songTitleTh: round.song.titleTh,
      songTitleEn: round.song.titleEn,
      bandNameTh: round.song.bandNameTh,
      bandNameEn: round.song.bandNameEn,
      fastestSolver: round.solvers[0] ?? null,
      solversCount: round.solvers.length,
    });

    room.phase = 'reveal';
    this.broadcastRoomState(room);

    room.revealTimer = setTimeout(() => {
      void this.advanceAfterReveal(room);
    }, room.settings.revealSec * 1000);
  }

  private async advanceAfterReveal(room: InternalRoom): Promise<void> {
    this.clearRoundTimers(room);
    const currentNumber = room.currentRound?.roundNumber ?? 0;
    if (currentNumber < room.songQueue.length) {
      await this.startRound(room, currentNumber + 1);
    } else {
      room.phase = 'podium';
      room.currentRound = null;
      room.reveal = null;
      this.broadcastRoomState(room);
    }
  }

  private buildHint(room: InternalRoom, round: InternalRound): RoundHint | null {
    if (!room.settings.showHints) return null;
    if (round.stageIndex < 3) return null;
    if (round.stageIndex === 3) {
      return round.song.releaseYear ? { releaseYear: round.song.releaseYear } : null;
    }
    return {
      album: round.song.album || undefined,
      releaseYear: round.song.releaseYear,
    };
  }

  private refreshRoomCatalogCache(room: InternalRoom): void {
    room.cachedPlayableCount = this.db.getPlayableSongsForBands(
      room.settings.bandIds,
      room.settings.includeDemo
    ).length;
    room.cachedPickerSongs = this.db.getPickerSongsForBands(
      room.settings.bandIds,
      room.settings.includeDemo
    );
  }

  private buildSnapshot(room: InternalRoom, includeCatalog = false): RoomSnapshot {
    const players: PlayerState[] = Array.from(room.players.values())
      .sort((a, b) => b.score - a.score || a.joinedOrder - b.joinedOrder)
      .map((p) => ({
        id: p.id,
        nickname: p.nickname,
        isHost: p.isHost,
        connected: p.connected,
        isSpectator: p.isSpectator,
        score: p.score,
        streak: p.streak,
        bestStreak: p.bestStreak,
        correctCount: p.correctCount,
        roundStatus: p.roundStatus,
        solvedStageIndex: p.solvedStageIndex,
        solvedReactionMs: p.solvedReactionMs,
        lastRoundPoints: p.lastRoundPoints,
        joinedMidGame: p.joinedMidGame,
      }));

    let stage: StageState | null = null;
    if (
      room.currentRound &&
      (room.phase === 'loading_stage' || room.phase === 'playing_stage' || room.phase === 'grace')
    ) {
      const r = room.currentRound;
      stage = {
        roundNumber: r.roundNumber,
        totalRounds: room.songQueue.length,
        stageIndex: r.stageIndex,
        stageDurations: [...room.settings.stageDurations],
        clipDurationSec: room.settings.stageDurations[r.stageIndex],
        sourceType: r.sourceType,
        clipToken: r.stageToken,
        clipUrl: r.stageClipUrl,
        youtubeVideoId: r.sourceType === 'youtube' ? r.song.youtubeVideoId : null,
        startSec: r.startSec,
        hint: this.buildHint(room, r),
        playAtServerMs: r.playAtServerMs,
        stageEndsAtServerMs: r.stageEndsAtServerMs,
        graceEndsAtServerMs: r.graceEndsAtServerMs,
        firstSolverName: r.solvers[0]?.nickname ?? null,
      };
    }

    return {
      code: room.code,
      phase: room.phase,
      isSolo: room.isSolo,
      isMultiBand: room.settings.bandIds.length > 1,
      settings: room.settings,
      players,
      availablePlayableCount: room.cachedPlayableCount,
      ...(includeCatalog ? { pickerSongs: room.cachedPickerSongs } : {}),
      stage,
      reveal: room.reveal,
      history: room.history,
      serverTimeMs: Date.now(),
    };
  }

  private broadcastRoomState(room: InternalRoom, includeCatalog = false): void {
    this.io.to(room.code).emit('room:state', this.buildSnapshot(room, includeCatalog));
  }

  private clearRoundTimers(room: InternalRoom): void {
    if (room.stageTimer) {
      clearTimeout(room.stageTimer);
      room.stageTimer = null;
    }
    if (room.preloadTimer) {
      clearTimeout(room.preloadTimer);
      room.preloadTimer = null;
    }
    if (room.revealTimer) {
      clearTimeout(room.revealTimer);
      room.revealTimer = null;
    }
  }

  private clearAllRoomTimers(room: InternalRoom): void {
    this.clearRoundTimers(room);
    if (room.hostTransferTimer) {
      clearTimeout(room.hostTransferTimer);
      room.hostTransferTimer = null;
    }
    if (room.idleCleanupTimer) {
      clearTimeout(room.idleCleanupTimer);
      room.idleCleanupTimer = null;
    }
  }
}
