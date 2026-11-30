/**
 * The quiet indicators beside each Settings sidebar item: a dot for what is
 * running, a count where a number says more, amber or red when something
 * wants a look. Derived from the stores the sections themselves read, so the
 * sidebar shows the same state as the page behind it.
 */
import { derived, type Readable } from 'svelte/store';
import type { SectionId } from './sections';
import { settings } from '../../stores/settings';
import { project } from '../../stores/layers';
import { liveOutput } from '../../stores/liveOutput';
import { outputsPillState } from '../../outputs/outputsLive';
import { videoDecodeHealth, decodeBadge } from '../../video/videoDecodeHealth';
import { abletonLink } from '../../sync/abletonLink';
import { midiStore } from '../../midi/midiStore';
import { oscStore } from '../../osc/oscStore';
import { keyboardStore } from '../../keyboard/keyboardStore';
import { mediaPipeStore } from '../../stores/mediaPipe';
import { kinectLive } from '../../kinect/kinectBus';
import { dmxStore } from '../../dmx/dmxStore';
import { projectors } from '../../show/projectors';
import { showSchedule } from '../../show/scheduler';
import { showStartupInfo } from '../../show/showStartup';
import { mcpStore } from '../../mcp/mcpStore';
import { updateInfo } from '../../stores/updateChecker';
import { addonsStatus } from '../../addons/addonAccess';

export type StatusTone = 'ok' | 'warn' | 'error' | 'info';

export interface SectionStatus {
  /** A dot in this colour. */
  tone?: StatusTone;
  /** A short count instead of (or beside) the dot. */
  count?: string;
  /** What the indicator means, for the tooltip and screen readers. */
  title: string;
}

export type SectionStatusMap = Partial<Record<SectionId, SectionStatus>>;

/** Inputs, already read from their stores. Kept plain so it can be tested. */
export interface StatusInputs {
  outputs: { kind: 'idle' | 'live' | 'missing'; count?: number; missing?: number };
  liveOutputMode: string;
  textureShareOn: boolean;
  laggingClips: number;
  link: { enabled: boolean; peers: number };
  midi: { inputs: number; clockIn: boolean; clockInRunning: boolean; clockOut: boolean };
  osc: { enabled: boolean; listening: boolean; error: boolean };
  keyboardOn: boolean;
  cameraRunning: boolean;
  kinectPolling: boolean;
  leds: { wledOn: number; pixelMapOn: boolean };
  dmx: { enabled: boolean; listening: boolean; error: boolean };
  projectors: { total: number; online: number };
  automation: { scheduleOn: boolean; installOn: boolean };
  mcp: { enabled: boolean; running: boolean; error: boolean };
  updateAvailable: boolean;
  addonsAttention: boolean;
}

export function computeSectionStatus(i: StatusInputs): SectionStatusMap {
  const out: SectionStatusMap = {};

  if (i.outputs.kind === 'missing') {
    out['output:display'] = { tone: 'warn', title: 'An output is waiting for its display' };
  } else if (i.outputs.kind === 'live' || i.liveOutputMode !== 'embedded') {
    out['output:display'] = { tone: 'ok', title: 'Output is live' };
  }

  if (i.textureShareOn) out['output:sharing'] = { tone: 'ok', title: 'Sharing the output' };

  if (i.laggingClips > 0) {
    out['output:performance'] = { tone: 'warn', count: String(i.laggingClips), title: 'Clips in this project that may lag' };
  }

  const syncing = (i.link.enabled && i.link.peers > 0) || (i.midi.clockIn && i.midi.clockInRunning) || i.midi.clockOut;
  if (syncing) out['controls:sync'] = { tone: 'ok', title: 'Syncing tempo' };
  else if (i.link.enabled || i.midi.clockIn) out['controls:sync'] = { tone: 'info', title: 'Waiting for a tempo source' };

  if (i.midi.inputs > 0) out['controls:midi'] = { count: String(i.midi.inputs), title: 'MIDI inputs connected' };

  if (i.osc.enabled && i.osc.error) out['controls:osc'] = { tone: 'error', title: 'OSC could not start' };
  else if (i.osc.listening) out['controls:osc'] = { tone: 'ok', title: 'Listening for OSC' };

  if (i.keyboardOn) out['controls:keyboard'] = { tone: 'ok', title: 'Keyboard control is on' };
  if (i.cameraRunning) out['controls:mediapipe'] = { tone: 'ok', title: 'Camera tracking is running' };
  if (i.kinectPolling) out['controls:kinect'] = { tone: 'ok', title: 'Kinect is running' };

  if (i.leds.wledOn > 0 || i.leds.pixelMapOn) out['lighting:leds'] = { tone: 'ok', title: 'Sending to LEDs' };

  if (i.dmx.enabled && i.dmx.error) out['lighting:dmx'] = { tone: 'error', title: 'DMX input could not start' };
  else if (i.dmx.listening) out['lighting:dmx'] = { tone: 'ok', title: 'Listening for DMX' };

  if (i.projectors.total > 0) {
    out['lighting:projectors'] = {
      count: `${i.projectors.online}/${i.projectors.total}`,
      tone: i.projectors.online < i.projectors.total ? 'warn' : undefined,
      title: 'Projectors online',
    };
  }

  if (i.automation.scheduleOn || i.automation.installOn) {
    out['automation:schedule'] = { tone: 'ok', title: i.automation.installOn ? 'Installation mode is on' : 'The show schedule is on' };
  }

  if (i.mcp.enabled && i.mcp.error) out['automation:ai'] = { tone: 'error', title: 'AI control could not start' };
  else if (i.mcp.running) out['automation:ai'] = { tone: 'ok', title: 'AI control is on' };

  if (i.addonsAttention) out['system:addons'] = { tone: 'warn', title: 'Add-ons need a check-in' };
  if (i.updateAvailable) out['system:diagnostics'] = { tone: 'info', title: 'An update is available' };

  return out;
}

const groupA = derived(
  [outputsPillState, liveOutput, settings, videoDecodeHealth, abletonLink, midiStore, oscStore],
  ([$pill, $live, $settings, $health, $link, $midi, $osc]) => ({
    outputs: $pill as StatusInputs['outputs'],
    liveOutputMode: $live.mode,
    textureShareOn: !!$settings.output.spoutEnabled,
    laggingClips: Object.values($health).filter((h) => !!decodeBadge(h)).length,
    link: { enabled: !!$link.enabled, peers: $link.peers ?? 0 },
    midi: {
      inputs: $midi.available ? $midi.devices.filter((d: { state?: string }) => d.state === 'connected').length : 0,
      clockIn: !!$midi.clockInEnabled,
      clockInRunning: !!$midi.clockInRunning,
      clockOut: !!$midi.clockOutEnabled,
    },
    osc: { enabled: !!$osc.enabled, listening: !!$osc.listening, error: !!$osc.lastError },
  }),
);

const groupB = derived(
  [keyboardStore, mediaPipeStore, kinectLive, project, dmxStore, projectors, showSchedule, showStartupInfo, mcpStore],
  ([$kb, $mp, $kinect, $project, $dmx, $pj, $schedule, $startup, $mcp]) => ({
    keyboardOn: !!$kb.enabled,
    cameraRunning: !!$mp.running,
    kinectPolling: !!$kinect.polling,
    leds: {
      wledOn: ($project.wledControllers ?? []).filter((c) => c.enabled).length,
      pixelMapOn: !!$project.pixelMap?.enabled,
    },
    dmx: { enabled: !!$dmx.enabled, listening: !!$dmx.listening, error: !!$dmx.lastError },
    projectors: {
      total: $pj.projectors.length,
      online: $pj.projectors.filter((p) => $pj.status[p.id]?.online).length,
    },
    automation: { scheduleOn: !!$schedule.enabled, installOn: !!$startup?.config.showMode },
    mcp: { enabled: !!$mcp.enabled, running: !!$mcp.running, error: !!$mcp.lastError },
  }),
);

export const sectionStatus: Readable<SectionStatusMap> = derived(
  [groupA, groupB, updateInfo, addonsStatus],
  ([$a, $b, $update, $addons]) => computeSectionStatus({
    ...$a,
    ...$b,
    updateAvailable: !!$update.available,
    addonsAttention: $addons.offlineDaysLeft !== null || $addons.problem !== null,
  }),
);
