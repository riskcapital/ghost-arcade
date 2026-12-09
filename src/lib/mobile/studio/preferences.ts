// Choices that belong to this device, not to a set: haptics, how pads launch, and which one-time
// hints have already been shown. Kept apart from sets so opening or importing a set never
// changes how the app feels in the hand.
import { haptic, type HapticType } from './nativeShare';
import { STORAGE_KEY } from './model';

export const PREFERENCES_KEY = 'ga-mobile-studio-preferences-v1';

export type StudioPreferences = {
  /** Taps from the Taptic Engine on launch, stop, blackout and tab changes. */
  haptics: boolean;
  /** Launch a pad the moment the finger lands instead of when it lifts. */
  launchOnTouchDown: boolean;
  /** The first-run coach strip was finished or dismissed. It never comes back. */
  coachDone: boolean;
  /** Sets that were already offered the one-time repair, fixed or not. */
  repairOffered: string[];
  /** The coach a first run of app 1.2 or later gets: projector and mapping first, then the deck. */
  coachTrack?: 'mapping';
  /** Where that coach got to, so it picks up there next launch. */
  coachAt?: number;
  /** Ghost Arcade Pro: keep the app in one orientation (absent: turns every way). */
  orientationLock?: 'landscape' | 'portrait';
  /** Ghost Arcade Pro: how large the interface is drawn (absent: 1). */
  interfaceScale?: number;
  /** Ghost Arcade Pro: the status bar (clock, battery) hidden. */
  statusBarHidden?: boolean;
  /** Ghost Arcade Pro: the guided tour was taken or skipped, so the welcome card is not offered again. */
  proTourDone?: boolean;
};

/** Interface sizes Settings offers (Ghost Arcade Pro). */
export const INTERFACE_SCALES = [0.85, 1, 1.15, 1.3] as const;

export const defaultPreferences = (): StudioPreferences => ({ haptics: true, launchOnTouchDown: false, coachDone: false, repairOffered: [] });

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const store = (): Store | undefined => (globalThis as { localStorage?: Store }).localStorage;

export function normalizePreferences(raw: unknown): StudioPreferences {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StudioPreferences>;
  const base = defaultPreferences();
  return {
    haptics: typeof r.haptics === 'boolean' ? r.haptics : base.haptics,
    launchOnTouchDown: typeof r.launchOnTouchDown === 'boolean' ? r.launchOnTouchDown : base.launchOnTouchDown,
    coachDone: r.coachDone === true,
    repairOffered: Array.isArray(r.repairOffered) ? [...new Set(r.repairOffered.filter((id): id is string => typeof id === 'string'))].slice(-200) : [],
    ...(r.coachTrack === 'mapping' ? { coachTrack: 'mapping' as const } : {}),
    ...(r.coachTrack === 'mapping' && Number.isInteger(r.coachAt) && r.coachAt! > 0 && r.coachAt! < 10 ? { coachAt: r.coachAt } : {}),
    ...(r.orientationLock === 'landscape' || r.orientationLock === 'portrait' ? { orientationLock: r.orientationLock } : {}),
    ...((INTERFACE_SCALES as readonly number[]).includes(r.interfaceScale as number) && r.interfaceScale !== 1 ? { interfaceScale: r.interfaceScale } : {}),
    ...(r.statusBarHidden === true ? { statusBarHidden: true } : {}),
    ...(r.proTourDone === true ? { proTourDone: true } : {}),
  };
}

/**
 * Reads this device's preferences. On the very first read, a device that already holds a set is
 * an existing install: its owner knows the app, so the coach strip is marked as done for them.
 */
export function loadPreferences(storage: Store | undefined = store()): StudioPreferences {
  try {
    const saved = storage?.getItem(PREFERENCES_KEY);
    if (saved) return normalizePreferences(JSON.parse(saved));
    return { ...defaultPreferences(), coachDone: !!storage?.getItem(STORAGE_KEY) };
  } catch {
    return defaultPreferences();
  }
}

/**
 * True on the very first launch on this device: no preferences and no set saved yet. Read before
 * `loadPreferences` result is saved, because saving it is what ends the first run.
 */
export function isFirstRun(storage: Store | undefined = store()): boolean {
  try {
    return !!storage && !storage.getItem(PREFERENCES_KEY) && !storage.getItem(STORAGE_KEY);
  } catch {
    return false;
  }
}

export function savePreferences(preferences: StudioPreferences, storage: Store | undefined = store()): void {
  try {
    storage?.setItem(PREFERENCES_KEY, JSON.stringify(normalizePreferences(preferences)));
  } catch {
    /* A full or private store only costs the preference, never the set. */
  }
}

/** Where each haptic is used, so the feel stays the same across the app. */
export const FEEL = { launch: 'light', stop: 'medium', blackout: 'medium', switch: 'selection' } as const satisfies Record<string, HapticType>;

/** A haptic tap, unless the performer switched haptics off. Silent where the device has none. */
export function feel(preferences: Pick<StudioPreferences, 'haptics'>, kind: keyof typeof FEEL): void {
  if (preferences.haptics) haptic(FEEL[kind]);
}
