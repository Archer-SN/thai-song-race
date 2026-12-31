/**
 * Official YouTube IFrame Player API controller for progressive 0.5s -> 12s snippet streaming
 * and full Reveal playback — with muted pre-buffering, mobile gesture support, and error recovery.
 */

interface YTPlayerInstance {
  cueVideoById: (opts: { videoId: string; startSeconds?: number }) => void;
  loadVideoById: (opts: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  mute: () => void;
  unMute: () => void;
  setVolume: (vol: number) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        opts: {
          width?: string | number;
          height?: string | number;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: () => void;
            onStateChange?: (ev: { data: number }) => void;
            onError?: (ev: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: {
        UNSTARTED: -1;
        ENDED: 0;
        PLAYING: 1;
        PAUSED: 2;
        BUFFERING: 3;
        CUED: 5;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

export type YouTubePlaybackIssue = 'blocked' | 'error' | null;

let apiLoadPromise: Promise<void> | null = null;

function ensureYouTubeIframeApi(): Promise<void> {
  if (window.YT && window.YT.Player) {
    return Promise.resolve();
  }
  if (apiLoadPromise) return apiLoadPromise;

  apiLoadPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }
  });
  return apiLoadPromise;
}

class YouTubeStreamEngine {
  private player: YTPlayerInstance | null = null;
  private readyPromise: Promise<YTPlayerInstance> | null = null;
  private hostElement: HTMLElement | null = null;
  private currentVideoId: string | null = null;
  private bufferedVideoId: string | null = null;
  private preparedAtSec: number | null = null;
  private monitorInterval: number | null = null;
  private delayTimer: number | null = null;
  private safetyTimer: number | null = null;
  private blockedTimer: number | null = null;
  private volume = 90;
  private stateListeners = new Set<(state: number) => void>();
  private errorListeners = new Set<(code: number) => void>();
  private activePlayId = 0;

  async mount(container: HTMLElement): Promise<YTPlayerInstance> {
    if (this.player && this.hostElement === container) {
      return this.player;
    }
    this.unmount();
    this.hostElement = container;

    this.readyPromise = new Promise<YTPlayerInstance>((resolve) => {
      void ensureYouTubeIframeApi().then(() => {
        if (!this.hostElement) return;
        const inner = document.createElement('div');
        this.hostElement.innerHTML = '';
        this.hostElement.appendChild(inner);

        const instance = new window.YT!.Player(inner, {
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 0,
            controls: 1,
            disablekb: 1,
            enablejsapi: 1,
            modestbranding: 1,
            origin: window.location.origin,
            playsinline: 1,
            rel: 0,
          },
          events: {
            onReady: () => {
              instance.setVolume(this.volume);
              this.player = instance;
              resolve(instance);
            },
            onStateChange: (ev) => {
              for (const fn of this.stateListeners) {
                try {
                  fn(ev.data);
                } catch {
                  // ignore listener errors
                }
              }
            },
            onError: (ev) => {
              for (const fn of this.errorListeners) {
                try {
                  fn(ev.data);
                } catch {
                  // ignore listener errors
                }
              }
            },
          },
        });
      });
    });

    return this.readyPromise;
  }

  unmount(): void {
    this.stopTimers();
    this.stateListeners.clear();
    this.errorListeners.clear();
    if (this.player) {
      try {
        this.player.destroy();
      } catch {
        // ignore
      }
      this.player = null;
    }
    this.readyPromise = null;
    this.currentVideoId = null;
    this.bufferedVideoId = null;
    this.preparedAtSec = null;
    this.hostElement = null;
  }

  /** Call synchronously inside a user tap (Create / Join / Start / Replay) to unlock mobile playback. */
  unlock(): void {
    if (!this.player) return;
    try {
      this.player.unMute();
      this.player.setVolume(this.volume);
    } catch {
      // ignore
    }
  }

  private async getPlayer(timeoutMs = 1500): Promise<YTPlayerInstance | null> {
    if (this.player) return this.player;
    if (!this.readyPromise) return null;
    return Promise.race([
      this.readyPromise,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
    ]);
  }

  private stopTimers(): void {
    this.activePlayId++;
    if (this.delayTimer !== null) {
      window.clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }
    if (this.monitorInterval !== null) {
      window.clearInterval(this.monitorInterval);
      this.monitorInterval = null;
    }
    if (this.safetyTimer !== null) {
      window.clearTimeout(this.safetyTimer);
      this.safetyTimer = null;
    }
    if (this.blockedTimer !== null) {
      window.clearTimeout(this.blockedTimer);
      this.blockedTimer = null;
    }
  }

  stop(): void {
    this.stopTimers();
    try {
      this.player?.pauseVideo();
    } catch {
      // ignore
    }
  }

  /**
   * Fast pre-buffer of a new YouTube track while muted with a tight cap so rooms
   * never stall on "Syncing..." and subsequent stages don't double-seek or reload.
   */
  async prepareVideo(videoId: string, startSec: number): Promise<void> {
    this.stopTimers();
    const player = await this.getPlayer(1500);
    if (!player) return;

    // Already loaded this exact video (e.g. advancing from 0.5s -> 1s -> 2s): rewind once, never reload!
    if (this.currentVideoId === videoId) {
      try {
        player.pauseVideo();
        const cur = player.getCurrentTime();
        if (!Number.isFinite(cur) || Math.abs(cur - startSec) > 0.25) {
          player.seekTo(startSec, true);
        }
        this.preparedAtSec = startSec;
      } catch {
        // ignore
      }
      return;
    }

    this.currentVideoId = videoId;
    this.bufferedVideoId = null;
    this.preparedAtSec = null;

    // Muted loadVideoById triggers DASH buffering; cap wait tightly at 1.6s
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (buffered: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        this.stateListeners.delete(onState);
        this.errorListeners.delete(onErr);
        if (buffered) {
          this.bufferedVideoId = videoId;
          try {
            player.pauseVideo();
            const cur = player.getCurrentTime();
            if (!Number.isFinite(cur) || Math.abs(cur - startSec) > 0.25) {
              player.seekTo(startSec, true);
            }
            this.preparedAtSec = startSec;
          } catch {
            // ignore
          }
        }
        resolve();
      };

      const onState = (state: number) => {
        if (state === 1) {
          // PLAYING while muted -> stream decoded and ready!
          finish(true);
        }
      };
      const onErr = () => {
        finish(false);
      };

      this.stateListeners.add(onState);
      this.errorListeners.add(onErr);
      const timeoutId = window.setTimeout(() => finish(false), 1600);

      try {
        player.mute();
        player.loadVideoById({ videoId, startSeconds: startSec });
      } catch {
        finish(false);
      }
    });
  }

  /**
   * Play a precise duration snippet. When player is mounted and delayMs <= 15 (e.g., Replay tap),
   * executes synchronously inside the user gesture so iOS Safari / Android Chrome allow audio.
   */
  playSnippet(
    videoId: string,
    startSec: number,
    durationSec: number,
    delayMs = 0,
    onStart?: () => void,
    onEnd?: () => void,
    onIssue?: (issue: YouTubePlaybackIssue, errorCode?: number) => void
  ): void {
    this.stopTimers();
    const playId = this.activePlayId;

    const executeWithPlayer = (player: YTPlayerInstance) => {
      if (this.activePlayId !== playId) return;

      const run = () => {
        if (this.activePlayId !== playId) return;

        const onErr = (code: number) => {
          if (this.activePlayId !== playId) return;
          this.errorListeners.delete(onErr);
          this.stopTimers();
          onIssue?.('error', code);
          onEnd?.();
        };
        this.errorListeners.add(onErr);

        try {
          player.unMute();
          player.setVolume(this.volume);
          if (this.currentVideoId !== videoId) {
            this.currentVideoId = videoId;
            this.bufferedVideoId = null;
            this.preparedAtSec = null;
            player.loadVideoById({ videoId, startSeconds: startSec });
          } else {
            const cur = player.getCurrentTime();
            const alreadyPositioned =
              this.preparedAtSec === startSec &&
              Number.isFinite(cur) &&
              Math.abs(cur - startSec) <= 0.35;
            this.preparedAtSec = null;
            if (!alreadyPositioned) {
              player.seekTo(startSec, true);
            }
            player.playVideo();
          }
        } catch {
          this.errorListeners.delete(onErr);
          onIssue?.('error');
          onEnd?.();
          return;
        }

        let started = false;
        let accumulatedPlaySec = 0;
        let lastTickMs = 0;
        let startMediaPos = startSec;

        // If playback hasn't started within 2.2s, notify UI (likely mobile autoplay block or slow buffer)
        this.blockedTimer = window.setTimeout(() => {
          if (this.activePlayId !== playId || started) return;
          onIssue?.('blocked');
        }, 2200);

        this.monitorInterval = window.setInterval(() => {
          if (this.activePlayId !== playId) return;
          try {
            const state = player.getPlayerState();
            const cur = player.getCurrentTime();
            const now = performance.now();

            if (!started && state === 1) {
              started = true;
              this.bufferedVideoId = videoId;
              lastTickMs = now;
              startMediaPos = Number.isFinite(cur) ? cur : startSec;
              if (this.blockedTimer !== null) {
                window.clearTimeout(this.blockedTimer);
                this.blockedTimer = null;
              }
              onIssue?.(null);
              onStart?.();
              return;
            }

            if (started) {
              if (state === 1) {
                accumulatedPlaySec += Math.max(0, (now - lastTickMs) / 1000);
                lastTickMs = now;
              } else if (state === 3) {
                // Buffering mid-snippet: don't burn snippet duration while stalled
                lastTickMs = now;
              } else if (state === 0) {
                // Ended early
                this.errorListeners.delete(onErr);
                this.stopTimers();
                onEnd?.();
                return;
              }

              const elapsedByMedia = Number.isFinite(cur) ? cur - startMediaPos : 0;
              if (elapsedByMedia >= durationSec || accumulatedPlaySec >= durationSec + 0.08) {
                this.errorListeners.delete(onErr);
                this.stopTimers();
                player.pauseVideo();
                onEnd?.();
              }
            }
          } catch {
            this.errorListeners.delete(onErr);
            this.stopTimers();
            onEnd?.();
          }
        }, 25);

        // Generous safety cap so buffering doesn't silently kill playback too early
        this.safetyTimer = window.setTimeout(() => {
          if (this.activePlayId !== playId) return;
          this.errorListeners.delete(onErr);
          this.stopTimers();
          try {
            player.pauseVideo();
          } catch {
            // ignore
          }
          if (!started) {
            onIssue?.('blocked');
          }
          onEnd?.();
        }, durationSec * 1000 + 9000);
      };

      if (delayMs > 15) {
        this.delayTimer = window.setTimeout(() => {
          this.delayTimer = null;
          run();
        }, delayMs);
      } else {
        // Synchronous execution preserves mobile user gesture on tap!
        run();
      }
    };

    if (this.player) {
      executeWithPlayer(this.player);
    } else {
      void this.getPlayer().then((p) => {
        if (p) executeWithPlayer(p);
      });
    }
  }

  async playReveal(videoId: string, startSec: number): Promise<void> {
    this.stopTimers();
    const player = await this.getPlayer();
    if (!player) return;

    try {
      player.unMute();
      player.setVolume(this.volume);
      if (this.currentVideoId !== videoId) {
        this.currentVideoId = videoId;
        this.bufferedVideoId = null;
        player.loadVideoById({ videoId, startSeconds: startSec });
      } else {
        player.seekTo(startSec, true);
        player.playVideo();
      }
    } catch {
      // ignore
    }
  }
}

export const youtubeEngine = new YouTubeStreamEngine();
