import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FastForward,
  Flame,
  Lock,
  RotateCcw,
  Sparkles,
  Volume2,
  XCircle,
  Loader2,
} from 'lucide-react';
import type { GuessFeedback, PickerSong, RoomSnapshot } from '@thai-song-race/shared';
import { formatTemplate, type Translations } from '../i18n/translations';
import { soundEngine } from '../audio/soundEngine';
import type { YouTubePlaybackIssue } from '../audio/youtubeEngine';
import { SongAutocomplete } from './SongAutocomplete';

interface GameArenaProps {
  t: Translations;
  room: RoomSnapshot;
  playerId: string;
  clockOffsetMs: number;
  isClipPlaying: boolean;
  playbackIssue: YouTubePlaybackIssue;
  onSubmitGuess: (songId: number) => Promise<GuessFeedback>;
  onSkipStage: () => void;
  onReplayClip: () => void;
}

export function GameArena({
  t,
  room,
  playerId,
  clockOffsetMs,
  isClipPlaying,
  playbackIssue,
  onSubmitGuess,
  onSkipStage,
  onReplayClip,
}: GameArenaProps) {
  const [nowMs, setNowMs] = useState(Date.now());
  const [eqBars, setEqBars] = useState<number[]>(() => Array.from({ length: 12 }, () => 0.14));
  const [feedback, setFeedback] = useState<GuessFeedback | null>(null);

  const stage = room.stage;
  const me = room.players.find((p) => p.id === playerId);

  // Clear round/stage feedback banner whenever stage changes
  useEffect(() => {
    setFeedback(null);
  }, [stage?.roundNumber, stage?.stageIndex]);

  // Smooth timer + equalizer animation loop
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
      if (room.stage?.sourceType === 'youtube') {
        setEqBars(
          isClipPlaying
            ? Array.from({ length: 12 }, () => 0.25 + Math.random() * 0.7)
            : Array.from({ length: 12 }, () => 0.14)
        );
      } else {
        setEqBars(soundEngine.getEqualizerLevels(12));
      }
    }, 80);
    return () => window.clearInterval(id);
  }, [isClipPlaying, room.stage?.sourceType]);

  if (!stage) return null;

  const approxServerNow = nowMs + clockOffsetMs;
  const isGrace = room.phase === 'grace' && stage.graceEndsAtServerMs !== null;
  const isLoading = room.phase === 'loading_stage';

  let remainingSec = 0;
  let progressPct = 100;

  if (isGrace && stage.graceEndsAtServerMs) {
    const totalMs = room.settings.graceSec * 1000;
    const remMs = Math.max(0, stage.graceEndsAtServerMs - approxServerNow);
    remainingSec = remMs / 1000;
    progressPct = Math.max(0, Math.min(100, (remMs / totalMs) * 100));
  } else if (stage.stageEndsAtServerMs && stage.playAtServerMs) {
    const totalMs = Math.max(1000, stage.stageEndsAtServerMs - stage.playAtServerMs);
    const remMs = Math.max(0, stage.stageEndsAtServerMs - approxServerNow);
    remainingSec = remMs / 1000;
    progressPct = Math.max(0, Math.min(100, (remMs / totalMs) * 100));
  }

  const canInteract =
    !isLoading &&
    Boolean(me) &&
    !me?.isSpectator &&
    !me?.joinedMidGame &&
    me?.roundStatus === 'ready';

  const handleGuessSong = async (song: PickerSong) => {
    if (!canInteract) return;
    const res = await onSubmitGuess(song.id);
    setFeedback(res);
  };

  return (
    <div className="arena-layout">
      {/* Main Race Stage */}
      <div className="card stack-md">
        <div className="row-between">
          <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>
            {formatTemplate(t.roundOf, { n: stage.roundNumber, total: stage.totalRounds })}
          </div>
          <div className="mono" style={{ fontWeight: 700, fontSize: '1.05rem', color: isGrace ? 'var(--amber)' : 'var(--teal)' }}>
            {isLoading ? '...' : `${remainingSec.toFixed(1)}s`}
          </div>
        </div>

        {/* Duration ladder */}
        <div
          className="stage-ladder"
          style={{ gridTemplateColumns: `repeat(${stage.stageDurations.length}, 1fr)` }}
        >
          {stage.stageDurations.map((sec, idx) => (
            <div
              key={`${sec}-${idx}`}
              className={`stage-step ${
                idx === stage.stageIndex ? 'current' : idx < stage.stageIndex ? 'past' : ''
              }`}
            >
              {sec}s
            </div>
          ))}
        </div>

        {me?.joinedMidGame && (
          <div className="banner-info">
            {t.midGameBanner}
          </div>
        )}

        {isGrace && stage.firstSolverName && (
          <div className="grace-banner">
            <span>
              {formatTemplate(t.graceAlert, {
                name: stage.firstSolverName,
                sec: remainingSec.toFixed(1),
              })}
            </span>
          </div>
        )}

        {/* Cookie Vinyl + Live Equalizer */}
        <div className="vinyl-stage">
          <div className={`vinyl-disc ${isClipPlaying ? 'spinning' : ''}`}>
            <span className="mono" style={{ fontSize: '0.88rem', fontWeight: 800, color: '#3d2820' }}>
              {stage.clipDurationSec}s
            </span>
          </div>

          <div className="eq-bars" aria-hidden="true">
            {eqBars.map((lvl, idx) => (
              <div
                key={idx}
                className="eq-bar"
                style={{ height: `${Math.round(lvl * 34)}px` }}
              />
            ))}
          </div>

          <div style={{ fontSize: '0.88rem', color: 'var(--text-muted)', fontWeight: 600 }}>
            {isLoading ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Loader2 size={15} className="spin" />
                {t.loadingClip}
              </span>
            ) : isClipPlaying ? (
              formatTemplate(t.playingClip, { sec: stage.clipDurationSec })
            ) : (
              `${stage.clipDurationSec}s`
            )}
          </div>

          <div className="timer-track">
            <div
              className={`timer-fill ${isGrace ? 'grace' : ''}`}
              style={{ width: `${isLoading ? 100 : progressPct}%` }}
            />
          </div>

          {/* Optional late-stage hint */}
          {stage.hint && (stage.hint.album || stage.hint.releaseYear) && (
            <div
              className="banner-warn"
              style={{
                marginTop: 12,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 13px',
                borderRadius: 999,
                fontSize: '0.82rem',
              }}
            >
              <Sparkles size={14} />
              <span>
                {t.hintPrefix}:{' '}
                {[
                  stage.hint.releaseYear ? formatTemplate(t.hintYear, { year: stage.hint.releaseYear }) : null,
                  stage.hint.album ? formatTemplate(t.hintAlbum, { album: stage.hint.album }) : null,
                ]
                  .filter(Boolean)
                  .join(' • ')}
              </span>
            </div>
          )}

          <div className="row-wrap" style={{ marginTop: 14, justifyContent: 'center' }}>
            {playbackIssue === 'blocked' && !isLoading && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onReplayClip}
              >
                <Volume2 size={15} />
                <span>Tap to Play / แตะเพื่อเล่นเสียง</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isLoading}
              onClick={onReplayClip}
            >
              <RotateCcw size={15} />
              <span>{formatTemplate(t.replayClip, { sec: stage.clipDurationSec })}</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!canInteract}
              onClick={onSkipStage}
            >
              <FastForward size={15} />
              <span>{t.skipClip}</span>
            </button>
          </div>

          {playbackIssue === 'error' && (
            <div className="banner-danger" style={{ marginTop: 10, fontSize: '0.82rem' }}>
              YouTube blocked embedding this track on your device — tap Skip or Replay.
            </div>
          )}
        </div>

        {/* Status Feedback */}
        {me?.roundStatus === 'correct' && (
          <div className="banner-success" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <CheckCircle2 size={18} />
            <span>
              {formatTemplate(t.solvedBanner, {
                pts: me.lastRoundPoints,
                ms: ((me.solvedReactionMs ?? 0) / 1000).toFixed(2),
              })}
            </span>
          </div>
        )}

        {me?.roundStatus === 'wrong_stage' && (
          <div className="banner-danger" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Lock size={16} />
            <span>{t.wrongLocked}</span>
          </div>
        )}

        {me?.roundStatus === 'skipped' && (
          <div className="banner-muted">
            {t.skippedWait}
          </div>
        )}

        {feedback && feedback.correct && feedback.streakBonus > 0 && (
          <div style={{ fontSize: '0.8rem', color: 'var(--amber)', textAlign: 'center', fontWeight: 700 }}>
            Base +{feedback.basePoints} • Speed +{feedback.speedBonus} • Streak +{feedback.streakBonus}
          </div>
        )}

        {/* Searchable Autocomplete */}
        <SongAutocomplete
          t={t}
          songs={room.pickerSongs ?? []}
          isMultiBand={room.isMultiBand}
          disabled={!canInteract}
          onSubmitSong={handleGuessSong}
        />
      </div>

      {/* Live Scoreboard */}
      <div className="card card-compact stack-sm">
        <div className="label" style={{ marginBottom: 4 }}>
          {t.players}
        </div>
        {room.players.map((p, rankIdx) => (
          <div
            key={p.id}
            className={`player-row ${p.id === playerId ? 'me' : ''} ${p.roundStatus === 'correct' ? 'solved' : ''}`}
          >
            <div style={{ minWidth: 0 }}>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className="mono muted" style={{ fontSize: '0.78rem' }}>
                  #{rankIdx + 1}
                </span>
                <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {p.nickname}
                </span>
                {p.streak >= 2 && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                      fontSize: '0.72rem',
                      color: 'var(--amber)',
                      fontWeight: 700,
                    }}
                  >
                    <Flame size={12} />
                    {p.streak}
                  </span>
                )}
              </div>
              <div className="mono" style={{ fontSize: '0.82rem', color: 'var(--teal)' }}>
                {p.score.toLocaleString()} {t.pts}
              </div>
            </div>

            <div>
              {p.roundStatus === 'correct' && <CheckCircle2 size={18} color="#22c55e" />}
              {p.roundStatus === 'wrong_stage' && <XCircle size={18} color="#f43f5e" />}
              {p.roundStatus === 'skipped' && <FastForward size={17} color="var(--text-muted)" />}
              {p.roundStatus === 'spectating' && (
                <span className="status-badge badge-muted">
                  {t.spectating}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
