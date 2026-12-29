const STORAGE_KEY = 'monopoly_sound_muted';

type Listener = (muted: boolean) => void;

const listeners = new Set<Listener>();
let audioCtx: AudioContext | null = null;

const readStoredMuted = (): boolean => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
};

let mutedState = readStoredMuted();

export const isSoundMuted = (): boolean => mutedState;

export const setSoundMuted = (muted: boolean): void => {
  mutedState = muted;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  for (const listener of listeners) {
    listener(mutedState);
  }
};

export const toggleSoundMuted = (): void => {
  setSoundMuted(!mutedState);
};

export const subscribeSoundMuted = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getAudioContext = (): AudioContext | null => {
  if (mutedState || typeof window === 'undefined') return null;
  try {
    if (!audioCtx) {
      const Ctor = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => undefined);
    }
    return audioCtx;
  } catch {
    return null;
  }
};

const playTone = (
  ctx: AudioContext,
  options: {
    freq: number;
    endFreq?: number;
    type?: OscillatorType;
    startOffset?: number;
    duration: number;
    volume?: number;
  },
): void => {
  const {
    freq,
    endFreq,
    type = 'sine',
    startOffset = 0,
    duration,
    volume = 0.08,
  } = options;
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (typeof endFreq === 'number') {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.015, duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.01);
};

const safePlay = (fn: (ctx: AudioContext) => void): void => {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    fn(ctx);
  } catch {
    // Never disrupt UI when Web Audio is unavailable or blocked.
  }
};

export const playDiceRoll = (): void => safePlay((ctx) => {
  const offsets = [0, 0.045, 0.095, 0.15];
  offsets.forEach((offset, idx) => {
    const duration = 0.04;
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 600 + idx * 140;
    filter.Q.value = 2.0;

    const gain = ctx.createGain();
    const now = ctx.currentTime + offset;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start(now);
    source.stop(now + duration + 0.01);
  });
});

export const playBuy = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 523.25, type: 'triangle', startOffset: 0, duration: 0.12, volume: 0.09 });
  playTone(ctx, { freq: 659.25, type: 'triangle', startOffset: 0.075, duration: 0.18, volume: 0.09 });
});

export const playRent = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 784, type: 'sine', startOffset: 0, duration: 0.09, volume: 0.065 });
  playTone(ctx, { freq: 587.33, type: 'sine', startOffset: 0.07, duration: 0.14, volume: 0.065 });
});

export const playJail = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 240, endFreq: 110, type: 'sawtooth', startOffset: 0, duration: 0.24, volume: 0.05 });
  playTone(ctx, { freq: 165, endFreq: 95, type: 'triangle', startOffset: 0.06, duration: 0.24, volume: 0.06 });
});

export const playTradeRequest = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 698.46, type: 'sine', startOffset: 0, duration: 0.13, volume: 0.07 });
  playTone(ctx, { freq: 880, type: 'sine', startOffset: 0.09, duration: 0.2, volume: 0.065 });
});

export const playRareTrait = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 587.33, type: 'triangle', startOffset: 0, duration: 0.1, volume: 0.075 });
  playTone(ctx, { freq: 880, type: 'triangle', startOffset: 0.07, duration: 0.11, volume: 0.075 });
  playTone(ctx, { freq: 1174.66, type: 'sine', startOffset: 0.14, duration: 0.18, volume: 0.07 });
});

export const playGlobalEvent = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 196, endFreq: 185, type: 'triangle', startOffset: 0, duration: 0.32, volume: 0.08 });
  playTone(ctx, { freq: 293.66, type: 'sine', startOffset: 0.04, duration: 0.28, volume: 0.065 });
  playTone(ctx, { freq: 392, type: 'sine', startOffset: 0.08, duration: 0.26, volume: 0.05 });
});

export const playWarning = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 440, type: 'triangle', startOffset: 0, duration: 0.11, volume: 0.065 });
  playTone(ctx, { freq: 440, type: 'triangle', startOffset: 0.13, duration: 0.11, volume: 0.065 });
});

export const playTimerTick = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 920, type: 'square', startOffset: 0, duration: 0.04, volume: 0.025 });
});

export const playWin = (): void => safePlay((ctx) => {
  playTone(ctx, { freq: 523.25, type: 'triangle', startOffset: 0, duration: 0.11, volume: 0.085 });
  playTone(ctx, { freq: 659.25, type: 'triangle', startOffset: 0.09, duration: 0.11, volume: 0.085 });
  playTone(ctx, { freq: 783.99, type: 'triangle', startOffset: 0.18, duration: 0.12, volume: 0.085 });
  playTone(ctx, { freq: 1046.5, type: 'triangle', startOffset: 0.27, duration: 0.3, volume: 0.09 });
});
