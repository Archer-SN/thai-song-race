import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  GuessFeedback,
  RoomSettings,
  RoomSnapshot,
  ServerToClientEvents,
} from '@thai-song-race/shared';
import { soundEngine } from '../audio/soundEngine';
import { youtubeEngine, type YouTubePlaybackIssue } from '../audio/youtubeEngine';

const STORAGE_SESSION_KEY = 'tsr_session_v1';

interface SavedSession {
  roomCode: string;
  playerId: string;
  sessionToken: string;
  nickname: string;
}

function loadSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    if (parsed.roomCode && parsed.sessionToken) return parsed;
  } catch {
    // Ignore storage errors
  }
  return null;
}

function saveSession(session: SavedSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(STORAGE_SESSION_KEY);
    } else {
      localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage errors
  }
}

export interface ToastNotice {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  messageKey: string;
  params?: Record<string, string | number>;
}

export function useRoomSocket() {
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0); // serverMs - localMs
  const [isClipPlaying, setIsClipPlaying] = useState(false);
  const [playbackIssue, setPlaybackIssue] = useState<YouTubePlaybackIssue>(null);
  const [lastPlayLocalMs, setLastPlayLocalMs] = useState<number | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const lastPreloadedTokenRef = useRef<string | null>(null);
  const lastPlayedTokenRef = useRef<string | null>(null);
  const lastRevealKeyRef = useRef<string | null>(null);
  const clockOffsetRef = useRef(0);
  const latestStageRef = useRef<RoomSnapshot['stage']>(null);

  const pushToast = useCallback(
    (toast: Omit<ToastNotice, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  useEffect(() => {
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
      // Start with polling so connections succeed immediately behind proxies that don't forward
      // WebSocket Upgrade headers (e.g. OpenResty/Nginx), then upgrade to WebSocket automatically.
      transports: ['polling', 'websocket'],
      tryAllTransports: true,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setConnectionError(null);
      // Auto-reconnect into previous room after phone refresh / brief drop
      const saved = loadSavedSession();
      if (saved) {
        socket.emit(
          'room:join',
          {
            roomCode: saved.roomCode,
            nickname: saved.nickname,
            sessionToken: saved.sessionToken,
          },
          (res) => {
            if (res.ok) {
              setPlayerId(res.playerId);
              saveSession({
                roomCode: res.roomCode,
                playerId: res.playerId,
                sessionToken: res.sessionToken,
                nickname: saved.nickname,
              });
            } else {
              saveSession(null);
            }
          }
        );
      }
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('connect_error', (err) => {
      setConnected(false);
      setConnectionError(err.message || 'Connection failed');
    });

    socket.on('room:state', (snapshot) => {
      const offset = snapshot.serverTimeMs - Date.now();
      clockOffsetRef.current = offset;
      setClockOffsetMs(offset);
      latestStageRef.current = snapshot.stage;
      setRoom((prev) => ({
        ...snapshot,
        pickerSongs: snapshot.pickerSongs ?? prev?.pickerSongs ?? [],
      }));

      // Handle stage clip preload (Local Web Audio or YouTube IFrame stream)
      if (snapshot.phase === 'loading_stage' && snapshot.stage) {
        const { clipToken, clipUrl, sourceType, youtubeVideoId, startSec } = snapshot.stage;
        if (lastPreloadedTokenRef.current !== clipToken) {
          lastPreloadedTokenRef.current = clipToken;
          soundEngine.stopAll();
          youtubeEngine.stop();
          setIsClipPlaying(false);
          setPlaybackIssue(null);

          if (sourceType === 'youtube' && youtubeVideoId) {
            void youtubeEngine.prepareVideo(youtubeVideoId, startSec).then(() => {
              socket.emit('game:clip_ready', { clipToken });
            });
          } else if (clipUrl) {
            void soundEngine.preloadClip(clipToken, clipUrl).then(() => {
              socket.emit('game:clip_ready', { clipToken });
            });
          } else {
            socket.emit('game:clip_ready', { clipToken });
          }
        }
      }

      // Handle reveal audio / video playback
      if (snapshot.phase === 'reveal' && snapshot.reveal) {
        const revealKey =
          snapshot.reveal.sourceType === 'youtube'
            ? `yt:${snapshot.reveal.youtubeVideoId}:${snapshot.reveal.roundNumber}`
            : `local:${snapshot.reveal.revealClipUrl}`;
        if (lastRevealKeyRef.current !== revealKey) {
          lastRevealKeyRef.current = revealKey;
          setIsClipPlaying(false);
          if (snapshot.reveal.sourceType === 'youtube' && snapshot.reveal.youtubeVideoId) {
            soundEngine.stopAll();
            void youtubeEngine.playReveal(
              snapshot.reveal.youtubeVideoId,
              snapshot.reveal.startSec
            );
          } else if (snapshot.reveal.revealClipUrl) {
            youtubeEngine.stop();
            soundEngine.playRevealUrl(snapshot.reveal.revealClipUrl);
          }
        }
      } else if (snapshot.phase === 'podium') {
        soundEngine.stopAll();
        youtubeEngine.stop();
        setIsClipPlaying(false);
        soundEngine.playSfx('podium');
      } else if (snapshot.phase === 'lobby') {
        soundEngine.stopAll();
        youtubeEngine.stop();
        setIsClipPlaying(false);
        lastPreloadedTokenRef.current = null;
        lastPlayedTokenRef.current = null;
        lastRevealKeyRef.current = null;
      }
    });

    socket.on('game:play_now', ({ clipToken, playAtServerMs }) => {
      if (lastPlayedTokenRef.current === clipToken) return;
      lastPlayedTokenRef.current = clipToken;

      const targetLocalMs = playAtServerMs - clockOffsetRef.current;
      const delayMs = Math.max(0, targetLocalMs - Date.now());
      const st = latestStageRef.current;

      if (st && st.sourceType === 'youtube' && st.youtubeVideoId) {
        setPlaybackIssue(null);
        youtubeEngine.playSnippet(
          st.youtubeVideoId,
          st.startSec,
          st.clipDurationSec,
          delayMs,
          () => {
            setIsClipPlaying(true);
            setPlaybackIssue(null);
            setLastPlayLocalMs(Date.now());
          },
          () => {
            setIsClipPlaying(false);
          },
          (issue) => {
            setPlaybackIssue(issue);
          }
        );
      } else {
        const clipUrl = `/api/clips/${clipToken}`;
        void soundEngine.playClip(
          clipToken,
          clipUrl,
          delayMs,
          () => {
            setIsClipPlaying(true);
            setLastPlayLocalMs(Date.now());
          },
          () => {
            setIsClipPlaying(false);
          }
        );
      }
    });

    socket.on('game:player_solved', ({ isFirst }) => {
      if (isFirst) {
        soundEngine.playSfx('grace');
      }
    });

    socket.on('room:toast', (toast) => {
      pushToast(toast);
    });

    return () => {
      soundEngine.stopAll();
      youtubeEngine.stop();
      socket.disconnect();
    };
  }, [pushToast]);

  const createRoom = useCallback(async (nickname: string, isSolo = false) => {
    youtubeEngine.unlock();
    await soundEngine.unlock();
    return new Promise<{ ok: boolean; roomCode?: string; error?: string }>((resolve) => {
      const socket = socketRef.current;
      if (!socket) {
        resolve({ ok: false, error: 'not_connected' });
        return;
      }
      socket.emit('room:create', { nickname, isSolo }, (res) => {
        if (res.ok) {
          setPlayerId(res.playerId);
          saveSession({
            roomCode: res.roomCode,
            playerId: res.playerId,
            sessionToken: res.sessionToken,
            nickname,
          });
          resolve({ ok: true, roomCode: res.roomCode });
        } else {
          resolve({ ok: false, error: res.error });
        }
      });
    });
  }, []);

  const joinRoom = useCallback(async (roomCode: string, nickname: string) => {
    youtubeEngine.unlock();
    await soundEngine.unlock();
    return new Promise<{ ok: boolean; roomCode?: string; error?: string }>((resolve) => {
      const socket = socketRef.current;
      if (!socket) {
        resolve({ ok: false, error: 'not_connected' });
        return;
      }
      const saved = loadSavedSession();
      const sessionToken =
        saved && saved.roomCode === roomCode.trim().toUpperCase()
          ? saved.sessionToken
          : undefined;
      socket.emit('room:join', { roomCode, nickname, sessionToken }, (res) => {
        if (res.ok) {
          setPlayerId(res.playerId);
          saveSession({
            roomCode: res.roomCode,
            playerId: res.playerId,
            sessionToken: res.sessionToken,
            nickname,
          });
          resolve({ ok: true, roomCode: res.roomCode });
        } else {
          resolve({ ok: false, error: res.error });
        }
      });
    });
  }, []);

  const leaveRoom = useCallback(() => {
    soundEngine.stopAll();
    youtubeEngine.stop();
    saveSession(null);
    socketRef.current?.emit('room:leave');
    setRoom(null);
    setPlayerId(null);
    setIsClipPlaying(false);
    // Clean ?room= param from URL
    if (window.location.search.includes('room=')) {
      window.history.replaceState({}, '', '/');
    }
  }, []);

  const updateSettings = useCallback((patch: Partial<RoomSettings>) => {
    socketRef.current?.emit('room:update_settings', patch);
  }, []);

  const startGame = useCallback(async () => {
    youtubeEngine.unlock();
    await soundEngine.unlock();
    return new Promise<{ ok: boolean; error?: string }>((resolve) => {
      socketRef.current?.emit('room:start', (res) => resolve(res));
    });
  }, []);

  const playAgain = useCallback(() => {
    socketRef.current?.emit('room:play_again');
  }, []);

  const submitGuess = useCallback(
    (songId: number) => {
      return new Promise<GuessFeedback>((resolve) => {
        const clientReactionMs =
          lastPlayLocalMs !== null ? Math.max(0, Date.now() - lastPlayLocalMs) : undefined;
        socketRef.current?.emit('game:guess', { songId, clientReactionMs }, (feedback) => {
          soundEngine.playSfx(feedback.correct ? 'correct' : 'wrong');
          resolve(feedback);
        });
      });
    },
    [lastPlayLocalMs]
  );

  const skipStage = useCallback(() => {
    socketRef.current?.emit('game:skip');
  }, []);

  const nextRoundNow = useCallback(() => {
    socketRef.current?.emit('game:next_round');
  }, []);

  const replayCurrentClip = useCallback(() => {
    if (!room?.stage) return;
    youtubeEngine.unlock();
    void soundEngine.unlock();
    if (room.stage.sourceType === 'youtube' && room.stage.youtubeVideoId) {
      setPlaybackIssue(null);
      youtubeEngine.playSnippet(
        room.stage.youtubeVideoId,
        room.stage.startSec,
        room.stage.clipDurationSec,
        0,
        () => {
          setIsClipPlaying(true);
          setPlaybackIssue(null);
        },
        () => setIsClipPlaying(false),
        (issue) => setPlaybackIssue(issue)
      );
    } else if (room.stage.clipUrl) {
      void soundEngine.playClip(
        room.stage.clipToken,
        room.stage.clipUrl,
        0,
        () => setIsClipPlaying(true),
        () => setIsClipPlaying(false)
      );
    }
  }, [room]);

  return {
    connected,
    connectionError,
    room,
    playerId,
    clockOffsetMs,
    isClipPlaying,
    playbackIssue,
    toasts,
    createRoom,
    joinRoom,
    leaveRoom,
    updateSettings,
    startGame,
    playAgain,
    submitGuess,
    skipStage,
    nextRoundNow,
    replayCurrentClip,
  };
}
