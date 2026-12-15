import { get } from 'svelte/store';
import { addonUsable } from '../addons/addonAccess';
import { DUB_DIVISIONS, DUB_ECHOES, DUB_SOURCES, type DubShot } from '../music/dubShots';
import { snapToScale } from '../music/studioSets';
import { runAsAutomation } from '../stores/historyHooks';
import type { McpToolResult } from './mcpTools';

/**
 * play_audio_lab: agents play Audio Lab. They design their own dub shots,
 * throw a recording (their spoken lines) into a dub echo and play notes.
 * Nothing the operator saved changes: agents have their own echo slots, and
 * notes are let go on a timer, so an agent that stops leaves nothing droning.
 * Audio Lab has to be unlocked, as for a person.
 */

export const AGENT_SLOTS = 8;
const MAX_NOTE_SECONDS = 12;
const MAX_FEEDBACK = 0.9;
const MAX_LEVEL = 0.8;

/** What agents may play, and the notes pitch 0..1 covers. */
export const AGENT_INSTRUMENTS = {
  dubbass: [24, 48], siren: [60, 84], synth: [36, 72], keys: [48, 84], drone: [36, 60], bowls: [48, 72],
} as const;
type AgentInstrument = keyof typeof AGENT_INSTRUMENTS;

const unit = (v: unknown, d: number, max = 1) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : d);
const ok = (data: unknown): McpToolResult => ({ text: JSON.stringify(data, null, 1) });
const fail = (text: string): McpToolResult => ({ text, isError: true });

/** An agent's dub shot from what it asked for, or why not. */
export function agentShot(raw: Record<string, unknown>, needsSound = true): DubShot | string {
  const source = DUB_SOURCES.find((s) => s.id === raw.sound);
  if (needsSound && !source) return `dub.sound is one of: ${DUB_SOURCES.map((s) => s.id).join(', ')}`;
  if (raw.echo !== undefined && !DUB_ECHOES.some((e) => e.id === raw.echo)) return `dub.echo is one of: ${DUB_ECHOES.map((e) => e.id).join(', ')}`;
  if (raw.every !== undefined && !DUB_DIVISIONS.some((d) => d.id === raw.every)) return `dub.every is one of: ${DUB_DIVISIONS.map((d) => d.id).join(', ')}`;
  return {
    name: source?.id ?? '', source: source?.id ?? 'static', hold: false,
    echo: (raw.echo ?? 'tape') as DubShot['echo'],
    division: (raw.every ?? '1/4.') as DubShot['division'],
    pitch: typeof raw.pitch === 'number' && Number.isFinite(raw.pitch) ? Math.max(-24, Math.min(24, Math.round(raw.pitch))) : 0,
    feedback: unit(raw.feedback, 0.6, MAX_FEEDBACK),
    tone: unit(raw.tone, 0.35),
    mix: unit(raw.mix, 0.65),
    level: unit(raw.level, 0.7, MAX_LEVEL),
    fade: unit(raw.fade, 0.6),
  };
}

/** A recording may only come from a program on this machine. */
export function loopbackUrl(raw: unknown): string | null {
  return typeof raw === 'string' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[^\s]*$/i.test(raw) ? raw : null;
}

const held = new Map<string, ReturnType<typeof setTimeout>>();

export async function playAudioLab(input: Record<string, unknown>): Promise<McpToolResult> {
  if (!addonUsable('addon.audio-lab')) return fail('Audio Lab is locked on this computer (Settings → Add-ons).');
  const runtime = await import('../music/musicRuntime');
  const { musicStudio } = await import('../music/musicStudioStore');
  const slot = Math.max(0, Math.min(AGENT_SLOTS - 1, Math.round(Number(input.slot) || 0)));

  if (input.stop === true) {
    for (const [key, timer] of held) {
      clearTimeout(timer);
      const [instrument, note] = key.split(':');
      runtime.releaseNote(instrument as AgentInstrument, Number(note), 'sequencer');
    }
    held.clear();
    runtime.studioAudio().silenceAgentShots();
    return ok({ stopped: true });
  }

  const wantsDub = !!input.dub && typeof input.dub === 'object';
  const wantsNote = !!input.note && typeof input.note === 'object';
  if (!wantsDub && !wantsNote && input.voiceUrl === undefined) {
    return ok({
      sounds: DUB_SOURCES.map((s) => s.id), echoes: DUB_ECHOES.map((e) => e.id), every: DUB_DIVISIONS.map((d) => d.id),
      instruments: Object.keys(AGENT_INSTRUMENTS), slots: AGENT_SLOTS,
    });
  }
  const report: Record<string, unknown> = { slot };

  if (wantsDub || input.voiceUrl !== undefined) {
    const raw = (wantsDub ? input.dub : {}) as Record<string, unknown>;
    const shot = agentShot(raw, input.voiceUrl === undefined);
    if (typeof shot === 'string') return fail(shot);
    let sample: { buffer: AudioBuffer; from?: number; seconds?: number } | undefined;
    if (input.voiceUrl !== undefined) {
      const url = loopbackUrl(input.voiceUrl);
      if (!url) return fail('voiceUrl must be an http:// address on this machine.');
      try {
        const res = await fetch(url);
        if (!res.ok) return fail(`Could not load the recording (${res.status}).`);
        const buffer = await runtime.studioAudio().decode(await res.arrayBuffer());
        // The end of a line is what a dub echo repeats best.
        const seconds = Math.max(0.2, Math.min(12, Number(raw.seconds) || buffer.duration));
        sample = { buffer, seconds, from: Math.max(0, buffer.duration - seconds) };
      } catch {
        return fail('Could not load the recording.');
      }
    }
    runAsAutomation(() => runtime.playAgentShot(slot, shot, unit(input.velocity, 0.8), sample));
    report.dub = { ...shot, ...(sample ? { source: 'voice' } : {}) };
  }

  if (wantsNote) {
    const n = input.note as Record<string, unknown>;
    const range = AGENT_INSTRUMENTS[n.instrument as AgentInstrument];
    if (!range) return fail(`note.instrument is one of: ${Object.keys(AGENT_INSTRUMENTS).join(', ')}`);
    const instrument = n.instrument as AgentInstrument;
    const note = snapToScale(Math.round(range[0] + unit(n.pitch, 0.4) * (range[1] - range[0])), get(musicStudio).key);
    const seconds = Math.max(0.1, Math.min(MAX_NOTE_SECONDS, Number(n.seconds) || 2));
    const key = `${instrument}:${note}`;
    const before = held.get(key);
    if (before) clearTimeout(before);
    else runAsAutomation(() => runtime.playNote(instrument, note, unit(input.velocity, 0.7), 'sequencer'));
    held.set(key, setTimeout(() => { held.delete(key); runtime.releaseNote(instrument, note, 'sequencer'); }, seconds * 1000));
    report.note = { instrument, note, seconds };
  }
  return ok(report);
}
