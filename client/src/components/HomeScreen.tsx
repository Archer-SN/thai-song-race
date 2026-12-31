import { useEffect, useState } from 'react';
import { Disc3, Play, Sparkles, Users, ArrowRight, Music2 } from 'lucide-react';
import type { Band, Language } from '@thai-song-race/shared';
import { formatTemplate, type Translations } from '../i18n/translations';

interface HomeScreenProps {
  lang: Language;
  t: Translations;
  bands: Band[];
  initialRoomCode: string;
  connected: boolean;
  connectionError: string | null;
  onCreateRoom: (nickname: string, isSolo: boolean) => Promise<{ ok: boolean; error?: string }>;
  onJoinRoom: (roomCode: string, nickname: string) => Promise<{ ok: boolean; error?: string }>;
}

const NICKNAME_KEY = 'tsr_nickname_v1';

export function HomeScreen({
  lang,
  t,
  bands,
  initialRoomCode,
  connected,
  connectionError,
  onCreateRoom,
  onJoinRoom,
}: HomeScreenProps) {
  const [nickname, setNickname] = useState(() => localStorage.getItem(NICKNAME_KEY) || '');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialRoomCode) setRoomCode(initialRoomCode);
  }, [initialRoomCode]);

  const mapError = (code?: string) => {
    switch (code) {
      case 'nickname_required':
        return t.errorNickname;
      case 'room_not_found':
        return t.errorRoomNotFound;
      case 'room_full':
        return t.errorRoomFull;
      case 'room_is_solo':
        return t.errorRoomSolo;
      default:
        return code || 'Error';
    }
  };

  const persistName = (name: string) => {
    try {
      localStorage.setItem(NICKNAME_KEY, name.trim());
    } catch {
      // ignore
    }
  };

  const handleCreate = async (isSolo: boolean) => {
    if (!nickname.trim()) {
      setError(t.errorNickname);
      return;
    }
    setError(null);
    setBusy(true);
    persistName(nickname);
    const res = await onCreateRoom(nickname.trim(), isSolo);
    setBusy(false);
    if (!res.ok) setError(mapError(res.error));
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nickname.trim()) {
      setError(t.errorNickname);
      return;
    }
    if (!roomCode.trim()) return;
    setError(null);
    setBusy(true);
    persistName(nickname);
    const res = await onJoinRoom(roomCode.trim().toUpperCase(), nickname.trim());
    setBusy(false);
    if (!res.ok) setError(mapError(res.error));
  };

  return (
    <div className="hero-grid">
      <div>
        <div className="hero-badge">
          <Sparkles size={14} />
          <span>{t.heroBadge}</span>
        </div>

        <h1 className="hero-heading">
          {t.heroTitle1}
          <br />
          <span className="hero-accent">{t.heroTitle2}</span>
        </h1>

        <p className="hero-desc">{t.heroDesc}</p>

        <div className="ladder-preview">
          {['0.5s', '1s', '2s', '4s', '7s', '12s'].map((step, i) => (
            <span key={step} className={`ladder-chip ${i === 0 ? 'first' : ''}`}>
              {step}
            </span>
          ))}
        </div>

        {bands.length > 0 && (
          <div className="card card-compact stack-sm">
            <div className="row-between">
              <span className="label" style={{ margin: 0 }}>
                <Music2 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                {t.featuredCatalog}
              </span>
            </div>
            <div className="row-wrap">
              {bands.map((band) => (
                <div
                  key={band.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 13px',
                    borderRadius: 14,
                    background: '#fffcf9',
                    border: `1.5px solid ${band.accentColor}55`,
                    boxShadow: '0 2px 8px rgba(140, 88, 64, 0.05)',
                  }}
                >
                  <Disc3 size={16} color={band.accentColor} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                      {lang === 'th' ? band.nameTh : band.nameEn}
                      {band.nameTh !== band.nameEn && (
                        <span className="muted" style={{ fontWeight: 500, marginLeft: 5, fontSize: '0.78rem' }}>
                          ({lang === 'th' ? band.nameEn : band.nameTh})
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      {formatTemplate(t.playableCount, { count: band.playableSongs })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="card stack-md">
        <div>
          <label className="label" htmlFor="nickname-input">
            {t.nicknameLabel}
          </label>
          <input
            id="nickname-input"
            className="input"
            maxLength={24}
            placeholder={t.nicknamePlaceholder}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
          />
        </div>

        {!connected && (
          <div className="banner-warn">
            {connectionError
              ? lang === 'th'
                ? `กำลังเชื่อมต่อเซิร์ฟเวอร์ใหม่... (${connectionError})`
                : `Reconnecting to server... (${connectionError})`
              : lang === 'th'
                ? 'กำลังเชื่อมต่อเซิร์ฟเวอร์...'
                : 'Connecting to server...'}
          </div>
        )}

        {error && <div className="banner-danger">{error}</div>}

        <div className="stack-sm">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!connected || busy}
            onClick={() => handleCreate(false)}
          >
            <Users size={18} />
            <span>{t.createRoom}</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={!connected || busy}
            onClick={() => handleCreate(true)}
          >
            <Play size={17} />
            <span>{t.soloPractice}</span>
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            color: 'var(--text-dim)',
            fontSize: '0.8rem',
            margin: '4px 0',
          }}
        >
          <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
          <span>{t.joinDivider}</span>
          <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
        </div>

        <form onSubmit={handleJoin} className="stack-sm">
          <input
            className="input mono"
            style={{ textTransform: 'uppercase', letterSpacing: '0.14em', fontWeight: 700 }}
            maxLength={8}
            placeholder={t.roomCodePlaceholder}
            value={roomCode}
            onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
          />
          <button
            type="submit"
            className="btn btn-teal"
            disabled={!connected || busy || !roomCode.trim()}
          >
            <span>{t.joinRoom}</span>
            <ArrowRight size={17} />
          </button>
        </form>
      </div>
    </div>
  );
}
