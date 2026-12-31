import { normalizeQuery } from '@thai-song-race/shared';
import type { CatalogDB } from './db.js';

export interface ParsedYouTubeInput {
  videoId: string | null;
  playlistId: string | null;
}

export interface YouTubeTrackCandidate {
  videoId: string;
  rawTitle: string;
  channelTitle?: string;
  thumbnailUrl?: string | null;
  durationSec?: number | null;
  album?: string;
}

export interface YouTubePlaylistResult {
  playlistId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string | null;
}

export interface YouTubeImportSummary {
  linked: number;
  created: number;
  skipped: number;
  totalProcessed: number;
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** Parse videoId and/or playlistId from youtube.com, music.youtube.com, youtu.be, or bare ID. */
export function parseYouTubeInput(raw: string): ParsedYouTubeInput {
  const trimmed = raw.trim();
  if (!trimmed) return { videoId: null, playlistId: null };

  if (VIDEO_ID_RE.test(trimmed)) {
    return { videoId: trimmed, playlistId: null };
  }

  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.toLowerCase();
    const playlistId = url.searchParams.get('list');

    if (host.includes('youtu.be')) {
      const seg = url.pathname.replace(/^\/+/, '').split('/')[0] || '';
      return {
        videoId: VIDEO_ID_RE.test(seg) ? seg : null,
        playlistId: playlistId || null,
      };
    }

    if (host.includes('youtube.com')) {
      const v = url.searchParams.get('v');
      if (v && VIDEO_ID_RE.test(v)) {
        return { videoId: v, playlistId: playlistId || null };
      }
      const pathParts = url.pathname.split('/').filter(Boolean);
      if ((pathParts[0] === 'embed' || pathParts[0] === 'shorts') && pathParts[1] && VIDEO_ID_RE.test(pathParts[1])) {
        return { videoId: pathParts[1], playlistId: playlistId || null };
      }
      return { videoId: null, playlistId: playlistId || null };
    }
  } catch {
    // Fall through
  }

  return { videoId: null, playlistId: null };
}

/** Parse ISO-8601 YouTube duration (e.g. PT3M45S) into seconds. */
export function parseIso8601Duration(iso: string): number | null {
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const s = Number(m[3] || 0);
  const total = h * 3600 + min * 60 + s;
  return total > 0 ? total : null;
}

/** Strip common YouTube MV/Audio labels & band prefixes to isolate the song title. */
export function cleanYouTubeTrackTitle(rawTitle: string, bandNames: string[]): string {
  let title = rawTitle
    .replace(/\[[^\]]*(official|mv|music video|audio|lyric|live|ver\.|version|hd|4k)[^\]]*\]/gi, '')
    .replace(/\([^)]*(official|mv|music video|audio|lyric|live|ver\.|version|hd|4k)[^)]*\)/gi, '')
    .replace(/\|\s*(official|mv|music video|audio|lyric).*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Split "Band - Song" or "Song - Band" if one side matches a known band name
  const normalizedBands = bandNames.map((b) => normalizeQuery(b)).filter(Boolean);
  const dashParts = title.split(/\s+[-–—|]\s+/).map((p) => p.trim()).filter(Boolean);
  if (dashParts.length >= 2) {
    const remaining = dashParts.filter((part) => {
      const np = normalizeQuery(part);
      return !normalizedBands.some(
        (b) => np === b || np.includes(b) || (np.length >= 4 && b.includes(np))
      );
    });
    if (remaining.length > 0) {
      title = remaining[0];
    }
  }

  return title.replace(/^["'“”]+|["'“”]+$/g, '').trim() || rawTitle.trim();
}

/** Fetch public title & thumbnail via official YouTube oEmbed (no API key required). */
export async function fetchYouTubeOEmbed(videoId: string): Promise<YouTubeTrackCandidate> {
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
  const res = await fetch(oembedUrl);
  if (!res.ok) {
    return {
      videoId,
      rawTitle: videoId,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };
  }
  const data = (await res.json()) as {
    title?: string;
    author_name?: string;
    thumbnail_url?: string;
  };
  return {
    videoId,
    rawTitle: data.title || videoId,
    channelTitle: data.author_name,
    thumbnailUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
}

/** Search official YouTube Data API v3 for a band's album playlists. */
export async function searchYouTubePlaylists(
  query: string,
  apiKey: string,
  maxResults = 12
): Promise<YouTubePlaylistResult[]> {
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'playlist',
    q: query,
    maxResults: String(Math.min(25, Math.max(1, maxResults))),
    key: apiKey,
  });

  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params.toString()}`);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`YouTube API search failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    items?: Array<{
      id?: { playlistId?: string };
      snippet?: {
        title?: string;
        channelTitle?: string;
        thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
      };
    }>;
  };

  return (data.items || [])
    .filter((it) => Boolean(it.id?.playlistId))
    .map((it) => ({
      playlistId: it.id!.playlistId!,
      title: it.snippet?.title || 'Untitled Playlist',
      channelTitle: it.snippet?.channelTitle || '',
      thumbnailUrl:
        it.snippet?.thumbnails?.medium?.url ||
        it.snippet?.thumbnails?.high?.url ||
        it.snippet?.thumbnails?.default?.url ||
        null,
    }));
}

/** Search official YouTube Data API v3 for music videos matching a band query. */
export async function searchYouTubeMusicVideos(
  query: string,
  apiKey: string,
  maxResults = 20
): Promise<YouTubeTrackCandidate[]> {
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    videoCategoryId: '10',
    videoEmbeddable: 'true',
    q: query,
    maxResults: String(Math.min(25, Math.max(1, maxResults))),
    key: apiKey,
  });

  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${params.toString()}`);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`YouTube API video search failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    items?: Array<{
      id?: { videoId?: string };
      snippet?: {
        title?: string;
        channelTitle?: string;
        thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
      };
    }>;
  };

  const candidates: YouTubeTrackCandidate[] = (data.items || [])
    .filter((it) => Boolean(it.id?.videoId))
    .map((it) => ({
      videoId: it.id!.videoId!,
      rawTitle: it.snippet?.title || it.id!.videoId!,
      channelTitle: it.snippet?.channelTitle,
      thumbnailUrl:
        it.snippet?.thumbnails?.high?.url ||
        it.snippet?.thumbnails?.medium?.url ||
        `https://i.ytimg.com/vi/${it.id!.videoId!}/hqdefault.jpg`,
    }));

  return enrichVideoDurations(candidates, apiKey);
}

/** Fetch all tracks in a YouTube / YouTube Music playlist via official YouTube Data API v3. */
export async function fetchYouTubePlaylistTracks(
  playlistId: string,
  apiKey: string,
  maxTracks = 100
): Promise<{ playlistTitle: string; tracks: YouTubeTrackCandidate[] }> {
  // Fetch playlist title
  let playlistTitle = '';
  const metaParams = new URLSearchParams({
    part: 'snippet',
    id: playlistId,
    key: apiKey,
  });
  const metaRes = await fetch(`https://www.googleapis.com/youtube/v3/playlists?${metaParams.toString()}`);
  if (metaRes.ok) {
    const metaJson = (await metaRes.json()) as {
      items?: Array<{ snippet?: { title?: string } }>;
    };
    playlistTitle = metaJson.items?.[0]?.snippet?.title || '';
  }

  const tracks: YouTubeTrackCandidate[] = [];
  let pageToken: string | undefined;

  while (tracks.length < maxTracks) {
    const params = new URLSearchParams({
      part: 'snippet,contentDetails',
      playlistId,
      maxResults: '50',
      key: apiKey,
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${params.toString()}`);
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`YouTube API playlistItems failed (${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      nextPageToken?: string;
      items?: Array<{
        snippet?: {
          title?: string;
          videoOwnerChannelTitle?: string;
          thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
          resourceId?: { videoId?: string };
        };
        contentDetails?: { videoId?: string };
      }>;
    };

    for (const item of data.items || []) {
      const videoId = item.contentDetails?.videoId || item.snippet?.resourceId?.videoId;
      const rawTitle = item.snippet?.title || '';
      if (!videoId || rawTitle === 'Private video' || rawTitle === 'Deleted video') continue;
      tracks.push({
        videoId,
        rawTitle,
        channelTitle: item.snippet?.videoOwnerChannelTitle,
        thumbnailUrl:
          item.snippet?.thumbnails?.high?.url ||
          item.snippet?.thumbnails?.medium?.url ||
          `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        album: playlistTitle || undefined,
      });
      if (tracks.length >= maxTracks) break;
    }

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  const enriched = await enrichVideoDurations(tracks, apiKey);
  return { playlistTitle, tracks: enriched };
}

async function enrichVideoDurations(
  tracks: YouTubeTrackCandidate[],
  apiKey: string
): Promise<YouTubeTrackCandidate[]> {
  if (tracks.length === 0) return tracks;
  const durationMap = new Map<string, number>();

  for (let i = 0; i < tracks.length; i += 50) {
    const chunk = tracks.slice(i, i + 50);
    const params = new URLSearchParams({
      part: 'contentDetails',
      id: chunk.map((t) => t.videoId).join(','),
      key: apiKey,
    });
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params.toString()}`);
    if (!res.ok) continue;
    const data = (await res.json()) as {
      items?: Array<{ id?: string; contentDetails?: { duration?: string } }>;
    };
    for (const item of data.items || []) {
      if (item.id && item.contentDetails?.duration) {
        const sec = parseIso8601Duration(item.contentDetails.duration);
        if (sec) durationMap.set(item.id, sec);
      }
    }
  }

  return tracks.map((t) => ({
    ...t,
    durationSec: durationMap.get(t.videoId) ?? t.durationSec ?? null,
  }));
}

/**
 * Link fetched YouTube tracks to existing seeded songs in the band (by Thai/English/alias match)
 * or insert new playable YouTube-streamed songs.
 */
export function importYouTubeTracksIntoBand(
  db: CatalogDB,
  bandId: number,
  tracks: YouTubeTrackCandidate[],
  defaultAlbum = ''
): YouTubeImportSummary {
  const band = db.getBandById(bandId);
  if (!band) {
    throw new Error('band_not_found');
  }

  const existingSongs = db.listSongs({ bandId, includeDemo: false });
  const bandNames = [band.nameTh, band.nameEn];
  const summary: YouTubeImportSummary = {
    linked: 0,
    created: 0,
    skipped: 0,
    totalProcessed: tracks.length,
  };

  for (const track of tracks) {
    // Skip if videoId is already attached to any song in this band
    if (existingSongs.some((s) => s.youtubeVideoId === track.videoId)) {
      summary.skipped++;
      continue;
    }

    const cleanedTitle = cleanYouTubeTrackTitle(track.rawTitle, bandNames);
    const normCleaned = normalizeQuery(cleanedTitle);
    const normRaw = normalizeQuery(track.rawTitle);

    const matched = existingSongs.find((song) => {
      if (song.youtubeVideoId) return false;
      const keys = [song.titleTh, song.titleEn, ...song.aliases]
        .filter(Boolean)
        .map((k) => normalizeQuery(k));
      return keys.some(
        (k) =>
          k === normCleaned ||
          k.replace(/\s+/g, '') === normCleaned.replace(/\s+/g, '') ||
          (k.length >= 2 && normCleaned.includes(k)) ||
          (normCleaned.length >= 3 && k.includes(normCleaned)) ||
          (k.length >= 3 && normRaw.includes(k))
      );
    });

    if (matched) {
      const updated = db.updateSong(matched.id, {
        youtubeVideoId: track.videoId,
        externalCoverUrl: track.thumbnailUrl ?? undefined,
        durationSec: matched.durationSec ?? track.durationSec ?? 210,
        album: matched.album || track.album || defaultAlbum,
      });
      if (updated) matched.youtubeVideoId = updated.youtubeVideoId;
      summary.linked++;
    } else {
      const isAsciiOnly = /^[\x00-\x7F]+$/.test(cleanedTitle);
      const created = db.createSong({
        bandId,
        titleTh: cleanedTitle,
        titleEn: isAsciiOnly ? cleanedTitle : '',
        aliases: cleanedTitle !== track.rawTitle ? [track.rawTitle] : [],
        album: track.album || defaultAlbum,
        youtubeVideoId: track.videoId,
        externalCoverUrl: track.thumbnailUrl ?? null,
        durationSec: track.durationSec ?? 210,
        autoStartSec: 0,
        isDemo: false,
      });
      existingSongs.push(created);
      summary.created++;
    }
  }

  return summary;
}
