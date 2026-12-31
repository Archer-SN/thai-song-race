import { Volume2, VolumeX, Settings, LogOut, Cookie } from 'lucide-react';
import type { Language } from '@thai-song-race/shared';
import type { Translations } from '../i18n/translations';

interface HeaderProps {
  lang: Language;
  t: Translations;
  sfxEnabled: boolean;
  roomCode?: string;
  isAdminView: boolean;
  onToggleLang: () => void;
  onToggleSfx: () => void;
  onOpenAdmin: () => void;
  onGoHome: () => void;
  onLeaveRoom?: () => void;
}

export function Header({
  lang,
  t,
  sfxEnabled,
  roomCode,
  isAdminView,
  onToggleLang,
  onToggleSfx,
  onOpenAdmin,
  onGoHome,
  onLeaveRoom,
}: HeaderProps) {
  return (
    <header className="top-header">
      <div className="header-inner">
        <button className="brand-btn" onClick={onGoHome} type="button">
          <div className="brand-vinyl">
            <Cookie size={18} color="#8f4c24" />
          </div>
          <div>
            <div className="brand-title">{t.appName}</div>
            <div className="brand-sub">{t.appSubtitle}</div>
          </div>
        </button>

        <div className="header-actions">
          {roomCode && !isAdminView && onLeaveRoom && (
            <button
              type="button"
              className="icon-pill"
              onClick={onLeaveRoom}
              title={t.leaveRoom}
            >
              <span className="mono">{roomCode}</span>
              <LogOut size={14} />
            </button>
          )}

          <button
            type="button"
            className={`icon-pill ${sfxEnabled ? '' : 'muted'}`}
            onClick={onToggleSfx}
            title={sfxEnabled ? t.sfxOn : t.sfxOff}
          >
            {sfxEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>

          <button
            type="button"
            className="icon-pill"
            onClick={onToggleLang}
          >
            {lang === 'th' ? 'TH / EN' : 'EN / TH'}
          </button>

          <button
            type="button"
            className={`icon-pill ${isAdminView ? 'active' : ''}`}
            onClick={isAdminView ? onGoHome : onOpenAdmin}
            title={t.adminLink}
          >
            <Settings size={15} />
            <span className="hide-mobile">{t.adminLink}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
