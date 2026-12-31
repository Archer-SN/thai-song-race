import { useState } from 'react';
import { Check, Copy, Crown, Disc3, Play, Shuffle, Timer, Zap, Sparkles } from 'lucide-react';
import type { Band, LadderPresetId, Language, RoomSettings, RoomSnapshot } from '@thai-song-race/shared';
import { formatTemplate, type Translations } from '../i18n/translations';

interface LobbyScreenProps {
  lang: Language;
  t: Translations;
  room: RoomSnapshot;
  playerId: string;
  bands: Band[];
  onUpdateSettings: (patch: Partial<RoomSettings>) => void;
  onStartGame: () => Promise<{ ok: boolean; error?: string }>;
}

export function LobbyScreen({
  lang,
  t,
  room,
  playerId,
  bands,
  onUpdateSettings,
  onStartGame,
}: LobbyScreenProps) {
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const me = room.players.find((p) => p.id === playerId);
  const isHost = Boolean(me?.isHost);

  const copyInvite = async () => {
    const url = `${window.location.origin}/?room=${room.code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Invite URL', url);
    }
  };

  const toggleBand = (bandId: number) => {
    if (!isHost) return;
    const current = new Set(room.settings.bandIds);
    if (current.has(bandId)) {
      if (current.size === 1) return; // keep at least 1 selected
      current.delete(bandId);
    } else {
      current.add(bandId);
    }
    onUpdateSettings({ bandIds: Array.from(current) });
  };

  const handleStart = async () => {
    setError(null);
    setStarting(true);
    const res = await onStartGame();
    setStarting(false);
    if (!res.ok) {
      setError(res.error === 'no_playable_songs' ? t.errorNoSongs : res.error || 'Error');
    }
  };

  return (
    <div className="stack-md">
      {!room.isSolo && (
        <div className="room-code-box">
          <div>
            <div className="label" style={{ marginBottom: 2 }}>
              {t.roomCode}
            </div>
            <div className="room-code-value">{room.code}</div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={copyInvite}>
            {copied ? <Check size={16} color="#22c55e" /> : <Copy size={16} />}
            <span>{copied ? t.copied : t.copyInvite}</span>
          </button>
        </div>
      )}

      <div className="lobby-grid">
        {/* Left: Band selection & settings */}
        <div className="card stack-md">
          <div>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <span className="label" style={{ margin: 0 }}>
                {t.selectBands}
              </span>
              <span className="mono" style={{ fontSize: '0.82rem', color: 'var(--teal)' }}>
                {formatTemplate(t.playableCount, { count: room.availablePlayableCount })}
              </span>
            </div>

            <div className="band-grid">
              {bands.map((band) => {
                const selected = room.settings.bandIds.includes(band.id);
                return (
                  <button
                    key={band.id}
                    type="button"
                    disabled={!isHost}
                    onClick={() => toggleBand(band.id)}
                    className={`band-card ${selected ? 'selected' : ''}`}
                  >
                    <div className="row-between" style={{ marginBottom: 4 }}>
                      <Disc3 size={18} color={band.accentColor} />
                      {selected && <Check size={16} color="var(--coral)" />}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>
                      {lang === 'th' ? band.nameTh : band.nameEn}
                    </div>
                    {band.nameTh !== band.nameEn && (
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        {lang === 'th' ? band.nameEn : band.nameTh}
                      </div>
                    )}
                    <div style={{ fontSize: '0.74rem', color: 'var(--teal)', marginTop: 6 }}>
                      {formatTemplate(t.playableCount, { count: band.playableSongs })}
                    </div>
                  </button>
                );
              })}
            </div>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 12,
                fontSize: '0.84rem',
                color: 'var(--text-muted)',
                cursor: isHost ? 'pointer' : 'default',
              }}
            >
              <input
                type="checkbox"
                checked={room.settings.includeDemo}
                disabled={!isHost}
                onChange={(e) => onUpdateSettings({ includeDemo: e.target.checked })}
              />
              <span>{t.includeDemo}</span>
            </label>
          </div>

          <div style={{ height: 1, background: 'var(--border)' }} />

          <div className="settings-grid">
            {/* Rounds */}
            <div>
              <span className="label">{t.roundsLabel}</span>
              <div className="pill-row">
                {[5, 10, 15, 20, 0].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    disabled={!isHost}
                    onClick={() => onUpdateSettings({ roundCount: cnt })}
                    className={`choice-pill ${room.settings.roundCount === cnt ? 'active' : ''}`}
                  >
                    {cnt === 0 ? t.allSongs : cnt}
                  </button>
                ))}
              </div>
            </div>

            {/* Ladder preset */}
            <div>
              <span className="label">
                <Timer size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {t.ladderLabel}
              </span>
              <div className="pill-row">
                {(
                  [
                    ['classic', t.presetClassic],
                    ['turbo', t.presetTurbo],
                    ['chill', t.presetChill],
                  ] as [LadderPresetId, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    disabled={!isHost}
                    onClick={() => onUpdateSettings({ ladderPreset: id })}
                    className={`choice-pill ${room.settings.ladderPreset === id ? 'active' : ''}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Start point */}
            <div>
              <span className="label">
                <Shuffle size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {t.startPointLabel}
              </span>
              <div className="pill-row">
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onUpdateSettings({ startMode: 'intro' })}
                  className={`choice-pill ${room.settings.startMode === 'intro' ? 'active' : ''}`}
                >
                  {t.startIntro}
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onUpdateSettings({ startMode: 'random' })}
                  className={`choice-pill ${room.settings.startMode === 'random' ? 'active' : ''}`}
                >
                  {t.startRandom}
                </button>
              </div>
            </div>

            {/* Race mode */}
            <div>
              <span className="label">
                <Zap size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {t.raceModeLabel}
              </span>
              <div className="pill-row">
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onUpdateSettings({ suddenDeath: false })}
                  className={`choice-pill ${!room.settings.suddenDeath ? 'active' : ''}`}
                >
                  {t.modeGrace}
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onUpdateSettings({ suddenDeath: true })}
                  className={`choice-pill ${room.settings.suddenDeath ? 'active' : ''}`}
                >
                  {t.modeSuddenDeath}
                </button>
              </div>
            </div>

            {/* Late-stage hints */}
            <div>
              <span className="label">
                <Sparkles size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {t.hintsLabel}
              </span>
              <div className="pill-row">
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onUpdateSettings({ showHints: false })}
                  className={`choice-pill ${!room.settings.showHints ? 'active' : ''}`}
                >
                  {t.hintsOff}
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => onUpdateSettings({ showHints: true })}
                  className={`choice-pill ${room.settings.showHints ? 'active' : ''}`}
                >
                  {t.hintsOn}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Players & Start */}
        <div className="card stack-md">
          <div className="row-between">
            <span className="label" style={{ margin: 0 }}>
              {t.players} ({room.players.length})
            </span>
          </div>

          <div className="stack-sm">
            {room.players.map((p) => (
              <div key={p.id} className={`player-row ${p.id === playerId ? 'me' : ''}`}>
                <div className="row-wrap" style={{ gap: 6 }}>
                  {p.isHost && <Crown size={15} color="var(--amber)" />}
                  <span style={{ fontWeight: 600 }}>{p.nickname}</span>
                  {p.id === playerId && (
                    <span className="status-badge badge-mint">
                      {t.youBadge}
                    </span>
                  )}
                </div>
                {!p.connected && (
                  <span className="status-badge badge-muted">
                    {t.offline}
                  </span>
                )}
              </div>
            ))}
          </div>

          {room.availablePlayableCount === 0 && (
            <div className="banner-warn">
              {t.noPlayableWarning}
            </div>
          )}

          {error && <div className="banner-danger">{error}</div>}

          {isHost ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={starting || room.availablePlayableCount === 0}
              onClick={handleStart}
              style={{ width: '100%', padding: '14px 18px', fontSize: '1.02rem' }}
            >
              <Play size={18} />
              <span>{t.startRace}</span>
            </button>
          ) : (
            <div className="banner-muted">
              {t.waitingHost}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
