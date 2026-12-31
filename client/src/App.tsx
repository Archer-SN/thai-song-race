import { useCallback, useEffect, useRef, useState } from 'react';
import type { Band, Language } from '@thai-song-race/shared';
import { formatTemplate, getTranslations } from './i18n/translations';
import { soundEngine } from './audio/soundEngine';
import { youtubeEngine } from './audio/youtubeEngine';
import { useRoomSocket } from './hooks/useRoomSocket';
import { Header } from './components/Header';
import { HomeScreen } from './components/HomeScreen';
import { LobbyScreen } from './components/LobbyScreen';
import { GameArena } from './components/GameArena';
import { RevealOverlay } from './components/RevealOverlay';
import { PodiumScreen } from './components/PodiumScreen';
import { AdminPanel } from './components/AdminPanel';

const LANG_KEY = 'tsr_lang_v1';

const SNOWFLAKES = [
  { left: '6%', dur: '13s', delay: '0s', char: '❄' },
  { left: '16%', dur: '16s', delay: '-4s', char: '✦' },
  { left: '28%', dur: '12s', delay: '-8s', char: '❄' },
  { left: '41%', dur: '18s', delay: '-2s', char: '·' },
  { left: '54%', dur: '14s', delay: '-6s', char: '❄' },
  { left: '67%', dur: '17s', delay: '-10s', char: '✦' },
  { left: '79%', dur: '13s', delay: '-3s', char: '❄' },
  { left: '91%', dur: '15s', delay: '-7s', char: '·' },
];

export function App() {
  const [lang, setLang] = useState<Language>(() => {
    const saved = localStorage.getItem(LANG_KEY);
    return saved === 'en' ? 'en' : 'th';
  });
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const [isAdminView, setIsAdminView] = useState(() => window.location.pathname.startsWith('/admin'));
  const [bands, setBands] = useState<Band[]>([]);
  const [initialRoomCode] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || '').toUpperCase();
  });
  const ytContainerRef = useRef<HTMLDivElement | null>(null);

  const t = getTranslations(lang);
  const {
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
  } = useRoomSocket();

  const fetchBands = useCallback(async () => {
    try {
      const res = await fetch('/api/bands?includeDemo=true');
      if (res.ok) {
        const data = (await res.json()) as { bands: Band[] };
        setBands(data.bands);
      }
    } catch {
      // ignore network glitches during dev restart
    }
  }, []);

  useEffect(() => {
    void fetchBands();
  }, [fetchBands]);

  useEffect(() => {
    soundEngine.setSfxEnabled(sfxEnabled);
  }, [sfxEnabled]);

  const isYoutubeStage =
    Boolean(room) &&
    !isAdminView &&
    (room?.stage?.sourceType === 'youtube' || room?.reveal?.sourceType === 'youtube');
  const isYoutubeRevealed = room?.phase === 'reveal' && room?.reveal?.sourceType === 'youtube';

  // Keep a single persistent official YouTube IFrame player mounted while in a room
  useEffect(() => {
    if (!room || isAdminView) {
      youtubeEngine.unmount();
      return;
    }
    if (ytContainerRef.current) {
      void youtubeEngine.mount(ytContainerRef.current);
    }
    return () => {
      youtubeEngine.unmount();
    };
  }, [room?.code, isAdminView]);

  const toggleLang = () => {
    const next: Language = lang === 'th' ? 'en' : 'th';
    setLang(next);
    localStorage.setItem(LANG_KEY, next);
  };

  const openAdmin = () => {
    setIsAdminView(true);
    window.history.pushState({}, '', '/admin');
  };

  const goHome = () => {
    setIsAdminView(false);
    window.history.pushState({}, '', room ? `/?room=${room.code}` : '/');
  };

  const resolveToastText = (key: string, params?: Record<string, string | number>) => {
    const map: Record<string, string> = {
      'toast.playerJoined': t.toast.playerJoined,
      'toast.joinedMidGame': t.toast.joinedMidGame,
      'toast.hostTransferred': t.toast.hostTransferred,
    };
    return formatTemplate(map[key] || key, params);
  };

  return (
    <div className="app-shell">
      <div className="snow-layer" aria-hidden="true">
        {SNOWFLAKES.map((flake, i) => (
          <span
            key={i}
            className="snowflake"
            style={{
              left: flake.left,
              animationDuration: flake.dur,
              animationDelay: flake.delay,
            }}
          >
            {flake.char}
          </span>
        ))}
      </div>

      <Header
        lang={lang}
        t={t}
        sfxEnabled={sfxEnabled}
        roomCode={room?.code}
        isAdminView={isAdminView}
        onToggleLang={toggleLang}
        onToggleSfx={() => setSfxEnabled((s) => !s)}
        onOpenAdmin={openAdmin}
        onGoHome={goHome}
        onLeaveRoom={room ? leaveRoom : undefined}
      />

      <main className="container">
        {isAdminView ? (
          <AdminPanel t={t} onLibraryChanged={fetchBands} />
        ) : !room || !playerId ? (
          <HomeScreen
            lang={lang}
            t={t}
            bands={bands}
            initialRoomCode={initialRoomCode}
            connected={connected}
            connectionError={connectionError}
            onCreateRoom={createRoom}
            onJoinRoom={joinRoom}
          />
        ) : room.phase === 'lobby' ? (
          <LobbyScreen
            lang={lang}
            t={t}
            room={room}
            playerId={playerId}
            bands={bands}
            onUpdateSettings={updateSettings}
            onStartGame={startGame}
          />
        ) : room.phase === 'reveal' ? (
          <RevealOverlay
            t={t}
            room={room}
            playerId={playerId}
            clockOffsetMs={clockOffsetMs}
            onNextRoundNow={nextRoundNow}
          />
        ) : room.phase === 'podium' ? (
          <PodiumScreen
            t={t}
            room={room}
            playerId={playerId}
            onPlayAgain={playAgain}
            onLeaveRoom={leaveRoom}
          />
        ) : (
          <GameArena
            t={t}
            room={room}
            playerId={playerId}
            clockOffsetMs={clockOffsetMs}
            isClipPlaying={isClipPlaying}
            playbackIssue={playbackIssue}
            onSubmitGuess={submitGuess}
            onSkipStage={skipStage}
            onReplayClip={replayCurrentClip}
          />
        )}

        {/* Persistent official YouTube IFrame Player deck: veiled during guessing, revealed on Reveal */}
        {room && !isAdminView && (
          <div
            className={`yt-deck ${isYoutubeStage ? 'yt-deck-active' : 'yt-deck-standby'} ${
              isYoutubeRevealed ? 'yt-deck-revealed' : ''
            }`}
          >
            <div className="yt-frame-box">
              <div ref={ytContainerRef} style={{ width: '100%', height: '100%' }} />
              {!isYoutubeRevealed && (
                <div className="yt-curtain">
                  <span style={{ fontSize: '1.35rem' }}>🍪🎄</span>
                  <span className="mono" style={{ fontSize: '0.78rem', fontWeight: 700, color: '#b83e54' }}>
                    {isYoutubeStage ? '▶ YOUTUBE STREAM' : 'STAGE PLAYER READY'}
                  </span>
                  <span className="muted" style={{ fontSize: '0.74rem' }}>
                    {lang === 'th' ? 'ซ่อนภาพจนกว่าจะเฉลย' : 'Video veiled until reveal'}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className="toast-item">
              {resolveToastText(toast.messageKey, toast.params)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
