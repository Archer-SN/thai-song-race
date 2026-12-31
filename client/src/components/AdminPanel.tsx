import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  FolderSync,
  KeyRound,
  Link2,
  Play,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  Youtube,
} from 'lucide-react';
import type { Band, Song } from '@thai-song-race/shared';
import type { Translations } from '../i18n/translations';

interface AdminPanelProps {
  t: Translations;
  onLibraryChanged: () => void;
}

interface YtPlaylistHit {
  playlistId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string | null;
}

const ADMIN_TOKEN_KEY = 'tsr_admin_token_v1';
const YT_KEY_STORAGE = 'tsr_yt_api_key_v1';

export function AdminPanel({ t, onLibraryChanged }: AdminPanelProps) {
  const [token, setToken] = useState<string>(() => sessionStorage.getItem(ADMIN_TOKEN_KEY) || '');
  const [hasServerYtKey, setHasServerYtKey] = useState(false);
  const [sessionYtKey, setSessionYtKey] = useState<string>(() => sessionStorage.getItem(YT_KEY_STORAGE) || '');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [bands, setBands] = useState<Band[]>([]);
  const [selectedBandId, setSelectedBandId] = useState<number | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [editingSongId, setEditingSongId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<{
    titleTh: string;
    titleEn: string;
    aliases: string;
    album: string;
    releaseYear: string;
    customStartSec: string;
    youtubeVideoId: string;
  } | null>(null);

  // Add band form
  const [newBandTh, setNewBandTh] = useState('');
  const [newBandEn, setNewBandEn] = useState('');
  const [newBandColor, setNewBandColor] = useState('#2dd4bf');

  // YouTube streaming importer
  const [ytTab, setYtTab] = useState<'urls' | 'playlists'>('playlists');
  const [ytSearchQuery, setYtSearchQuery] = useState('');
  const [ytPlaylistUrl, setYtPlaylistUrl] = useState('');
  const [ytPlaylists, setYtPlaylists] = useState<YtPlaylistHit[]>([]);
  const [ytBatchUrls, setYtBatchUrls] = useState('');
  const [ytBatchAlbum, setYtBatchAlbum] = useState('');
  const [ytBusy, setYtBusy] = useState(false);

  // New local audio upload form
  const [uploadTitleTh, setUploadTitleTh] = useState('');
  const [uploadTitleEn, setUploadTitleEn] = useState('');
  const [uploadAliases, setUploadAliases] = useState('');
  const [uploadAlbum, setUploadAlbum] = useState('');
  const [uploadYear, setUploadYear] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers || {});
      headers.set('Authorization', `Bearer ${token}`);
      if (sessionYtKey.trim()) {
        headers.set('x-youtube-api-key', sessionYtKey.trim());
      }
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        sessionStorage.removeItem(ADMIN_TOKEN_KEY);
        setToken('');
      }
      return res;
    },
    [token, sessionYtKey]
  );

  const loadSessionAndBands = useCallback(async () => {
    if (!token) return;
    const sessRes = await authFetch('/api/admin/session');
    if (sessRes.ok) {
      const s = (await sessRes.json()) as { hasYoutubeApiKey?: boolean };
      setHasServerYtKey(Boolean(s.hasYoutubeApiKey));
    }
    const res = await authFetch('/api/admin/bands');
    if (!res.ok) return;
    const data = (await res.json()) as { bands: Band[] };
    setBands(data.bands);
    setSelectedBandId((prev) => prev ?? data.bands[0]?.id ?? null);
  }, [token, authFetch]);

  const loadSongs = useCallback(async () => {
    if (!token || !selectedBandId) return;
    const res = await authFetch(`/api/admin/songs?bandId=${selectedBandId}`);
    if (!res.ok) return;
    const data = (await res.json()) as { songs: Song[] };
    setSongs(data.songs);
  }, [token, selectedBandId, authFetch]);

  useEffect(() => {
    void loadSessionAndBands();
  }, [loadSessionAndBands]);

  useEffect(() => {
    void loadSongs();
  }, [loadSongs]);

  useEffect(() => {
    const band = bands.find((b) => b.id === selectedBandId);
    if (band) setYtSearchQuery(band.nameEn || band.nameTh);
  }, [selectedBandId, bands]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) {
      setAuthError(t.admin.wrongPassword);
      return;
    }
    const data = (await res.json()) as { token: string };
    sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
    setToken(data.token);
    setPassword('');
  };

  const handleRescan = async () => {
    setStatusMsg('Scanning library/...');
    const res = await authFetch('/api/admin/rescan', { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as {
        summary: { bandsCreated: number; songsLinked: number; songsCreated: number; scannedFiles: number };
      };
      setStatusMsg(
        `Scanned ${data.summary.scannedFiles} files — linked ${data.summary.songsLinked}, created ${data.summary.songsCreated}, new bands ${data.summary.bandsCreated}`
      );
      await loadSessionAndBands();
      await loadSongs();
      onLibraryChanged();
    }
  };

  const handleRemoveDemo = async () => {
    const res = await authFetch('/api/admin/demo-songs', { method: 'DELETE' });
    if (res.ok) {
      const data = (await res.json()) as { removed: number };
      setStatusMsg(`Removed ${data.removed} demo tracks.`);
      await loadSessionAndBands();
      await loadSongs();
      onLibraryChanged();
    }
  };

  const handleAddBand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBandTh.trim() && !newBandEn.trim()) return;
    const res = await authFetch('/api/admin/bands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nameTh: newBandTh.trim() || newBandEn.trim(),
        nameEn: newBandEn.trim() || newBandTh.trim(),
        accentColor: newBandColor,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { band: Band };
      setNewBandTh('');
      setNewBandEn('');
      await loadSessionAndBands();
      setSelectedBandId(data.band.id);
      onLibraryChanged();
    }
  };

  const handleYtSearchPlaylists = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ytSearchQuery.trim()) return;
    setYtBusy(true);
    setStatusMsg(null);
    const res = await authFetch(
      `/api/admin/youtube/search?type=playlist&q=${encodeURIComponent(ytSearchQuery.trim())}`
    );
    setYtBusy(false);
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setStatusMsg(`YouTube API error: ${err.error || res.status}`);
      return;
    }
    const data = (await res.json()) as { playlists: YtPlaylistHit[] };
    setYtPlaylists(data.playlists);
  };

  const handleYtImportPlaylist = async (playlistIdOrUrl: string) => {
    if (!selectedBandId || !playlistIdOrUrl.trim()) return;
    setYtBusy(true);
    setStatusMsg('Importing playlist tracks via YouTube Data API v3...');
    const res = await authFetch('/api/admin/youtube/import-playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bandId: selectedBandId, playlistUrl: playlistIdOrUrl.trim() }),
    });
    setYtBusy(false);
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setStatusMsg(`Playlist import failed: ${err.error || res.status}`);
      return;
    }
    const data = (await res.json()) as {
      playlistTitle: string;
      summary: { linked: number; created: number; skipped: number };
    };
    setYtPlaylistUrl('');
    setStatusMsg(
      `Imported "${data.playlistTitle}" — linked ${data.summary.linked} seeded songs, added ${data.summary.created} new, skipped ${data.summary.skipped}.`
    );
    await loadSessionAndBands();
    await loadSongs();
    onLibraryChanged();
  };

  const handleYtImportBatchUrls = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBandId || !ytBatchUrls.trim()) return;
    setYtBusy(true);
    setStatusMsg('Importing YouTube links via official oEmbed...');
    const res = await authFetch('/api/admin/youtube/import-urls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bandId: selectedBandId,
        urls: ytBatchUrls,
        album: ytBatchAlbum,
      }),
    });
    setYtBusy(false);
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setStatusMsg(`Import failed: ${err.error || res.status}`);
      return;
    }
    const data = (await res.json()) as {
      summary: { linked: number; created: number; skipped: number };
    };
    setYtBatchUrls('');
    setStatusMsg(
      `Imported YouTube links — linked ${data.summary.linked} seeded songs, added ${data.summary.created} new, skipped ${data.summary.skipped}.`
    );
    await loadSessionAndBands();
    await loadSongs();
    onLibraryChanged();
  };

  const handleAttachAudio = async (songId: number, file: File) => {
    setUploading(true);
    const form = new FormData();
    form.append('songId', String(songId));
    form.append('audio', file);
    const res = await authFetch('/api/admin/upload', { method: 'POST', body: form });
    setUploading(false);
    if (res.ok) {
      setStatusMsg(`Uploaded audio for song #${songId}`);
      await loadSessionAndBands();
      await loadSongs();
      onLibraryChanged();
    }
  };

  const handleUploadNewTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBandId || !uploadFile) return;
    setUploading(true);
    const form = new FormData();
    form.append('bandId', String(selectedBandId));
    form.append('audio', uploadFile);
    if (uploadTitleTh) form.append('titleTh', uploadTitleTh);
    if (uploadTitleEn) form.append('titleEn', uploadTitleEn);
    if (uploadAliases) form.append('aliases', uploadAliases);
    if (uploadAlbum) form.append('album', uploadAlbum);
    if (uploadYear) form.append('releaseYear', uploadYear);

    const res = await authFetch('/api/admin/upload', { method: 'POST', body: form });
    setUploading(false);
    if (res.ok) {
      setUploadTitleTh('');
      setUploadTitleEn('');
      setUploadAliases('');
      setUploadAlbum('');
      setUploadYear('');
      setUploadFile(null);
      setStatusMsg('Uploaded new track!');
      await loadSessionAndBands();
      await loadSongs();
      onLibraryChanged();
    }
  };

  const startEdit = (song: Song) => {
    setEditingSongId(song.id);
    setEditDraft({
      titleTh: song.titleTh,
      titleEn: song.titleEn,
      aliases: song.aliases.join(', '),
      album: song.album,
      releaseYear: song.releaseYear ? String(song.releaseYear) : '',
      customStartSec: song.customStartSec !== null ? String(song.customStartSec) : '',
      youtubeVideoId: song.youtubeVideoId || '',
    });
  };

  const saveEdit = async (songId: number) => {
    if (!editDraft) return;
    const res = await authFetch(`/api/admin/songs/${songId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(editDraft),
    });
    if (res.ok) {
      setEditingSongId(null);
      setEditDraft(null);
      await loadSessionAndBands();
      await loadSongs();
      onLibraryChanged();
    } else {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setStatusMsg(`Save failed: ${err.error || res.status}`);
    }
  };

  const deleteSong = async (songId: number) => {
    const res = await authFetch(`/api/admin/songs/${songId}`, { method: 'DELETE' });
    if (res.ok) {
      await loadSessionAndBands();
      await loadSongs();
      onLibraryChanged();
    }
  };

  const previewHalfSec = (song: Song, customOffset?: string) => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }
    const qs = new URLSearchParams({
      token,
      duration: '0.5',
      t: String(Date.now()),
    });
    if (customOffset !== undefined && customOffset !== '') {
      qs.set('startSec', customOffset);
    }
    const audio = new Audio(`/api/admin/songs/${song.id}/preview?${qs.toString()}`);
    previewAudioRef.current = audio;
    void audio.play();
  };

  if (!token) {
    return (
      <div className="card stack-md" style={{ maxWidth: 420, margin: '40px auto' }}>
        <div className="row-wrap" style={{ gap: 8 }}>
          <KeyRound size={20} color="var(--coral)" />
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.3rem' }}>{t.admin.title}</h2>
        </div>
        <p className="muted" style={{ fontSize: '0.88rem' }}>
          {t.admin.loginPrompt}
        </p>
        <form onSubmit={handleLogin} className="stack-sm">
          <input
            type="password"
            className="input"
            placeholder={t.admin.passwordPlaceholder}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {authError && <div className="banner-danger">{authError}</div>}
          <button type="submit" className="btn btn-primary">
            {t.admin.loginBtn}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="stack-md">
      <div className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.35rem' }}>{t.admin.title}</h2>
          <div className="row-wrap">
            <button type="button" className="btn btn-teal btn-sm" onClick={handleRescan}>
              <FolderSync size={15} />
              <span>{t.admin.rescanBtn}</span>
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={handleRemoveDemo}>
              <Trash2 size={15} />
              <span>{t.admin.removeDemoBtn}</span>
            </button>
          </div>
        </div>
        <div className="muted" style={{ fontSize: '0.82rem' }}>
          {t.admin.folderHint}
        </div>
        {statusMsg && (
          <div style={{ color: 'var(--teal)', fontSize: '0.84rem', fontWeight: 600 }}>{statusMsg}</div>
        )}
      </div>

      {/* Band Tabs + Add Band */}
      <div className="card stack-md">
        <div className="pill-row">
          {bands.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setSelectedBandId(b.id)}
              className={`choice-pill ${selectedBandId === b.id ? 'active' : ''}`}
            >
              {b.nameEn} ({b.playableSongs}/{b.totalSongs})
            </button>
          ))}
        </div>

        <form onSubmit={handleAddBand} className="row-wrap">
          <input
            className="input"
            style={{ maxWidth: 200 }}
            placeholder={t.admin.bandTh}
            value={newBandTh}
            onChange={(e) => setNewBandTh(e.target.value)}
          />
          <input
            className="input"
            style={{ maxWidth: 200 }}
            placeholder={t.admin.bandEn}
            value={newBandEn}
            onChange={(e) => setNewBandEn(e.target.value)}
          />
          <input
            type="color"
            value={newBandColor}
            onChange={(e) => setNewBandColor(e.target.value)}
            style={{ width: 42, height: 42, borderRadius: 8, background: 'transparent', border: '1px solid var(--border)' }}
          />
          <button type="submit" className="btn btn-secondary btn-sm">
            <Plus size={15} />
            <span>{t.admin.addBandBtn}</span>
          </button>
        </form>
      </div>

      {/* Official YouTube Streaming Importer */}
      {selectedBandId && (
        <div className="card stack-md">
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <div className="row-wrap" style={{ gap: 8 }}>
              <Youtube size={20} color="#ff4e45" />
              <span style={{ fontWeight: 700, fontSize: '1rem' }}>
                YouTube Streaming Importer (Official IFrame Embeds)
              </span>
            </div>
            <div className="pill-row">
              <button
                type="button"
                className={`choice-pill ${ytTab === 'playlists' ? 'active' : ''}`}
                onClick={() => setYtTab('playlists')}
              >
                Search Albums / Playlist (API v3)
              </button>
              <button
                type="button"
                className={`choice-pill ${ytTab === 'urls' ? 'active' : ''}`}
                onClick={() => setYtTab('urls')}
              >
                Paste YouTube Links (No API Key)
              </button>
            </div>
          </div>

          {ytTab === 'playlists' ? (
            <div className="stack-md">
              {!hasServerYtKey && (
                <div className="stack-sm">
                  <label className="label" style={{ margin: 0 }}>
                    Official YouTube Data API v3 Key (set <code>YOUTUBE_API_KEY</code> in <code>.env</code> or paste for this session)
                  </label>
                  <input
                    type="password"
                    className="input"
                    placeholder="AIzaSy..."
                    value={sessionYtKey}
                    onChange={(e) => {
                      setSessionYtKey(e.target.value);
                      sessionStorage.setItem(YT_KEY_STORAGE, e.target.value);
                    }}
                  />
                </div>
              )}

              <form onSubmit={handleYtSearchPlaylists} className="row-wrap">
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 200 }}
                  placeholder="Band name e.g. Tattoo Colour, Polycat, Three Man Down..."
                  value={ytSearchQuery}
                  onChange={(e) => setYtSearchQuery(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={ytBusy || (!hasServerYtKey && !sessionYtKey.trim())}
                >
                  <Search size={15} />
                  <span>Search Album Playlists</span>
                </button>
              </form>

              <div className="row-wrap">
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 220 }}
                  placeholder="Or paste a YouTube / YouTube Music playlist URL (list=...) directly"
                  value={ytPlaylistUrl}
                  onChange={(e) => setYtPlaylistUrl(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-teal btn-sm"
                  disabled={ytBusy || !ytPlaylistUrl.trim() || (!hasServerYtKey && !sessionYtKey.trim())}
                  onClick={() => void handleYtImportPlaylist(ytPlaylistUrl)}
                >
                  <Link2 size={15} />
                  <span>Import Playlist</span>
                </button>
              </div>

              {ytPlaylists.length > 0 && (
                <div className="band-grid">
                  {ytPlaylists.map((pl) => (
                    <div
                      key={pl.playlistId}
                      className="card card-compact stack-sm"
                      style={{ background: '#fffcf9' }}
                    >
                      {pl.thumbnailUrl && (
                        <img
                          src={pl.thumbnailUrl}
                          alt={pl.title}
                          style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover', borderRadius: 8 }}
                        />
                      )}
                      <div style={{ fontWeight: 700, fontSize: '0.86rem', lineHeight: 1.3 }}>{pl.title}</div>
                      <div className="muted" style={{ fontSize: '0.75rem' }}>
                        {pl.channelTitle}
                      </div>
                      <button
                        type="button"
                        className="btn btn-teal btn-sm"
                        disabled={ytBusy}
                        onClick={() => void handleYtImportPlaylist(pl.playlistId)}
                      >
                        <Plus size={14} />
                        <span>Import All Tracks</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleYtImportBatchUrls} className="stack-sm">
              <div className="muted" style={{ fontSize: '0.82rem' }}>
                Paste YouTube / YouTube Music video URLs (one per line, or <code>Song Title | URL</code>). Titles are fetched via official YouTube oEmbed and automatically linked to matching pre-seeded Tattoo Colour tracks!
              </div>
              <textarea
                className="input"
                rows={4}
                placeholder={'https://www.youtube.com/watch?v=...\nขาหมู | https://youtu.be/...'}
                value={ytBatchUrls}
                onChange={(e) => setYtBatchUrls(e.target.value)}
              />
              <div className="row-wrap">
                <input
                  className="input"
                  style={{ maxWidth: 260 }}
                  placeholder="Optional Album Name"
                  value={ytBatchAlbum}
                  onChange={(e) => setYtBatchAlbum(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={ytBusy || !ytBatchUrls.trim()}>
                  <Youtube size={15} />
                  <span>Import YouTube Links</span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Upload new local audio track */}
      {selectedBandId && (
        <div className="card stack-sm">
          <div className="label">{t.admin.uploadNewTitle}</div>
          <form onSubmit={handleUploadNewTrack} className="settings-grid">
            <input
              className="input"
              placeholder="ชื่อเพลง (ไทย)"
              value={uploadTitleTh}
              onChange={(e) => setUploadTitleTh(e.target.value)}
            />
            <input
              className="input"
              placeholder="English / Romanized"
              value={uploadTitleEn}
              onChange={(e) => setUploadTitleEn(e.target.value)}
            />
            <input
              className="input"
              placeholder={t.admin.aliases}
              value={uploadAliases}
              onChange={(e) => setUploadAliases(e.target.value)}
            />
            <input
              className="input"
              placeholder="Album"
              value={uploadAlbum}
              onChange={(e) => setUploadAlbum(e.target.value)}
            />
            <input
              className="input"
              placeholder="Year"
              type="number"
              value={uploadYear}
              onChange={(e) => setUploadYear(e.target.value)}
            />
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
              className="input"
            />
            <button type="submit" className="btn btn-secondary btn-sm" disabled={uploading || !uploadFile}>
              <Upload size={15} />
              <span>{t.admin.attachAudio}</span>
            </button>
          </form>
        </div>
      )}

      {/* Songs Table */}
      <div className="card">
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Source</th>
                <th>Song / Aliases</th>
                <th>Album / Year</th>
                <th>Start (s)</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {songs.map((song) => {
                const isEditing = editingSongId === song.id && editDraft;
                return (
                  <tr key={song.id}>
                    <td>
                      {song.isDemo ? (
                        <span className="status-badge badge-amber">
                          {t.admin.demoTag}
                        </span>
                      ) : song.sourceType === 'local' ? (
                        <span className="status-badge badge-success">
                          <CheckCircle2 size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                          Local
                        </span>
                      ) : song.sourceType === 'youtube' ? (
                        <span className="status-badge badge-rose">
                          <Youtube size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                          YouTube
                        </span>
                      ) : (
                        <span className="status-badge badge-muted">
                          {t.admin.needsAudio}
                        </span>
                      )}
                    </td>

                    <td>
                      {isEditing ? (
                        <div className="stack-sm">
                          <input
                            className="input"
                            value={editDraft.titleTh}
                            onChange={(e) => setEditDraft({ ...editDraft, titleTh: e.target.value })}
                          />
                          <input
                            className="input"
                            placeholder="EN / Romanized"
                            value={editDraft.titleEn}
                            onChange={(e) => setEditDraft({ ...editDraft, titleEn: e.target.value })}
                          />
                          <input
                            className="input"
                            placeholder={t.admin.aliases}
                            value={editDraft.aliases}
                            onChange={(e) => setEditDraft({ ...editDraft, aliases: e.target.value })}
                          />
                          <input
                            className="input"
                            placeholder="YouTube URL or 11-char Video ID"
                            value={editDraft.youtubeVideoId}
                            onChange={(e) => setEditDraft({ ...editDraft, youtubeVideoId: e.target.value })}
                          />
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontWeight: 700 }}>
                            {song.titleTh}
                            {song.titleEn && song.titleEn !== song.titleTh && (
                              <span className="muted" style={{ marginLeft: 6, fontWeight: 400 }}>
                                ({song.titleEn})
                              </span>
                            )}
                          </div>
                          {song.aliases.length > 0 && (
                            <div className="muted" style={{ fontSize: '0.75rem' }}>
                              {song.aliases.join(', ')}
                            </div>
                          )}
                          {song.youtubeVideoId && (
                            <div className="mono muted" style={{ fontSize: '0.72rem' }}>
                              yt:{song.youtubeVideoId}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td>
                      {isEditing ? (
                        <div className="stack-sm">
                          <input
                            className="input"
                            value={editDraft.album}
                            onChange={(e) => setEditDraft({ ...editDraft, album: e.target.value })}
                          />
                          <input
                            className="input"
                            type="number"
                            value={editDraft.releaseYear}
                            onChange={(e) => setEditDraft({ ...editDraft, releaseYear: e.target.value })}
                          />
                        </div>
                      ) : (
                        <span className="muted">
                          {[song.album, song.releaseYear].filter(Boolean).join(' • ') || '—'}
                        </span>
                      )}
                    </td>

                    <td className="mono">
                      {isEditing ? (
                        <input
                          className="input mono"
                          style={{ width: 84 }}
                          type="number"
                          step="0.1"
                          placeholder={String(song.autoStartSec)}
                          value={editDraft.customStartSec}
                          onChange={(e) => setEditDraft({ ...editDraft, customStartSec: e.target.value })}
                        />
                      ) : (
                        <span>
                          {song.customStartSec !== null
                            ? `${song.customStartSec}s (custom)`
                            : `${song.autoStartSec}s (auto)`}
                        </span>
                      )}
                    </td>

                    <td>
                      <div className="row-wrap">
                        {song.sourceType === 'local' && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => previewHalfSec(song, isEditing ? editDraft.customStartSec : undefined)}
                          >
                            <Play size={13} />
                            <span>{t.admin.previewHalfSec}</span>
                          </button>
                        )}

                        <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                          <Upload size={13} />
                          <span>{song.sourceType === 'local' ? 'Replace' : t.admin.attachAudio}</span>
                          <input
                            type="file"
                            accept="audio/*"
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleAttachAudio(song.id, f);
                            }}
                          />
                        </label>

                        {isEditing ? (
                          <button
                            type="button"
                            className="btn btn-teal btn-sm"
                            onClick={() => void saveEdit(song.id)}
                          >
                            <Save size={13} />
                            <span>{t.admin.save}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => startEdit(song)}
                          >
                            Edit / YT
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void deleteSong(song.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
