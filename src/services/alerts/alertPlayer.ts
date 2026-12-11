// Sound, vibration and notifications for lightning alerts.
// Browsers only allow sound after the user taps something, so the app asks the
// user to "Turn on alerts" once; that tap unlocks audio for the visit.

export type AlertTone = 'danger' | 'warning' | 'caution' | 'allclear' | 'test';

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioContext) audioContext = new Ctor();
  return audioContext;
}

/** Call from a tap handler so later alert sounds are allowed to play. */
export async function unlockAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') await ctx.resume();
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function isAudioUnlocked(): boolean {
  return audioContext?.state === 'running';
}

const TONE_PATTERNS: Record<AlertTone, Array<{ freq: number; ms: number }>> = {
  danger: [{ freq: 880, ms: 180 }, { freq: 660, ms: 180 }, { freq: 880, ms: 180 }, { freq: 660, ms: 180 }, { freq: 880, ms: 300 }],
  warning: [{ freq: 784, ms: 220 }, { freq: 587, ms: 220 }, { freq: 784, ms: 300 }],
  caution: [{ freq: 660, ms: 250 }, { freq: 660, ms: 250 }],
  allclear: [{ freq: 523, ms: 180 }, { freq: 659, ms: 180 }, { freq: 784, ms: 320 }],
  test: [{ freq: 660, ms: 160 }, { freq: 880, ms: 220 }],
};

export function playTone(tone: AlertTone) {
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;
  let t = ctx.currentTime + 0.02;
  for (const { freq, ms } of TONE_PATTERNS[tone]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = tone === 'danger' ? 'square' : 'sine';
    osc.frequency.value = freq;
    const dur = ms / 1000;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
    t += dur + 0.06;
  }
}

const VIBRATION_PATTERNS: Record<AlertTone, number[]> = {
  danger: [400, 150, 400, 150, 400],
  warning: [300, 150, 300],
  caution: [200],
  allclear: [100, 100, 100],
  test: [150],
};

export function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function vibrate(tone: AlertTone) {
  if (!canVibrate()) return;
  try {
    navigator.vibrate(VIBRATION_PATTERNS[tone]);
  } catch {
    // Some browsers throw when vibration isn't allowed; nothing else to do.
  }
}

export type NotificationSupport = 'granted' | 'denied' | 'default' | 'unsupported' | 'needs-home-screen';

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function notificationSupport(): NotificationSupport {
  if (typeof window === 'undefined') return 'unsupported';
  if (!('Notification' in window)) {
    // iPhone Safari only offers notifications to apps added to the Home Screen.
    return isIos() ? 'needs-home-screen' : 'unsupported';
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationSupport> {
  const current = notificationSupport();
  if (current !== 'default') return current;
  try {
    return await Notification.requestPermission();
  } catch {
    return notificationSupport();
  }
}

export async function showAlertNotification(title: string, body: string, tone: AlertTone) {
  if (notificationSupport() !== 'granted') return;
  const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
    body,
    tag: tone === 'allclear' ? 'strikewise-allclear' : 'strikewise-alert',
    renotify: true,
    icon: '/bolt.svg',
    badge: '/bolt.svg',
    vibrate: VIBRATION_PATTERNS[tone],
    requireInteraction: tone === 'danger',
  };
  try {
    const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (registration) {
      await registration.showNotification(title, options);
      return;
    }
    new Notification(title, options);
  } catch {
    // Android Chrome needs the service worker; without it the notice is skipped.
  }
}
