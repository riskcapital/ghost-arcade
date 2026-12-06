/**
 * Hardware & Sensors dock: one line of live status per device family, read
 * from the stores the Settings panels already keep. Setup (addresses,
 * fixtures, zones, bindings) stays in Settings; the dock shows what is
 * running and offers the few switches a show needs.
 *
 * Pure functions, so the status words are tested without the devices.
 */

export type ChipState = 'off' | 'idle' | 'live' | 'warn' | 'error';

export type ChipId = 'wled' | 'pixelmap' | 'dmx' | 'kinect' | 'camera' | 'lidar';

export interface ChipStatus {
  id: ChipId;
  label: string;
  state: ChipState;
  /** One line under or beside the name. */
  meta: string;
  /** Where its setup lives: a Settings section id and tab. */
  settings: { section: string; tab?: string };
}

/** A sender that has not sent for this long is "stalled". */
export const STALE_MS = 2000;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function wledStatus(
  controllers: ReadonlyArray<{ enabled: boolean; ledCount: number }>,
  telemetry: Record<string, { updatedAt: number }>,
  ids: readonly string[],
  now: number,
): ChipStatus {
  const base = { id: 'wled' as const, label: 'WLED', settings: { section: 'lighting:leds', tab: 'wled' } };
  if (!controllers.length) return { ...base, state: 'off', meta: 'Not set up' };
  const on = controllers.filter((c) => c.enabled);
  if (!on.length) return { ...base, state: 'idle', meta: `${plural(controllers.length, 'controller')} · off` };
  const leds = on.reduce((n, c) => n + (c.ledCount || 0), 0);
  const sending = ids.filter((id, i) => controllers[i]?.enabled && now - (telemetry[id]?.updatedAt ?? 0) < STALE_MS).length;
  const meta = `${plural(on.length, 'controller')} · ${leds} LEDs`;
  return { ...base, state: sending === on.length ? 'live' : 'warn', meta: sending ? meta : `${meta} · not sending` };
}

export function pixelMapStatus(
  config: { enabled: boolean; fixtures: readonly unknown[] } | null | undefined,
  stats: { sending: boolean; fps: number; universes: number; sendErrors: number; lastError: string | null } | null,
  blackout: boolean,
): ChipStatus {
  const base = { id: 'pixelmap' as const, label: 'Pixel map', settings: { section: 'lighting:leds', tab: 'pixelmap' } };
  if (!config || !config.fixtures.length) return { ...base, state: 'off', meta: 'Not set up' };
  if (!config.enabled) return { ...base, state: 'idle', meta: `${plural(config.fixtures.length, 'fixture')} · off` };
  if (stats?.lastError && stats.sendErrors) return { ...base, state: 'error', meta: stats.lastError };
  if (blackout) return { ...base, state: 'warn', meta: 'Blackout' };
  if (!stats?.sending) return { ...base, state: 'warn', meta: `${plural(config.fixtures.length, 'fixture')} · not sending` };
  return { ...base, state: 'live', meta: `${plural(stats.universes, 'universe')} · ${Math.round(stats.fps)} fps` };
}

export function dmxInStatus(
  dmx: { enabled: boolean; listening: boolean; lastError: string | null; artnet: boolean; sacn: boolean; universes: readonly number[] },
  lastPacketAt: number,
  now: number,
): ChipStatus {
  const base = { id: 'dmx' as const, label: 'DMX in', settings: { section: 'lighting:dmx' } };
  if (!dmx.enabled) return { ...base, state: 'off', meta: 'Off' };
  if (dmx.lastError) return { ...base, state: 'error', meta: dmx.lastError };
  const proto = [dmx.artnet && 'Art-Net', dmx.sacn && 'sACN'].filter(Boolean).join(' + ') || 'No protocol';
  const where = dmx.universes.length ? `universe ${dmx.universes.join(', ')}` : 'any universe';
  if (!dmx.listening) return { ...base, state: 'warn', meta: `${proto} · starting` };
  const fresh = now - lastPacketAt < STALE_MS;
  return { ...base, state: fresh ? 'live' : 'idle', meta: `${proto} · ${where}${fresh ? '' : ' · no data'}` };
}

export function kinectStatus(live: { polling: boolean; reading: { present: boolean } | null; error: string | null }): ChipStatus {
  const base = { id: 'kinect' as const, label: 'Kinect', settings: { section: 'controls:kinect' } };
  if (live.error) return { ...base, state: 'error', meta: live.error };
  if (!live.polling) return { ...base, state: 'off', meta: 'Not connected' };
  if (!live.reading) return { ...base, state: 'warn', meta: 'Waiting for the sensor' };
  return { ...base, state: 'live', meta: live.reading.present ? 'Tracking a person' : 'Nobody in view' };
}

export function cameraStatus(mp: { running: boolean; starting: boolean; error: string | null; frame?: { hands?: unknown; handCount?: number } }): ChipStatus {
  const base = { id: 'camera' as const, label: 'Camera & body', settings: { section: 'controls:mediapipe' } };
  if (mp.error) return { ...base, state: 'error', meta: mp.error };
  if (mp.starting) return { ...base, state: 'warn', meta: 'Starting the camera' };
  if (!mp.running) return { ...base, state: 'off', meta: 'Off' };
  return { ...base, state: 'live', meta: 'Hands · face · body' };
}

export function lidarStatus(phoneConnected: boolean, vision: { status: string; label: string; error: string }): ChipStatus {
  const base = { id: 'lidar' as const, label: 'Phone LiDAR', settings: { section: 'output:display' } };
  if (vision.status === 'failed') return { ...base, state: 'error', meta: vision.error || 'The phone stream failed' };
  if (vision.status === 'live') return { ...base, state: 'live', meta: vision.label || 'Streaming' };
  if (vision.status === 'connecting') return { ...base, state: 'warn', meta: 'Connecting' };
  return { ...base, state: phoneConnected ? 'idle' : 'off', meta: phoneConnected ? 'Phone linked' : 'No phone' };
}

/** The outputs readout at the dock's right end. */
export function outputsReadout(pill: { kind: 'idle'; count: number } | { kind: 'live'; count: number; fps: number | null } | { kind: 'missing'; missing: number }): { state: ChipState; text: string } {
  if (pill.kind === 'live') return { state: 'live', text: `${plural(pill.count, 'screen')} live${pill.fps ? ` · ${Math.round(pill.fps)} fps` : ''}` };
  if (pill.kind === 'missing') return { state: 'warn', text: `${plural(pill.missing, 'display')} missing` };
  return { state: 'off', text: 'Outputs closed' };
}
