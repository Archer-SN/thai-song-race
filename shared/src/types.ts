export type Language = 'th' | 'en';

export type StartMode = 'intro' | 'random';

export type LadderPresetId = 'classic' | 'turbo' | 'chill' | 'custom';

export const LADDER_PRESETS: Record<Exclude<LadderPresetId, 'custom'>, number[]> = {
  classic: [0.5, 1, 2, 4, 7, 12],
  turbo: [0.5, 0.8, 1.5, 3, 5, 8],
  chill: [0.5, 1.5, 3, 6, 10, 15],
};

export const DEFAULT_LADDER = [...LADDER_PRESETS.classic];
export const STAGE_BASE_POINTS = [1000, 800, 600, 400, 250, 150];
export const MAX_SPEED_BONUS = 200;
export const STREAK_BONUS_STEP = 50;
export const MAX_STREAK_BONUS = 250;

export interface Band {
  id: number;
  slug: string;
  nameTh: string;
  nameEn: string;
  description: string;
  accentColor: string;
  isDemo: boolean;
  totalSongs: number;
  playableSongs: number;
  createdAt: string;
}

export type TrackSourceType = 'local' | 'youtube';

export interface Song {
  id: number;
  bandId: number;
  bandSlug: string;
  bandNameTh: string;
  bandNameEn: string;
  titleTh: string;
  titleEn: string;
  aliases: string[];
  album: string;
  releaseYear: number | null;
  audioPath: string | null;
  youtubeVideoId: string | null;
  sourceType: TrackSourceType | null;
  coverUrl: string | null;
  durationSec: number | null;
  autoStartSec: number;
  customStartSec: number | null;
  isDemo: boolean;
  isPlayable: boolean;
}

/** Public picker item sent to clients for autocomplete (contains NO audio paths or timestamps). */
export interface PickerSong {
  id: number;
  bandId: number;
  bandNameTh: string;
  bandNameEn: string;
  titleTh: string;
  titleEn: string;
  aliases: string[];
}

export interface RoomSettings {
  bandIds: number[];
  includeDemo: boolean;
  roundCount: number; // 0 = All playable songs
  ladderPreset: LadderPresetId;
  stageDurations: number[];
  startMode: StartMode;
  suddenDeath: boolean;
  showHints: boolean;
  stageThinkSec: number; // default 12
  graceSec: number; // default 5
  revealSec: number; // default 6
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  bandIds: [],
  includeDemo: true,
  roundCount: 10,
  ladderPreset: 'classic',
  stageDurations: [...DEFAULT_LADDER],
  startMode: 'intro',
  suddenDeath: false,
  showHints: false,
  stageThinkSec: 12,
  graceSec: 5,
  revealSec: 6,
};

export type RoomPhase =
  | 'lobby'
  | 'loading_stage'
  | 'playing_stage'
  | 'grace'
  | 'reveal'
  | 'podium';

export type PlayerRoundStatus =
  | 'idle'
  | 'spectating'
  | 'ready'
  | 'correct'
  | 'wrong_stage'
  | 'skipped';

export interface PlayerState {
  id: string;
  nickname: string;
  isHost: boolean;
  connected: boolean;
  isSpectator: boolean;
  score: number;
  streak: number;
  bestStreak: number;
  correctCount: number;
  roundStatus: PlayerRoundStatus;
  solvedStageIndex: number | null;
  solvedReactionMs: number | null;
  lastRoundPoints: number;
  joinedMidGame: boolean;
}

export interface RoundHint {
  album?: string;
  releaseYear?: number | null;
}

export interface StageState {
  roundNumber: number; // 1-based
  totalRounds: number;
  stageIndex: number; // 0-based
  stageDurations: number[];
  clipDurationSec: number;
  sourceType: TrackSourceType;
  clipToken: string;
  clipUrl: string | null;
  youtubeVideoId: string | null;
  startSec: number;
  hint: RoundHint | null;
  playAtServerMs: number | null; // synchronized start timestamp
  stageEndsAtServerMs: number | null;
  graceEndsAtServerMs: number | null;
  firstSolverName: string | null;
}

export interface RoundSolverSummary {
  playerId: string;
  nickname: string;
  stageIndex: number;
  clipDurationSec: number;
  reactionMs: number;
  points: number;
  rank: number;
}

export interface RevealState {
  roundNumber: number;
  totalRounds: number;
  sourceType: TrackSourceType;
  song: {
    id: number;
    titleTh: string;
    titleEn: string;
    bandNameTh: string;
    bandNameEn: string;
    album: string;
    releaseYear: number | null;
    coverUrl: string | null;
  };
  revealClipUrl: string | null;
  youtubeVideoId: string | null;
  startSec: number;
  solvers: RoundSolverSummary[];
  nextStartsAtServerMs: number;
}

export interface RoundHistoryEntry {
  roundNumber: number;
  songTitleTh: string;
  songTitleEn: string;
  bandNameTh: string;
  bandNameEn: string;
  fastestSolver: RoundSolverSummary | null;
  solversCount: number;
}

export interface RoomSnapshot {
  code: string;
  phase: RoomPhase;
  isSolo: boolean;
  isMultiBand: boolean;
  settings: RoomSettings;
  players: PlayerState[];
  availablePlayableCount: number;
  /** Sent when room catalog changes (create/join/settings/start); omitted on high-frequency updates. */
  pickerSongs?: PickerSong[];
  stage: StageState | null;
  reveal: RevealState | null;
  history: RoundHistoryEntry[];
  serverTimeMs: number;
}

export interface GuessFeedback {
  correct: boolean;
  points: number;
  basePoints: number;
  speedBonus: number;
  streakBonus: number;
  reactionMs: number;
  lockedUntilNextStage: boolean;
  reason?: string;
}

export interface ClientToServerEvents {
  'room:create': (
    payload: { nickname: string; isSolo?: boolean; sessionToken?: string },
    cb: (res: { ok: true; roomCode: string; playerId: string; sessionToken: string } | { ok: false; error: string }) => void
  ) => void;
  'room:join': (
    payload: { roomCode: string; nickname: string; sessionToken?: string; asSpectator?: boolean },
    cb: (res: { ok: true; roomCode: string; playerId: string; sessionToken: string } | { ok: false; error: string }) => void
  ) => void;
  'room:leave': () => void;
  'room:update_settings': (
    settings: Partial<RoomSettings>,
    cb?: (res: { ok: boolean; error?: string }) => void
  ) => void;
  'room:start': (cb?: (res: { ok: boolean; error?: string }) => void) => void;
  'room:play_again': (cb?: (res: { ok: boolean; error?: string }) => void) => void;
  'game:clip_ready': (payload: { clipToken: string }) => void;
  'game:guess': (
    payload: { songId: number; clientReactionMs?: number },
    cb: (feedback: GuessFeedback) => void
  ) => void;
  'game:skip': () => void;
  'game:next_round': () => void;
}

export interface ServerToClientEvents {
  'room:state': (snapshot: RoomSnapshot) => void;
  'room:toast': (payload: { type: 'info' | 'success' | 'warning' | 'error'; messageKey: string; params?: Record<string, string | number> }) => void;
  'game:play_now': (payload: { clipToken: string; playAtServerMs: number; stageEndsAtServerMs: number }) => void;
  'game:player_solved': (payload: { playerId: string; nickname: string; stageIndex: number; reactionMs: number; points: number; isFirst: boolean }) => void;
  'room:closed': (payload: { reason: string }) => void;
}
