import { Flame, Home, RotateCcw, Trophy } from 'lucide-react';
import type { RoomSnapshot } from '@thai-song-race/shared';
import type { Translations } from '../i18n/translations';

interface PodiumScreenProps {
  t: Translations;
  room: RoomSnapshot;
  playerId: string;
  onPlayAgain: () => void;
  onLeaveRoom: () => void;
}

export function PodiumScreen({
  t,
  room,
  playerId,
  onPlayAgain,
  onLeaveRoom,
}: PodiumScreenProps) {
  const me = room.players.find((p) => p.id === playerId);
  const topThree = room.players.slice(0, 3);

  return (
    <div className="stack-md" style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className="card" style={{ textAlign: 'center' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--amber)', fontWeight: 700, marginBottom: 6 }}>
          <Trophy size={22} />
          <span>{t.matchOver}</span>
        </div>

        <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.8rem' }}>{t.finalStandings}</h2>

        <div className="podium-grid">
          {topThree.map((p, idx) => (
            <div key={p.id} className={`podium-spot ${idx === 0 ? 'rank-1' : ''}`}>
              <div style={{ fontSize: '1.65rem', marginBottom: 4 }}>
                {idx === 0 ? '🍪🥇' : idx === 1 ? '🎄🥈' : '❄️🥉'}
              </div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{p.nickname}</div>
              <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 700, color: 'var(--teal)', marginTop: 4 }}>
                {p.score.toLocaleString()}
              </div>
              <div className="muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>
                {t.correctShort} {p.correctCount}/{room.history.length}
                {p.bestStreak >= 2 && (
                  <span style={{ marginLeft: 8, color: 'var(--amber)' }}>
                    <Flame size={12} style={{ verticalAlign: 'middle' }} /> {p.bestStreak}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>

        {room.players.length > 3 && (
          <div className="stack-sm" style={{ textAlign: 'left', marginTop: 12 }}>
            {room.players.slice(3).map((p, idx) => (
              <div key={p.id} className={`player-row ${p.id === playerId ? 'me' : ''}`}>
                <div className="row-wrap">
                  <span className="mono muted">#{idx + 4}</span>
                  <span style={{ fontWeight: 600 }}>{p.nickname}</span>
                </div>
                <span className="mono" style={{ fontWeight: 700, color: 'var(--teal)' }}>
                  {p.score.toLocaleString()} {t.pts}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="row-wrap" style={{ justifyContent: 'center', marginTop: 18 }}>
          {me?.isHost && (
            <button type="button" className="btn btn-primary" onClick={onPlayAgain}>
              <RotateCcw size={17} />
              <span>{t.playAgain}</span>
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onLeaveRoom}>
            <Home size={17} />
            <span>{t.backHome}</span>
          </button>
        </div>
      </div>

      {/* Round-by-round breakdown */}
      <div className="card stack-sm">
        <div className="label" style={{ marginBottom: 4 }}>
          {t.roundBreakdown}
        </div>
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Song</th>
                <th>Fastest</th>
              </tr>
            </thead>
            <tbody>
              {room.history.map((h) => (
                <tr key={h.roundNumber}>
                  <td className="mono muted">{h.roundNumber}</td>
                  <td>
                    <div style={{ fontWeight: 600 }}>
                      {h.songTitleTh}
                      {h.songTitleEn && h.songTitleEn.toLowerCase() !== h.songTitleTh.toLowerCase() && (
                        <span className="muted" style={{ marginLeft: 6, fontWeight: 400 }}>
                          ({h.songTitleEn})
                        </span>
                      )}
                    </div>
                    <div className="muted" style={{ fontSize: '0.76rem' }}>
                      {h.bandNameEn}
                    </div>
                  </td>
                  <td>
                    {h.fastestSolver ? (
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <span style={{ fontWeight: 700 }}>{h.fastestSolver.nickname}</span>
                        <span className="status-badge badge-rose mono">
                          {h.fastestSolver.clipDurationSec}s
                        </span>
                        <span className="mono muted" style={{ fontSize: '0.78rem' }}>
                          {(h.fastestSolver.reactionMs / 1000).toFixed(2)}s
                        </span>
                      </div>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
