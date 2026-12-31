import { useEffect, useState } from 'react';
import { ArrowRight, Disc3, Trophy, Zap } from 'lucide-react';
import type { RoomSnapshot } from '@thai-song-race/shared';
import { formatTemplate, type Translations } from '../i18n/translations';

interface RevealOverlayProps {
  t: Translations;
  room: RoomSnapshot;
  playerId: string;
  clockOffsetMs: number;
  onNextRoundNow: () => void;
}

export function RevealOverlay({
  t,
  room,
  playerId,
  clockOffsetMs,
  onNextRoundNow,
}: RevealOverlayProps) {
  const [nowMs, setNowMs] = useState(Date.now());
  const reveal = room.reveal;
  const me = room.players.find((p) => p.id === playerId);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 120);
    return () => window.clearInterval(id);
  }, []);

  if (!reveal) return null;

  const remSec = Math.max(0, (reveal.nextStartsAtServerMs - (nowMs + clockOffsetMs)) / 1000);

  return (
    <div className="card stack-md" style={{ maxWidth: 680, margin: '0 auto' }}>
      <div className="row-between">
        <span className="label" style={{ margin: 0, color: 'var(--amber)' }}>
          {t.revealAnswer} • {formatTemplate(t.roundOf, { n: reveal.roundNumber, total: reveal.totalRounds })}
        </span>
        <span className="mono muted" style={{ fontSize: '0.86rem' }}>
          {formatTemplate(t.nextIn, { sec: Math.ceil(remSec) })}
        </span>
      </div>

      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        {reveal.song.coverUrl ? (
          <img src={reveal.song.coverUrl} alt={reveal.song.titleTh} className="cover-art" />
        ) : (
          <div className="cover-fallback">
            <Disc3 size={46} color="#b83e54" />
          </div>
        )}

        <div style={{ flex: 1, minWidth: 200 }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.65rem', lineHeight: 1.2 }}>
            {reveal.song.titleTh}
          </h2>
          {reveal.song.titleEn && reveal.song.titleEn.toLowerCase() !== reveal.song.titleTh.toLowerCase() && (
            <div style={{ fontSize: '1.05rem', color: 'var(--text-muted)', marginTop: 2 }}>
              {reveal.song.titleEn}
            </div>
          )}
          <div style={{ marginTop: 8, fontWeight: 700, color: 'var(--coral)' }}>
            {reveal.song.bandNameEn}
            {reveal.song.bandNameTh && reveal.song.bandNameTh !== reveal.song.bandNameEn
              ? ` (${reveal.song.bandNameTh})`
              : ''}
          </div>
          {(reveal.song.album || reveal.song.releaseYear) && (
            <div className="muted" style={{ fontSize: '0.84rem', marginTop: 4 }}>
              {[reveal.song.album, reveal.song.releaseYear].filter(Boolean).join(' • ')}
            </div>
          )}
        </div>
      </div>

      <div style={{ height: 1, background: 'var(--border)' }} />

      <div className="stack-sm">
        <div className="label" style={{ margin: 0 }}>
          {t.fastestList}
        </div>
        {reveal.solvers.length === 0 ? (
          <div className="banner-muted">
            {t.nobodySolved}
          </div>
        ) : (
          reveal.solvers.map((s) => (
            <div
              key={s.playerId}
              className={`player-row ${s.rank === 1 ? 'solved' : ''}`}
            >
              <div className="row-wrap" style={{ gap: 8 }}>
                {s.rank === 1 ? (
                  <Trophy size={16} color="var(--amber)" />
                ) : (
                  <span className="mono muted">#{s.rank}</span>
                )}
                <span style={{ fontWeight: 700 }}>{s.nickname}</span>
                <span className="status-badge badge-rose mono">
                  {s.clipDurationSec}s
                </span>
                <span className="mono muted" style={{ fontSize: '0.78rem' }}>
                  <Zap size={12} style={{ verticalAlign: 'middle' }} />
                  {(s.reactionMs / 1000).toFixed(2)}s
                </span>
              </div>
              <span className="mono" style={{ fontWeight: 700, color: 'var(--success)' }}>
                +{s.points}
              </span>
            </div>
          ))
        )}
      </div>

      {me?.isHost && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={onNextRoundNow}>
            <span>{t.nextNow}</span>
            <ArrowRight size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
