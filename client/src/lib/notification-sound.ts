/**
 * Web Audio API notification sound synthesizer with self-healing AudioContext unlock/resume.
 * Zero external audio assets required; plays distinct, pleasant alert tones at any volume (0-100).
 */

export type NotificationSoundTone = "chime" | "pop" | "pulse" | "double";

export interface NotificationSoundOption {
  id: NotificationSoundTone;
  label: string;
  shortLabel: string;
  description: string;
}

export const NOTIFICATION_SOUND_OPTIONS: readonly NotificationSoundOption[] = [
  {
    id: "chime",
    label: "Suave / Chime",
    shortLabel: "Chime",
    description: "Acorde leve e harmônico para alertas contínuos do dia a dia.",
  },
  {
    id: "pop",
    label: "Clássico / Pop",
    shortLabel: "Pop",
    description: "Toque curto e nítido no estilo de mensageiro instantâneo.",
  },
  {
    id: "pulse",
    label: "Alerta / Pulse",
    shortLabel: "Pulse",
    description: "Pulso mais perceptível para chamados, fila e mensagens urgentes.",
  },
  {
    id: "double",
    label: "Duplo toque",
    shortLabel: "Duplo",
    description: "Dois bipes rápidos e discretos com boa separação sonora.",
  },
] as const;

export function isNotificationSoundTone(
  value: unknown
): value is NotificationSoundTone {
  return (
    value === "chime" ||
    value === "pop" ||
    value === "pulse" ||
    value === "double"
  );
}

export function clampSoundVolume(volume: unknown, fallback = 70): number {
  const parsed = Number(volume);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(100, Math.round(parsed)));
}

interface ToneNote {
  frequency: number;
  startOffsetSec: number;
  durationSec: number;
  waveform: OscillatorType;
  gainScale?: number;
  endFrequency?: number;
}

const TONE_RECIPES: Record<NotificationSoundTone, readonly ToneNote[]> = {
  chime: [
    { frequency: 880, startOffsetSec: 0, durationSec: 0.22, waveform: "sine", gainScale: 0.9 },
    { frequency: 1108.73, startOffsetSec: 0.085, durationSec: 0.28, waveform: "triangle", gainScale: 0.75 },
    { frequency: 1318.51, startOffsetSec: 0.17, durationSec: 0.34, waveform: "sine", gainScale: 0.65 },
  ],
  pop: [
    {
      frequency: 587.33,
      endFrequency: 987.77,
      startOffsetSec: 0,
      durationSec: 0.095,
      waveform: "sine",
      gainScale: 1,
    },
    {
      frequency: 1174.66,
      startOffsetSec: 0.075,
      durationSec: 0.13,
      waveform: "triangle",
      gainScale: 0.7,
    },
  ],
  pulse: [
    { frequency: 740, startOffsetSec: 0, durationSec: 0.13, waveform: "triangle", gainScale: 0.95 },
    { frequency: 987.77, startOffsetSec: 0.145, durationSec: 0.16, waveform: "triangle", gainScale: 1 },
    { frequency: 740, startOffsetSec: 0.32, durationSec: 0.14, waveform: "sine", gainScale: 0.8 },
  ],
  double: [
    { frequency: 1046.5, startOffsetSec: 0, durationSec: 0.11, waveform: "sine", gainScale: 0.9 },
    { frequency: 1318.51, startOffsetSec: 0.15, durationSec: 0.16, waveform: "sine", gainScale: 0.95 },
  ],
};

export type MinimalAudioContext = {
  currentTime: number;
  state?: string;
  destination: AudioNode;
  resume?: () => Promise<void> | void;
  createOscillator: () => {
    type: OscillatorType;
    frequency: {
      setValueAtTime: (value: number, startTime: number) => void;
      exponentialRampToValueAtTime?: (value: number, endTime: number) => void;
    };
    connect: (node: unknown) => void;
    start: (when?: number) => void;
    stop: (when?: number) => void;
  };
  createGain: () => {
    gain: {
      setValueAtTime: (value: number, startTime: number) => void;
      linearRampToValueAtTime?: (value: number, endTime: number) => void;
      exponentialRampToValueAtTime?: (value: number, endTime: number) => void;
    };
    connect: (node: unknown) => void;
  };
};

let sharedAudioContext: MinimalAudioContext | null = null;
let audioUnlockListenersInstalled = false;

function resolveBrowserAudioContext(): MinimalAudioContext | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: new () => MinimalAudioContext;
    webkitAudioContext?: new () => MinimalAudioContext;
  };
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new Ctor();
  }
  return sharedAudioContext;
}

export function getNotificationAudioStatus(): "running" | "suspended" | "unsupported" {
  if (typeof window === "undefined") return "unsupported";
  const win = window as unknown as {
    AudioContext?: new () => MinimalAudioContext;
    webkitAudioContext?: new () => MinimalAudioContext;
  };
  if (!win.AudioContext && !win.webkitAudioContext) return "unsupported";
  if (!sharedAudioContext) return "suspended";
  return sharedAudioContext.state === "running" ? "running" : "suspended";
}

/**
 * Unlocks/resumes the shared AudioContext on user gesture so incoming background
 * message alerts play reliably without getting silently dropped by browser autoplay policies.
 */
export function unlockNotificationAudio(): boolean {
  const ctx = resolveBrowserAudioContext();
  if (!ctx) return false;
  if (ctx.state === "suspended" && typeof ctx.resume === "function") {
    void Promise.resolve(ctx.resume()).catch(() => undefined);
  }
  return true;
}

export function installNotificationAudioUnlockListeners(): () => void {
  if (typeof window === "undefined" || audioUnlockListenersInstalled) {
    return () => undefined;
  }
  audioUnlockListenersInstalled = true;
  const handleGesture = () => {
    unlockNotificationAudio();
  };
  const events: Array<keyof WindowEventMap> = [
    "pointerdown",
    "keydown",
    "touchstart",
    "click",
  ];
  for (const eventName of events) {
    window.addEventListener(eventName, handleGesture, { passive: true });
  }
  return () => {
    for (const eventName of events) {
      window.removeEventListener(eventName, handleGesture);
    }
    audioUnlockListenersInstalled = false;
  };
}

export function resetSharedNotificationAudioContextForTest(): void {
  sharedAudioContext = null;
  audioUnlockListenersInstalled = false;
}

function scheduleToneNotes(
  ctx: MinimalAudioContext,
  tone: NotificationSoundTone,
  safeVolume: number
): boolean {
  const recipe = TONE_RECIPES[tone] ?? TONE_RECIPES.chime;
  const masterGain = Math.pow(safeVolume / 100, 1.35) * 0.34;
  const baseTime = (Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0) + 0.02;

  for (const note of recipe) {
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    const start = baseTime + note.startOffsetSec;
    const end = start + note.durationSec;
    const peakGain = Math.max(0.001, masterGain * (note.gainScale ?? 1));

    osc.type = note.waveform;
    osc.frequency.setValueAtTime(note.frequency, start);
    if (
      note.endFrequency &&
      typeof osc.frequency.exponentialRampToValueAtTime === "function"
    ) {
      osc.frequency.exponentialRampToValueAtTime(
        note.endFrequency,
        start + note.durationSec * 0.65
      );
    }

    gainNode.gain.setValueAtTime(0.0001, start);
    if (typeof gainNode.gain.linearRampToValueAtTime === "function") {
      gainNode.gain.linearRampToValueAtTime(peakGain, start + 0.018);
    } else {
      gainNode.gain.setValueAtTime(peakGain, start + 0.018);
    }
    if (typeof gainNode.gain.exponentialRampToValueAtTime === "function") {
      gainNode.gain.exponentialRampToValueAtTime(0.0001, end);
    }

    osc.connect(gainNode);
    gainNode.connect(ctx.destination);
    osc.start(start);
    osc.stop(end + 0.02);
  }
  return true;
}

export async function playNotificationSoundAsync(
  tone: NotificationSoundTone,
  volumePercent: number,
  options?: { audioContext?: MinimalAudioContext | null }
): Promise<boolean> {
  const safeVolume = clampSoundVolume(volumePercent, 70);
  if (safeVolume <= 0) return false;

  const ctx =
    options?.audioContext !== undefined
      ? options.audioContext
      : resolveBrowserAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      await Promise.resolve(ctx.resume());
    }
    return scheduleToneNotes(ctx, tone, safeVolume);
  } catch {
    return false;
  }
}

export function playNotificationSound(
  tone: NotificationSoundTone,
  volumePercent: number,
  options?: { audioContext?: MinimalAudioContext | null }
): boolean {
  const safeVolume = clampSoundVolume(volumePercent, 70);
  if (safeVolume <= 0) return false;

  const ctx =
    options?.audioContext !== undefined
      ? options.audioContext
      : resolveBrowserAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      const maybePromise = ctx.resume();
      if (maybePromise && typeof (maybePromise as Promise<void>).then === "function") {
        void (maybePromise as Promise<void>)
          .then(() => {
            try {
              scheduleToneNotes(ctx, tone, safeVolume);
            } catch {
              // ignore scheduling failure after resume
            }
          })
          .catch(() => undefined);
        return true;
      }
    }
    return scheduleToneNotes(ctx, tone, safeVolume);
  } catch {
    return false;
  }
}
