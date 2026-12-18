export type SfxName =
  | "start"
  | "eat-yoyu"
  | "eat-power"
  | "eat-super"
  | "eat-panda"
  | "extra-life"
  | "stage-clear"
  | "death"
  | "game-over"
  | "ui-click";

const SFX_FILES: Record<SfxName, { url: string; gain: number }> = {
  start: { url: "/audio/sfx/start.ogg", gain: 0.5 },
  "eat-yoyu": { url: "/audio/sfx/eat-yoyu.ogg", gain: 0.25 },
  "eat-power": { url: "/audio/sfx/eat-power.ogg", gain: 0.55 },
  "eat-super": { url: "/audio/sfx/eat-super.ogg", gain: 0.6 },
  "eat-panda": { url: "/audio/sfx/eat-panda.ogg", gain: 0.65 },
  "extra-life": { url: "/audio/sfx/extra-life.ogg", gain: 0.6 },
  "stage-clear": { url: "/audio/sfx/stage-clear.ogg", gain: 0.55 },
  death: { url: "/audio/sfx/death.ogg", gain: 0.65 },
  "game-over": { url: "/audio/sfx/game-over.ogg", gain: 0.6 },
  "ui-click": { url: "/audio/sfx/ui-click.ogg", gain: 0.35 },
};

const BGM_URL = "/audio/bgm/bgm.ogg";
const BGM_GAIN = 0.23;

const LS_MUTE_KEY = "pacyuu_sfx_muted";
const LS_BGM_MUTE_KEY = "pacyuu_bgm_muted";

export class AudioManager {
  private ctx: AudioContext | null = null;
  private rawBuffers = new Map<SfxName, ArrayBuffer>();
  private decodedBuffers = new Map<SfxName, AudioBuffer>();
  private rawBgmBuffer: ArrayBuffer | null = null;
  private decodedBgmBuffer: AudioBuffer | null = null;
  private bgmSource: AudioBufferSourceNode | null = null;
  private bgmDesired = false;
  private decodingPromise: Promise<void> | null = null;
  private muted: boolean;
  private bgmMuted: boolean;
  private yoyuPitchToggle = false;
  private lastYoyuPlayedAt = 0;

  constructor() {
    this.muted = localStorage.getItem(LS_MUTE_KEY) === "true";
    this.bgmMuted = localStorage.getItem(LS_BGM_MUTE_KEY) === "true";
    void this.prefetchAll();
  }

  isMuted(): boolean {
    return this.muted;
  }

  isBgmMuted(): boolean {
    return this.bgmMuted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    localStorage.setItem(LS_MUTE_KEY, String(this.muted));
    if (!this.muted) {
      this.unlock();
      this.play("ui-click");
    }
    return this.muted;
  }

  toggleBgmMute(): boolean {
    this.bgmMuted = !this.bgmMuted;
    localStorage.setItem(LS_BGM_MUTE_KEY, String(this.bgmMuted));
    this.unlock();
    this.play("ui-click");
    if (this.bgmMuted) {
      this.stopBgmNode();
    } else if (this.bgmDesired) {
      this.ensureBgmPlaying();
    }
    return this.bgmMuted;
  }

  setBgmPlaying(active: boolean): void {
    this.bgmDesired = active;
    if (!active) {
      this.stopBgmNode();
      return;
    }
    if (!this.bgmMuted) {
      this.ensureBgmPlaying();
    }
  }

  /** Must be called on a user gesture (click / keydown) so browsers allow audio playback. */
  unlock(): void {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().then(() => {
        if (this.bgmDesired && !this.bgmMuted) {
          this.ensureBgmPlaying();
        }
      });
    }
    if (!this.decodingPromise) {
      this.decodingPromise = this.decodeAvailable().finally(() => {
        this.decodingPromise = null;
      });
    }
  }

  private async prefetchAll(): Promise<void> {
    const entries = Object.entries(SFX_FILES) as [SfxName, { url: string; gain: number }][];
    await Promise.all([
      ...entries.map(async ([name, cfg]) => {
        try {
          const res = await fetch(cfg.url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          this.rawBuffers.set(name, arr);
        } catch {
          // Audio is non-critical; fail silently if offline or unsupported
        }
      }),
      (async () => {
        try {
          const res = await fetch(BGM_URL);
          if (!res.ok) return;
          this.rawBgmBuffer = await res.arrayBuffer();
        } catch {
          // BGM is optional
        }
      })(),
    ]);
    if (this.ctx) {
      await this.decodeAvailable();
    }
  }

  private async decodeAvailable(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;

    const tasks: Promise<void>[] = [];
    for (const [name, raw] of this.rawBuffers.entries()) {
      if (this.decodedBuffers.has(name)) continue;
      // Slice copy because decodeAudioData detaches the ArrayBuffer
      const copy = raw.slice(0);
      tasks.push(
        ctx
          .decodeAudioData(copy)
          .then((buf) => {
            this.decodedBuffers.set(name, buf);
          })
          .catch(() => {
            // Gracefully ignore unsupported codec (e.g. Safari without Ogg Vorbis)
          })
      );
    }

    if (this.rawBgmBuffer && !this.decodedBgmBuffer) {
      const copy = this.rawBgmBuffer.slice(0);
      tasks.push(
        ctx
          .decodeAudioData(copy)
          .then((buf) => {
            this.decodedBgmBuffer = buf;
          })
          .catch(() => {
            // Ignore unsupported codec
          })
      );
    }

    await Promise.all(tasks);
    if (this.bgmDesired && !this.bgmMuted) {
      this.ensureBgmPlaying();
    }
  }

  private ensureBgmPlaying(): void {
    if (this.bgmMuted || !this.bgmDesired || this.bgmSource) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state === "suspended") return;

    if (!this.decodedBgmBuffer) {
      if (this.rawBgmBuffer && !this.decodingPromise) {
        this.decodingPromise = this.decodeAvailable().finally(() => {
          this.decodingPromise = null;
        });
      }
      return;
    }

    const source = ctx.createBufferSource();
    source.buffer = this.decodedBgmBuffer;
    source.loop = true;

    const gainNode = ctx.createGain();
    gainNode.gain.value = BGM_GAIN;

    source.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.onended = () => {
      if (this.bgmSource === source) {
        this.bgmSource = null;
      }
    };
    this.bgmSource = source;
    source.start();
  }

  private stopBgmNode(): void {
    if (!this.bgmSource) return;
    try {
      this.bgmSource.stop();
    } catch {
      // Ignore if already stopped
    }
    this.bgmSource.disconnect();
    this.bgmSource = null;
  }

  play(name: SfxName, playbackRate = 1.0): void {
    if (this.muted) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state === "suspended") return;

    const buf = this.decodedBuffers.get(name);
    if (!buf) {
      // Trigger lazy decode if raw bytes arrived after unlock
      if (this.rawBuffers.has(name) && !this.decodingPromise) {
        this.decodingPromise = this.decodeAvailable().finally(() => {
          this.decodingPromise = null;
        });
      }
      return;
    }

    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.playbackRate.value = playbackRate;

    const gainNode = ctx.createGain();
    gainNode.gain.value = SFX_FILES[name].gain;

    source.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.start();
  }

  playEatYoyu(): void {
    const now = performance.now();
    // Prevent audio stacking when fast-forwarding admin replays at 4x/8x
    if (now - this.lastYoyuPlayedAt < 70) return;
    this.lastYoyuPlayedAt = now;

    this.yoyuPitchToggle = !this.yoyuPitchToggle;
    this.play("eat-yoyu", this.yoyuPitchToggle ? 1.12 : 0.94);
  }

  playEatPanda(combo: number): void {
    const rates = [1.0, 1.14, 1.3, 1.48];
    const idx = Math.max(0, Math.min(combo - 1, rates.length - 1));
    this.play("eat-panda", rates[idx]);
  }
}
