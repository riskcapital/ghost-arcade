/**
 * The studio's sound: Web Audio instruments played by note events.
 *
 * Runs on the app's shared AudioContext, so it plays to the output device
 * chosen in VJ mode and starts with the first gesture like the rest of the
 * audio. Every sound is synthesised (no samples to load or ship), and events
 * are played at their own clock time, so the sequencer and replay schedule
 * ahead with sample accuracy while live input plays at once.
 *
 * While audio analysis is running on a microphone or system input, the
 * studio's mix is also fed into the analyser, so the existing audio-reactive
 * shaders move with the music as well as the note-reactive ones.
 */

import { MasterSafety } from './masterSafety';
import { audioAnalyzer } from '../audio/analyzer';
import { DRUM_VOICES, INSTRUMENTS, type DrumVoice, type InstrumentId, type NoteEvent } from './noteEvents';
import type { KeysPatch, SynthPatch } from './instruments';
import { FxRack } from './fxRack';
import { MacroFxChain, type MacroFxSlot } from './macroFxAudio';
import type { MacroFxInstance } from './macroFx';
import { DubBass, Siren, fireShot } from './dubSounds';
import { AnalogSynth, type AnalogDest, type AnalogSource } from './analogSynth';
import { ScanSynth } from './scanSynth';
import { defaultParams, type StudioSet } from './studioSets';
import { EQ_BANDS, EQ_BAND_IDS, INPUT_CHANNELS, channelAudible, isInputChannel, meterLevel, stripFor, type ChannelId, type EqBand, type InputChannelId, type LiveInputSettings, type MixerState } from './mixer';
import { DUCKED_INSTRUMENTS, Ducker } from './ducking';
import { padPatchById, soundById } from './sounds/library';
import type { PadVoice, SoundContext, SoundHandle } from './sounds/kit';
import { DEFAULT_DRONE_PATCH, DEFAULT_FX_PADS, defaultBandFx, type BandFxSettings } from './soundSlots';
import { BandFx } from './bandFx';
import { ToneHost } from './tone/toneHost';
import { DubShotBank, type DubSample } from './dubShotAudio';
import { BuildFx, type BuildPlanAudio } from './buildFx';
import { RETURN_IDS, SendReturns, type ReturnId } from './sendReturns';

const MAX_FADER_GAIN = Math.pow(10, 10 / 20);
import { DUB_SHOT_NOTE, type DubShot } from './dubShots';
import { toneById } from './tone/tones';
import type { DrumKit, DrumSound, DrumTweak } from './tone/toneTypes';
import { kitById, kitWithLive, type KitLiveSettings } from './tone/kits';

interface SubtractivePatch {
  osc1: OscillatorType;
  osc2: OscillatorType;
  detune: number;
  osc2Level: number;
  cutoff: number;
  envAmount: number;
  q: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  level: number;
}

const SUBTRACTIVE: Record<SynthPatch, SubtractivePatch> = {
  pad: { osc1: 'sawtooth', osc2: 'sawtooth', detune: 9, osc2Level: 0.8, cutoff: 900, envAmount: 1400, q: 1, attack: 0.35, decay: 1.2, sustain: 0.75, release: 1.6, level: 0.32 },
  pluck: { osc1: 'sawtooth', osc2: 'square', detune: 4, osc2Level: 0.35, cutoff: 500, envAmount: 4200, q: 4, attack: 0.003, decay: 0.28, sustain: 0.0, release: 0.25, level: 0.42 },
  bass: { osc1: 'sawtooth', osc2: 'square', detune: -1200, osc2Level: 0.6, cutoff: 260, envAmount: 900, q: 6, attack: 0.004, decay: 0.3, sustain: 0.55, release: 0.12, level: 0.5 },
  lead: { osc1: 'square', osc2: 'sawtooth', detune: 6, osc2Level: 0.7, cutoff: 1500, envAmount: 2600, q: 3, attack: 0.01, decay: 0.25, sustain: 0.7, release: 0.22, level: 0.3 },
};

const MAX_VOICES_PER_INSTRUMENT = 24;

/** Changing sets lets the old set's echo and reverb tails ring out over this long. */
const SET_CHANGE_FADE_SECONDS = 4;
/** Kill: how fast everything goes, and how long the mix stays down before it comes back. */
const KILL_FADE_SECONDS = 0.03;
const KILL_HOLD_SECONDS = 0.6;

interface MelodicVoice {
  key: string;
  startedAt: number;
  release: (time: number) => void;
  /** Stop at once (voice stealing). */
  kill: (time: number) => void;
}

/** One mixer channel: its bus feeds the EQ, pan and mute/solo gate, and a meter reads after the gate. */
interface Strip {
  input: GainNode;
  trim: GainNode;
  lowCut: BiquadFilterNode;
  eq: Record<EqBand, BiquadFilterNode>;
  pan: StereoPannerNode;
  gate: GainNode;
  meter: AnalyserNode;
  /** Sends to the shared returns, after the fader and pan. */
  sends: Record<ReturnId, GainNode> | null;
  /** Where the strip's main output goes now (master or the FX rack). Only this
   * link is re-made on re-routing: sends and stem taps also hang off the gate. */
  dest?: AudioNode;
}

const MIXER_RAMP_SECONDS = 0.015;

function midiToHz(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

/** Loudness from velocity: a gentle curve so soft playing stays audible. */
function velocityGain(velocity: number): number {
  return Math.pow(Math.max(0, Math.min(1, velocity)), 1.4) * 0.9 + 0.1 * (velocity > 0 ? 1 : 0);
}

export class MusicAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  /** End of the chain (after the compressor): what reaches the speakers. */
  private output: AudioNode | null = null;
  private bus: Record<InstrumentId, GainNode> | null = null;
  private strips = new Map<ChannelId, Strip>();
  private mixer: MixerState = {};
  private mixerChannels: readonly ChannelId[] = [];
  /** Each band input's fader, monitor and effects send, by input. */
  private inputs: readonly Pick<LiveInputSettings, 'volume' | 'monitor' | 'fxSend'>[] = [{ volume: 0.5, monitor: false, fxSend: 0 }];
  /** Each band input's send into the band effects. */
  private inputSends = new Map<InputChannelId, GainNode>();
  /** Dips the drone, bowls, FX pads and synth under the band's kick (ducking.ts). */
  private ducker: Ducker | null = null;
  private meterBuffer: Float32Array<ArrayBuffer> | null = null;
  private noise: AudioBuffer | null = null;
  private voices = new Map<string, MelodicVoice>();
  /** Voices whose release is booked ahead (a loop sends its offs with its
   * notes): a stop or mute can still cut them sooner. */
  private releasing: Array<{ key: string; voice: MelodicVoice; at: number }> = [];
  private openHat: { gain: GainNode; time: number } | null = null;
  private analyserTap: AnalyserNode | null = null;
  private unsubscribeGraph: (() => void) | null = null;

  /** The tone engine (tone/), and the tones and kit it plays; null plays the built-in sounds. */
  private tones: ToneHost | null = null;
  /** The Dub set's echo shots (dubShotAudio.ts). */
  private dubShots: DubShotBank | null = null;
  /** Agents' own shots (mcp/agentAudio.ts): separate echoes, so the saved pads are never touched. */
  private agentShots: DubShotBank | null = null;
  private agentShotSettings: DubShot[] = [];
  private dubShotSettings: DubShot[] = [];
  /** Build-ups and drops on the master (buildFx.ts). */
  private build: BuildFx | null = null;
  /** Insert effects by channel (an instrument, or "master"). */
  private insertChains = new Map<string, MacroFxChain>();
  private insertSettings: Record<string, MacroFxInstance[]> = {};
  private clipInserts = new Map<string, MacroFxInstance[]>();
  private insertMods = new Map<string, number>();

  /** Insert params a cable is turning, "channel:fxId:param" to 0-1. */
  setInsertMods(mods: Map<string, number>): void {
    if (mods.size === 0 && this.insertMods.size === 0) return;
    this.insertMods = mods;
    this.syncInserts();
  }
  /** The mixer's shared reverb, echo and spring (sendReturns.ts). */
  private returns: SendReturns | null = null;
  private returnLevels: Record<ReturnId, number> = { reverb: 0.7, echo: 0.7, spring: 0.7 };
  private masterMeters: [AnalyserNode, AnalyserNode] | null = null;
  private masterTap: AnalyserNode | null = null;
  private kickOutUntil = 0;
  private toneChoice: { synth: string | null; keys: string | null; kit: string | null } = { synth: null, keys: null, kit: null };
  private synthPatch: SynthPatch = 'pad';
  private keysPatch: KeysPatch = 'epiano';
  private volumes: Record<InstrumentId, number> = { synth: 0.8, keys: 0.8, drums: 0.9, drone: 0.75, bowls: 0.8, acid: 0.75, xy: 0.7, dubbass: 0.85, siren: 0.6, shots: 0.7, analog: 0.75, scan: 0.6 };
  private masterVolume = 0.85;
  private safety: MasterSafety | null = null;
  /** Every Studio knob, "module.param" -> 0-1. */
  private params: Record<string, number> = defaultParams();
  private racks: Partial<Record<StudioSet, FxRack>> = {};
  private activeSet: StudioSet = 'bath';
  private throughFx = new Set<InstrumentId>();
  /** The drums go through the drum machine's own rack in every set (the beat is the same everywhere). */
  private beatRack = false;
  private droneLfo: { osc: OscillatorNode; depth: GainNode } | null = null;
  private droneVoices = new Set<{ filter: BiquadFilterNode; shimmer: GainNode; air: GainNode; note: number }>();
  private acid: { osc: OscillatorNode; filter: BiquadFilterNode; amp: GainNode; note: number } | null = null;
  private xyTone: { oscs: OscillatorNode[]; filter: BiquadFilterNode; amp: GainNode; note: number } | null = null;
  private dubBass: DubBass | null = null;
  private siren: Siren | null = null;
  private analog: AnalogSynth | null = null;
  private scan: ScanSynth | null = null;
  private analogRoutes: Array<{ from: AnalogSource; to: AnalogDest }> = [];
  private macroChain: MacroFxChain | null = null;
  private macroSlots: MacroFxSlot[] = [];
  private tempo = 120;
  /** Pitch factor of the drum being played, from its mixer tune knob. */
  private drumRate = 1;

  // ── Library sounds (sounds/library.ts) ──
  /** The current set's FX pads, by pad index. */
  private padSounds: string[] = [...DEFAULT_FX_PADS.dub];
  /**
   * Atmospheres playing on a pad, by pad index. Each plays through a gate of
   * its own, so stopping it always silences it, even if the sound's own stop
   * (or its building) went wrong.
   */
  private padLoops = new Map<number, { handle: SoundHandle | null; gate: GainNode }>();
  /** When the sound last fired on each pad ends (Infinity while a loop plays). */
  private padEnds = new Map<number, number>();
  /** Bowl sound by the note the bowl sounds; anything else plays the first bowl's sound. */
  private bowlSounds = new Map<number, string>();
  private bowlFallback = 'singing-bowl';
  private dronePatch = DEFAULT_DRONE_PATCH;
  /** Held drone notes on a library patch, for knob moves. */
  private padVoices = new Set<PadVoice>();
  /** The key's root as a MIDI note, for sounds tuned to the music. */
  private keyRoot = 50;
  /** Seconds to the next bar line now, and the bar's length, from the launch clock. */
  private barClock: (() => { toNextBar: number; barSeconds: number }) | null = null;
  /** The band's echo, reverb and freeze (bandFx.ts). */
  private bandFx: BandFx | null = null;
  private bandSettings: BandFxSettings = defaultBandFx();

  /** The music clock, in seconds. Creates the audio graph on first use. */
  now(): number {
    return this.ensure().currentTime;
  }

  /** The audio context once the graph exists. */
  context(): AudioContext | null {
    return this.ctx;
  }

  /** Audio clock if the graph exists yet, without creating it. */
  peekNow(): number | null {
    return this.ctx ? this.ctx.currentTime : null;
  }

  /** The recorder's count-in click: a short blip, higher on the bar. It goes
   *  out at the master fader's level and through the safety limiter, never
   *  straight to the interface. */
  click(time: number, accent: boolean): void {
    const ctx = this.ensure();
    const into = this.safety?.input;
    if (!into) return;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.frequency.value = accent ? 1760 : 1320;
    amp.gain.setValueAtTime(0, time);
    const level = Math.min(1, this.masterVolume);
    amp.gain.linearRampToValueAtTime((accent ? 0.22 : 0.14) * level, time + 0.002);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(amp).connect(into);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  setSynthPatch(patch: SynthPatch): void {
    this.synthPatch = patch;
  }

  setKeysPatch(patch: KeysPatch): void {
    this.keysPatch = patch;
  }

  /** The player's room, crush and dub echo over the live kits' own. */
  private kitLive: Record<string, KitLiveSettings> = {};

  setKitLive(kitLive: Record<string, KitLiveSettings>): void {
    if (kitLive === this.kitLive) return;
    this.kitLive = kitLive;
    this.applyTones();
  }

  /** Tones for the synth and keys and a drum kit from the tone library; null keeps the built-in sound. */
  setTones(choice: { synth: string | null; keys: string | null; kit: string | null }): void {
    const c = this.toneChoice;
    if (c.synth === choice.synth && c.keys === choice.keys && c.kit === choice.kit) return;
    // Held notes belong to the sound that started them: when a part changes sound, let them go
    // there, or their note-offs would go to the new sound and leave the old ones ringing.
    if (this.ctx) {
      const t = this.ctx.currentTime;
      for (const part of ['synth', 'keys'] as const) {
        if (c[part] === choice[part]) continue;
        for (const [key, voice] of [...this.voices]) {
          if (!key.startsWith(`${part}:`)) continue;
          voice.release(t);
          this.voices.delete(key);
        }
        this.tones?.panic(part);
      }
    }
    this.toneChoice = { ...choice };
    this.applyTones();
  }

  private applyTones(): void {
    const host = this.tones;
    if (!host) return;
    const synth = toneById(this.toneChoice.synth);
    const keys = toneById(this.toneChoice.keys);
    const base = kitById(this.toneChoice.kit);
    const kit = base ? kitWithLive(base, this.kitLive) : undefined;
    if (synth || keys || kit) void host.load();
    if (synth) host.setPatch('synth', synth.patch);
    if (keys) host.setPatch('keys', keys.patch);
    if (kit) host.setKit(kit);
  }

  /** The insert effects on every channel and the master. */
  setInserts(inserts: Record<string, MacroFxInstance[]>): void {
    if (inserts === this.insertSettings) return;
    this.insertSettings = inserts;
    this.syncInserts();
  }

  private syncInserts(): void {
    for (const [channel, chain] of this.insertChains) {
      const own = [...(this.insertSettings[channel] ?? []), ...(this.clipInserts.get(channel) ?? [])];
      // A cable on a param ("channel:fxId:param") sets it, 0-1, over what is saved.
      const effects = this.insertMods.size
        ? own.map((fx) => {
            let params = fx.params;
            for (const key of Object.keys(fx.params)) {
              const v = this.insertMods.get(`${channel}:${fx.id}:${key}`);
              if (v !== undefined) params = { ...params, [key]: { ...params[key], value: v } };
            }
            return params === fx.params ? fx : { ...fx, params };
          })
        : own;
      chain.sync([{ macroValue: 0, effects }], this.tempo);
    }
  }

  /** A playing clip's own effects on its channel, after the channel's; null takes them away. */
  setClipInserts(channel: string, effects: MacroFxInstance[] | null): void {
    const was = this.clipInserts.get(channel) ?? null;
    if (was === effects || (!was?.length && !effects?.length)) return;
    if (effects?.length) this.clipInserts.set(channel, effects);
    else this.clipInserts.delete(channel);
    this.syncInserts();
  }

  /** Run a build-up to its drop; `kickOutFrom` (audio time) thins the beat out until the drop. */
  startBuild(plan: BuildPlanAudio, kickOutFrom: number | null): void {
    this.ensure();
    this.build?.start(plan);
    const drums = this.bus?.drums.gain;
    if (!drums || !this.ctx) return;
    drums.cancelScheduledValues(this.ctx.currentTime);
    drums.setValueAtTime(this.volumes.drums, this.ctx.currentTime);
    if (kickOutFrom !== null && kickOutFrom < plan.land) {
      drums.setTargetAtTime(0, kickOutFrom, 0.02);
      drums.setValueAtTime(this.volumes.drums, plan.land);
      this.kickOutUntil = plan.land;
    }
  }

  /** Stop a build now and put the mix back as it was. */
  cancelBuild(): void {
    this.build?.cancel();
    if (this.ctx && this.bus && this.kickOutUntil > this.ctx.currentTime) {
      const g = this.bus.drums.gain;
      g.cancelScheduledValues(this.ctx.currentTime);
      g.setTargetAtTime(this.volumes.drums, this.ctx.currentTime, 0.02);
    }
    this.kickOutUntil = 0;
  }

  setDubShots(shots: DubShot[]): void {
    if (shots === this.dubShotSettings) return;
    this.dubShotSettings = shots;
    this.dubShots?.setShots(shots);
  }

  /** Fire a dub shot now (or at `time`); returns its echo's repeat time in seconds (0 if it could not play). */
  fireDubShot(index: number, velocity: number, time?: number): number {
    const ctx = this.ensure();
    return this.dubShots?.fire(index, velocity, Math.max(ctx.currentTime, time ?? 0), this.keyRoot) ?? 0;
  }

  /** Fire an agent's shot on its own slot; returns its echo's repeat time in seconds. */
  fireAgentShot(slot: number, shot: DubShot, velocity: number, sample?: DubSample): number {
    const ctx = this.ensure();
    const next = this.agentShotSettings.slice();
    next[slot] = shot;
    this.agentShotSettings = next;
    this.agentShots?.setShots(next);
    return this.agentShots?.fire(slot, velocity, ctx.currentTime, this.keyRoot, sample) ?? 0;
  }

  silenceAgentShots(): void {
    this.agentShots?.silence();
  }

  decode(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.ensure().decodeAudioData(data);
  }

  holdDubShot(index: number, on: boolean): void {
    this.dubShots?.hold(index, on);
  }

  /** The XY tone lets go with its normal release (a set without the XY pad); a latched arp on its tone stops too. */
  releaseXy(): void {
    if (this.ctx) this.xyOff(this.ctx.currentTime);
    this.tones?.releaseChannel('xy');
  }

  /** A loop track's own tones (insert channel "loop:N") let go, a latched arp too. */
  releaseToneChannel(channel: string): void {
    this.tones?.releaseChannel(channel);
  }

  /** Mod wheel and aftertouch (0-1) and pitch bend (-1..1) from a controller, for the tones. */
  expression(expr: { wheel?: number; pressure?: number; bend?: number }): void {
    this.tones?.expression(expr);
  }

  setVolume(instrument: InstrumentId, volume: number): void {
    this.volumes[instrument] = Math.max(0, Math.min(MAX_FADER_GAIN, volume));
    // A build's kick drop-out owns the drum fader until its drop.
    if (instrument === 'drums' && this.ctx && this.kickOutUntil > this.ctx.currentTime) return;
    if (this.bus && this.ctx) this.bus[instrument].gain.setTargetAtTime(this.volumes[instrument], this.ctx.currentTime, 0.02);
  }

  setMasterVolume(volume: number): void {
    volume = Math.max(0, Math.min(MAX_FADER_GAIN, volume));
    // The full fader range, boost included: the safety limiter guards the top.
    this.masterVolume = volume;
    if (this.masterGain && this.ctx) this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
  }

  /** Update the Studio knobs. Live drone voices and the racks follow at once. */
  setParams(params: Record<string, number>): void {
    this.params = params;
    if (!this.ctx) return;
    for (const rack of Object.values(this.racks)) rack?.setParams(params, this.tempo);
    this.siren?.set(params);
    this.analog?.setParams(params);
    const t = this.ctx.currentTime;
    if (this.droneLfo) {
      const motion = params['drone.motion'] ?? 0.6;
      this.droneLfo.osc.frequency.setTargetAtTime(0.03 + motion * 0.35, t, 0.2);
      this.droneLfo.depth.gain.setTargetAtTime(motion * 900, t, 0.2);
    }
    for (const voice of this.padVoices) voice.update?.(params, t);
    for (const v of this.droneVoices) {
      v.filter.frequency.setTargetAtTime(this.droneCutoff(v.note), t, 0.15);
      v.shimmer.gain.setTargetAtTime((params['drone.shimmer'] ?? 0.5) * 0.35, t, 0.2);
      v.air.gain.setTargetAtTime((params['drone.air'] ?? 0.25) * 0.05, t, 0.2);
    }
    if (this.acid) this.acid.filter.Q.setTargetAtTime(1 + (params['acid.reso'] ?? 0.75) * 20, t, 0.02);
    if (this.xyTone) this.xyTone.filter.frequency.setTargetAtTime(this.xyCutoff(), t, 0.03);
  }

  /** The macros' sound effects and how far each macro is turned. */
  setMacroFx(slots: MacroFxSlot[], tempo: number): void {
    this.macroSlots = slots;
    const tempoMoved = Math.abs(tempo - this.tempo) > 0.05;
    this.tempo = tempo;
    this.tones?.setTempo(tempo);
    this.dubShots?.setTempo(tempo);
    this.agentShots?.setTempo(tempo);
    if (tempoMoved) this.bandFx?.setSettings(this.bandSettings, tempo);
    if (tempoMoved) this.syncInserts();
    if (tempoMoved) this.returns?.set(this.returnLevels, tempo);
    this.macroChain?.sync(slots, tempo);
    // Tempo-locked echoes follow the clock.
    if (tempoMoved) for (const rack of Object.values(this.racks)) rack?.setParams(this.params, tempo);
  }

  /** Cables between the analog synth's own jacks (audio-rate). */
  setAnalogRoutes(routes: Array<{ from: AnalogSource; to: AnalogDest }>): void {
    this.analogRoutes = routes;
    this.analog?.setRoutes(routes);
  }

  /** A signal from outside the analog synth into one of its inputs, or null to let go. */
  setAnalogExternal(dest: AnalogDest, value: number | null): void {
    this.analog?.setExternal(dest, value);
  }

  analogLfo(): number {
    return this.ctx && this.analog ? this.analog.lfoValue(this.ctx.currentTime) : 0;
  }

  get sirenSounding(): boolean {
    return this.siren?.sounding ?? false;
  }

  /** The scan synth's partials: start, stop and feed them. */
  scanRunning(on: boolean): void {
    this.ensure();
    if (on) this.scan?.start();
    else this.scan?.stop();
  }

  scanPlay(frequencies: number[], levels: number[], level: number): void {
    this.scan?.play(frequencies, levels, level);
  }

  /**
   * Which set's rack is in use, and which instruments its cables send through
   * it. A new set starts on a fresh rack; the old set's echoes and reverb
   * tails fade out and are cleared.
   */
  setRouting(set: StudioSet, throughFx: Set<InstrumentId>, beatRack = false): void {
    const changed = set !== this.activeSet;
    // Called on every studio change (a knob turn too): rewiring the strips
    // when nothing moved would click, so only a real change rewires.
    const same = !changed && beatRack === this.beatRack && throughFx.size === this.throughFx.size && [...throughFx].every((id) => this.throughFx.has(id));
    if (same && this.racks[this.activeSet]) return;
    this.activeSet = set;
    this.throughFx = new Set(throughFx);
    this.beatRack = beatRack;
    // The drum machine's rack keeps going across a set change when the beat goes through it.
    if (changed) this.retireRacks(SET_CHANGE_FADE_SECONDS, beatRack ? 'machine' : null);
    if (this.ctx) this.applyRouting();
  }

  /** Fade every effects rack out over `seconds` and drop it; the next routing builds a fresh one. */
  private retireRacks(seconds: number, keep: StudioSet | null = null): void {
    const ctx = this.ctx;
    const kept = keep ? this.racks[keep] : undefined;
    const racks = Object.entries(this.racks).filter(([id, r]) => !!r && id !== keep).map(([, r]) => r as FxRack);
    this.racks = kept && keep ? { [keep]: kept } : {};
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const rack of racks) {
      holdAt(rack.output.gain, t);
      rack.output.gain.linearRampToValueAtTime(0, t + Math.max(0.005, seconds));
      setTimeout(() => rack.dispose(), (seconds + 0.1) * 1000);
    }
  }

  /**
   * Silence now: every note let go, every effects tail cut, and the mix
   * dipped for a moment so release tails do not ring on.
   */
  /** The sound on each of the current set's FX pads. An atmosphere whose pad changes sound stops. */
  setPadSounds(ids: readonly string[]): void {
    const t = this.ctx?.currentTime ?? 0;
    ids.forEach((id, index) => {
      if (this.padSounds[index] !== id && this.padLoops.has(index)) this.stopPadLoop(index, t, 1);
    });
    this.padSounds = [...ids];
  }

  /** Each bowl's note and sound (the first is also what other notes play). */
  setBowlSounds(notes: readonly number[], ids: readonly string[]): void {
    this.bowlSounds = new Map();
    notes.forEach((note, i) => { if (!this.bowlSounds.has(note) && ids[i]) this.bowlSounds.set(note, ids[i]); });
    this.bowlFallback = ids[0] ?? 'singing-bowl';
  }

  setDronePatch(id: string): void {
    this.dronePatch = id;
  }

  setKeyRoot(note: number): void {
    this.keyRoot = note;
  }

  /** Where the next bar line is, so a riser lands on it. */
  setBarClock(clock: (() => { toNextBar: number; barSeconds: number }) | null): void {
    this.barClock = clock;
  }

  setBandFx(settings: BandFxSettings): void {
    if (settings === this.bandSettings) return;
    this.bandSettings = settings;
    this.bandFx?.setSettings(settings, this.tempo);
  }

  /** Throw the band into the echo while held. */
  setBandThrow(on: boolean): void {
    this.ensure();
    this.bandFx?.setThrow(on);
  }

  /** Wash the band into the reverb while held. */
  setBandWash(on: boolean): void {
    this.ensure();
    this.bandFx?.setWash(on);
  }

  /** Hold the last moment as a texture, or let it go. False when it could not be captured. */
  async setBandFreeze(on: boolean): Promise<boolean> {
    this.ensure();
    return this.bandFx ? this.bandFx.setFreeze(on) : false;
  }

  /** Start listening for a freeze, so the first one has a moment to take. */
  prepareFreeze(): void {
    this.ensure();
    this.bandFx?.prepare();
  }

  get bandFrozen(): boolean {
    return this.bandFx?.frozen ?? false;
  }

  /** The audio context and the mix the loop tracks play into. Creates the graph on first use. */
  loopGraph(): { ctx: AudioContext; out: AudioNode } {
    const ctx = this.ensure();
    return { ctx, out: this.masterGain! };
  }

  /** Band input `index` after its EQ and pan (what a loop track records), or null when it is not set up. */
  inputTap(index: number): AudioNode | null {
    if (!this.ctx) return null;
    return this.strips.get(INPUT_CHANNELS[index] ?? 'input')?.pan ?? null;
  }

  /** When the sound last fired on a pad ends, on the music clock (Infinity while an atmosphere plays). */
  padEnd(index: number): number | null {
    return this.padEnds.get(index) ?? null;
  }

  /** An atmosphere is playing on this pad. */
  padLoopPlaying(index: number): boolean {
    return this.padLoops.has(index);
  }

  private soundContext(out: AudioNode, time: number, knobs: { size: number; tail: number; tone: number }): SoundContext {
    const ctx = this.ctx!;
    let toNextBar: number | undefined;
    const clock = this.barClock?.();
    if (clock && clock.barSeconds > 0) {
      toNextBar = clock.toNextBar - Math.max(0, time - ctx.currentTime);
      while (toNextBar <= 0.02) toNextBar += clock.barSeconds;
    }
    return { ctx, out, noise: this.noise!, tempo: this.tempo, toNextBar, keyRoot: this.keyRoot, ...knobs };
  }

  private playPad(index: number, velocity: number, time: number): void {
    const def = soundById(this.padSounds[index]);
    if (!def) {
      // A sound this version does not have: the pad's old shot, if it had one.
      if (index >= 0 && index < 8 && this.noise) fireShot(this.ctx!, this.bus!.shots, this.noise, index, velocity, time, this.params);
      this.padEnds.set(index, time + 0.4);
      return;
    }
    const p = this.params;
    const sc = this.soundContext(this.bus!.shots, time, { size: p['shots.size'] ?? 0.5, tail: p['shots.tail'] ?? 0.5, tone: p['shots.tone'] ?? 0.5 });
    // Pitched sounds on a pad play the key's root, an octave up.
    const note = this.keyRoot + 12;
    if (def.kind === 'loop') {
      if (this.padLoops.has(index)) return;
      const gate = this.ctx!.createGain();
      gate.connect(this.bus!.shots);
      // Kept before building, so a sound that fails halfway can still be switched off.
      const entry: { handle: SoundHandle | null; gate: GainNode } = { handle: null, gate };
      this.padLoops.set(index, entry);
      this.padEnds.set(index, Infinity);
      try {
        entry.handle = def.play({ ...sc, out: gate }, note, velocity, time);
      } catch (err) {
        console.warn('[Studio] An atmosphere failed to start:', err);
        this.stopPadLoop(index, time, 0.05);
      }
      return;
    }
    const handle = def.play(sc, note, velocity, time);
    this.padEnds.set(index, time + handle.duration);
  }

  private stopPadLoop(index: number, time: number, fade?: number): void {
    const entry = this.padLoops.get(index);
    if (!entry) return;
    this.padLoops.delete(index);
    const seconds = Math.max(0.02, fade ?? 1.5);
    this.padEnds.set(index, time + seconds);
    try { entry.handle?.stop(time, fade); } catch (err) { console.warn('[Studio] An atmosphere did not stop cleanly:', err); }
    // Whatever the sound did, its gate closes over the same fade and lets go.
    fadeOutAndDrop(entry.gate, time, seconds);
  }

  /** Stop every atmosphere on the pads, with a short fade. */
  stopPadLoops(fade = 0.4): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const index of [...this.padLoops.keys()]) this.stopPadLoop(index, t, fade);
  }


  private strikeBowlSound(note: number, velocity: number, time: number): void {
    const def = soundById(this.bowlSounds.get(note) ?? this.bowlFallback);
    if (!def) {
      this.strikeBowl(note, velocity, time);
      return;
    }
    const p = this.params;
    // The bowl knobs work on every bowl sound: Ring is how long it rings, Tone its brightness, Spread its character.
    // Ring at its default (0.7) is each sound's natural length (Tail 0.5).
    const ring = p['bowls.ring'] ?? 0.7;
    const tail = ring <= 0.7 ? (ring / 0.7) * 0.5 : 0.5 + ((ring - 0.7) / 0.3) * 0.5;
    def.play(this.soundContext(this.bus!.bowls, time, { size: p['bowls.spread'] ?? 0.5, tail, tone: p['bowls.tone'] ?? 0.5 }), note, velocity, time);
  }

  /** A drone note on the chosen patch (the built-in warm pad when the library has none). */
  private droneLibraryVoice(key: string, note: number, velocity: number, time: number, out?: AudioNode): MelodicVoice {
    const patch = padPatchById(this.dronePatch) ?? padPatchById(DEFAULT_DRONE_PATCH);
    if (!patch) return this.droneVoice(key, note, velocity, time);
    const voice = patch.voice({ ctx: this.ctx!, out: out ?? this.bus!.drone, noise: this.noise!, params: this.params }, note, velocity, time);
    this.padVoices.add(voice);
    return {
      key,
      startedAt: time,
      release: (at) => {
        this.padVoices.delete(voice);
        voice.release(at);
      },
      kill: (at) => {
        this.padVoices.delete(voice);
        voice.kill(at);
      },
    };
  }

  kill(): void {
    if (!this.ctx || !this.masterGain) return;
    this.allNotesOff();
    // The tones' own echoes (an arp's delay) go too, not just their voices.
    try { this.tones?.panic(undefined, true); } catch { /* not running */ }
    this.bandFx?.kill();
    this.returns?.kill();
    for (const chain of this.insertChains.values()) chain.kill();
    this.dubShots?.silence();
    this.agentShots?.silence();
    this.cancelBuild();
    this.scan?.stop();
    this.retireRacks(KILL_FADE_SECONDS);
    this.applyRouting();
    const t = this.ctx.currentTime;
    const gain = this.masterGain.gain;
    holdAt(gain, t);
    gain.linearRampToValueAtTime(0, t + KILL_FADE_SECONDS);
    gain.setValueAtTime(0, t + KILL_HOLD_SECONDS);
    gain.linearRampToValueAtTime(this.masterVolume, t + KILL_HOLD_SECONDS + 0.05);
  }

  /** The mixer's strips, and which channels are in play (for solo). */
  setMixer(mixer: MixerState, channels: readonly ChannelId[]): void {
    // Also called on every studio change; the mixer is replaced, never edited in place.
    if (mixer === this.mixer && channels.length === this.mixerChannels.length && channels.every((id, i) => id === this.mixerChannels[i])) return;
    this.mixer = mixer;
    this.mixerChannels = channels;
    this.applyMixer();
  }

  /**
   * The band inputs' faders (0-1, up to +6 dB at the top), monitors (off,
   * an input only drives the visuals) and effects sends. A strip is made for
   * each input and let go when its input is removed.
   */
  setInputs(inputs: readonly Pick<LiveInputSettings, 'volume' | 'monitor' | 'fxSend'>[]): void {
    // Called on every studio change; the list is replaced, never edited in place.
    if (inputs === this.inputs) return;
    this.inputs = inputs;
    this.syncInputStrips();
  }

  /** Where band input `index` connects: its channel's strip. Creates the graph on first use. */
  inputChannel(index = 0): AudioNode {
    this.ensure();
    return this.strips.get(INPUT_CHANNELS[index] ?? 'input')?.input ?? this.strips.get('input')!.input;
  }

  /** Dip the drone, bowls, FX pads and synth under a kick now, by the band effects' duck depth and release. */
  duckUnderKick(velocity: number): void {
    if (!this.ctx || !(this.bandSettings.duckDepth > 0)) return;
    this.ducker?.duck(this.bandSettings.duckDepth, velocity, this.bandSettings.duckRelease, this.ctx.currentTime);
  }

  /** A strip and an effects send for each band input; strips of removed inputs are let go. */
  private syncInputStrips(): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const t = ctx.currentTime;
    INPUT_CHANNELS.forEach((id, i) => {
      const settings = this.inputs[i];
      let strip = this.strips.get(id);
      if (!settings) {
        // The first input's strip always stays.
        if (strip && i > 0) {
          for (const node of [strip.input, ...Object.values(strip.eq), strip.pan, strip.gate, this.inputSends.get(id)]) {
            try { node?.disconnect(); } catch { /* gone */ }
          }
          this.strips.delete(id);
          this.inputSends.delete(id);
        }
        return;
      }
      if (!strip) {
        const gain = ctx.createGain();
        gain.gain.value = settings.volume * 2;
        strip = this.makeStrip(ctx, gain);
        this.strips.set(id, strip);
        strip.gate.connect(this.masterGain!);
        strip.dest = this.masterGain!;
        strip.gate.connect(strip.meter);
      }
      // The band comes in after its EQ and pan, before the monitor gate: its
      // effects work whether or not its dry sound is played here.
      let send = this.inputSends.get(id);
      if (!send && this.bandFx) {
        send = ctx.createGain();
        send.gain.value = settings.fxSend;
        strip.pan.connect(send).connect(this.bandFx.input);
        this.inputSends.set(id, send);
      }
      strip.input.gain.setTargetAtTime(Math.max(0, Math.min(1, settings.volume)) * 2, t, 0.02);
      send?.gain.setTargetAtTime(Math.max(0, Math.min(1, settings.fxSend)), t, 0.02);
    });
    this.applyMixer();
  }

  /** Meter levels after each strip, 0-1. */
  channelLevels(ids: readonly ChannelId[]): Partial<Record<ChannelId, number>> {
    const out: Partial<Record<ChannelId, number>> = {};
    for (const id of ids) {
      const strip = this.strips.get(id);
      if (!strip) continue;
      if (!this.meterBuffer || this.meterBuffer.length !== strip.meter.fftSize) this.meterBuffer = new Float32Array(strip.meter.fftSize);
      strip.meter.getFloatTimeDomainData(this.meterBuffer);
      out[id] = meterLevel(this.meterBuffer);
    }
    return out;
  }

  /** Which shared returns any channel sends to (their reverbs are built on first use). */
  private returnsInUse(): Record<ReturnId, boolean> {
    const used = { reverb: false, echo: false, spring: false };
    for (const strip of Object.values(this.mixer)) {
      for (const r of RETURN_IDS) if ((strip?.sends?.[r] ?? 0) > 0) used[r] = true;
    }
    return used;
  }

  private applyMixer(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.returns?.route(this.returnsInUse());
    for (const [id, strip] of this.strips) {
      const settings = stripFor(this.mixer, id);
      for (const band of EQ_BAND_IDS) strip.eq[band].gain.setTargetAtTime(settings[band], t, MIXER_RAMP_SECONDS);
      strip.eq.mid.frequency.setTargetAtTime(settings.midFreq ?? 1100, t, MIXER_RAMP_SECONDS);
      strip.trim.gain.setTargetAtTime(Math.pow(10, (settings.trim ?? 0) / 20), t, MIXER_RAMP_SECONDS);
      strip.lowCut.frequency.setTargetAtTime(settings.lowCut ? 90 : 10, t, MIXER_RAMP_SECONDS);
      strip.pan.pan.setTargetAtTime(settings.pan, t, MIXER_RAMP_SECONDS);
      let open = channelAudible(this.mixer, id, this.mixerChannels);
      if (isInputChannel(id)) open = open && (this.inputs[INPUT_CHANNELS.indexOf(id)]?.monitor ?? true);
      strip.gate.gain.setTargetAtTime(open ? 1 : 0, t, MIXER_RAMP_SECONDS);
      if (strip.sends) for (const r of RETURN_IDS) strip.sends[r].gain.setTargetAtTime(settings.sends?.[r] ?? 0, t, MIXER_RAMP_SECONDS);
    }
  }

  /** The studio's whole mix, after the master compressor: what recordings carry. */
  recordingNode(): AudioNode | null {
    this.ensure();
    return this.output;
  }

  /** The mix after the master, as it is now, without building the graph (null before audio starts). */
  masterOutput(): AudioNode | null {
    return this.ctx && this.ctx.state !== 'closed' ? this.output : null;
  }

  /** Each channel's sound after its strip (fader, EQ, pan, mute): one stem each. */
  stemNodes(): Map<string, AudioNode> {
    this.ensure();
    return new Map([...this.strips].map(([id, strip]) => [id, strip.gate as AudioNode]));
  }

  /** A channel's own post-fader analyser, for visuals that follow that sound (null before it exists). */
  channelAnalyser(id: ChannelId): AnalyserNode | null {
    return this.strips.get(id)?.meter ?? null;
  }

  /** The master's left and right peaks, 0-1 on the meters' scale (-60 to 0 dB),
   *  read before the safety limiter: a full meter means the limiter is catching it. */
  masterLevels(): [number, number] {
    if (!this.ctx || !this.safety) return [0, 0];
    if (!this.masterMeters) {
      const split = this.ctx.createChannelSplitter(2);
      const l = this.ctx.createAnalyser();
      const r = this.ctx.createAnalyser();
      l.fftSize = r.fftSize = 512;
      this.safety.input.connect(split);
      split.connect(l, 0);
      split.connect(r, 1);
      this.masterMeters = [l, r];
    }
    const buf = new Float32Array(512);
    return this.masterMeters.map((a) => {
      a.getFloatTimeDomainData(buf);
      let peak = 0;
      for (const x of buf) peak = Math.max(peak, Math.abs(x));
      return peak <= 0.001 ? 0 : Math.max(0, Math.min(1, (20 * Math.log10(peak) + 60) / 60));
    }) as [number, number];
  }

  /** An analyser on the master mix (null before audio starts): the studio's own sound, whatever the app's audio input is. */
  masterAnalyser(): AnalyserNode | null {
    if (!this.ctx || !this.output) return null;
    if (!this.masterTap) {
      const a = this.ctx.createAnalyser();
      a.fftSize = 2048;
      a.smoothingTimeConstant = 0.5;
      this.output.connect(a);
      this.masterTap = a;
    }
    return this.masterTap;
  }

  /** The shared returns' levels into the master. */
  setReturns(levels: Record<ReturnId, number>): void {
    if (levels === this.returnLevels) return;
    this.returnLevels = levels;
    this.returns?.set(levels, this.tempo);
  }

  private makeStrip(ctx: AudioContext, input: GainNode): Strip {
    const eq = {} as Record<EqBand, BiquadFilterNode>;
    // Trim, then a low cut that rests well below hearing until it is switched in.
    const trim = ctx.createGain();
    const lowCut = ctx.createBiquadFilter();
    lowCut.type = 'highpass';
    lowCut.frequency.value = 10;
    lowCut.Q.value = 0.7;
    input.connect(trim).connect(lowCut);
    let last: AudioNode = lowCut;
    for (const band of EQ_BAND_IDS) {
      const f = ctx.createBiquadFilter();
      f.type = EQ_BANDS[band].type;
      f.frequency.value = EQ_BANDS[band].frequency;
      f.Q.value = EQ_BANDS[band].q;
      f.gain.value = 0;
      last.connect(f);
      last = f;
      eq[band] = f;
    }
    const pan = ctx.createStereoPanner();
    const gate = ctx.createGain();
    const meter = ctx.createAnalyser();
    meter.fftSize = 512;
    last.connect(pan).connect(gate);
    let sends: Strip['sends'] = null;
    if (this.returns) {
      const r = this.returns;
      sends = Object.fromEntries(RETURN_IDS.map((id) => {
        const g = ctx.createGain();
        g.gain.value = 0;
        gate.connect(g).connect(r.inputs[id]);
        return [id, g];
      })) as Record<ReturnId, GainNode>;
    }
    return { input, trim, lowCut, eq, pan, gate, meter, sends };
  }

  private applyRouting(): void {
    if (!this.ctx || !this.bus || !this.masterGain) return;
    const rackFor = (set: StudioSet): FxRack => {
      let rack = this.racks[set];
      if (!rack) {
        rack = new FxRack(this.ctx!, set);
        rack.setParams(this.params, this.tempo, true);
        rack.output.connect(this.masterGain!);
        this.racks[set] = rack;
      }
      return rack;
    };
    const rack = rackFor(this.activeSet);
    const beatRack = this.beatRack ? rackFor('machine') : null;
    for (const [id, strip] of this.strips) {
      // A cable in this set wins; else the drums go through the drum machine's rack when the beat does.
      const dest = !isInputChannel(id) && this.throughFx.has(id) ? rack.input : id === 'drums' && beatRack ? beatRack.input : this.masterGain;
      if (strip.dest === dest) continue;
      // Only the main output moves: the sends, meter and stem taps stay.
      if (strip.dest) { try { strip.gate.disconnect(strip.dest); } catch { /* not connected */ } }
      strip.gate.connect(dest);
      strip.dest = dest;
      strip.gate.connect(strip.meter);
    }
  }

  /** Play one event at its own time (or now, if that has passed). */
  play(event: NoteEvent): void {
    const ctx = this.ensure();
    const time = Math.max(ctx.currentTime, Number.isFinite(event.time) ? event.time : 0);
    if (event.instrument === 'drums') {
      if (event.type === 'on' && event.pad !== undefined) {
        this.hitMachine(event.pad, event.velocity, time, event.drum);
        return;
      }
      if (event.type === 'on' && event.drum) {
        if (this.toneChoice.kit && this.tones?.ready) this.hitKit(event.drum, event.velocity, time, event.source !== 'sequencer' && event.source !== 'replay');
        else this.playDrum(event.drum, event.velocity, time);
      }
      return;
    }
    // A clip's own tone plays on its own engine, into its instrument's channel.
    const own = event.insertChannel ? this.ownChain(event.insertChannel, event.instrument) : null;
    const out = own?.input ?? this.bus![event.instrument];
    if (event.tone && this.tones) {
      const tone = toneById(event.tone);
      if (tone && this.tones.clipNote(tone.id, tone.patch, event.insertChannel ?? event.instrument, out, event.type === 'on' ? { t: 'on', note: event.note, vel: event.velocity, at: time } : { t: 'off', note: event.note, at: time })) return;
    }
    if (!event.patch && !own && (event.instrument === 'synth' || event.instrument === 'keys') && this.toneChoice[event.instrument] && this.tones?.ready && !(event.type === 'off' && this.voices.has(`${event.instrument}:${event.note}`))) {
      if (event.type === 'on') this.tones.noteOn(event.instrument, event.note, event.velocity, time);
      else this.tones.noteOff(event.instrument, event.note, time);
      return;
    }
    if (event.instrument === 'bowls') {
      // A bowl rings out on its own; letting go does not stop it.
      if (event.type === 'on') this.strikeBowlSound(event.note, event.velocity, time);
      return;
    }
    if (event.instrument === 'dubbass') {
      if (event.type === 'on') this.dubBass?.on(event.note, event.velocity, time, this.params);
      else this.dubBass?.off(time, 0.12, event.note);
      return;
    }
    if (event.instrument === 'siren') {
      if (event.type === 'on') this.siren?.on(event.velocity, time, this.params);
      else this.siren?.off(time);
      return;
    }
    if (event.instrument === 'shots') {
      // Dub shots send their notes for the visuals only; their sound is the shot bank's.
      if (event.note >= DUB_SHOT_NOTE) return;
      const index = event.note - 60;
      // A one-shot rings out; letting go stops an atmosphere.
      if (event.type === 'on') this.playPad(index, event.velocity, time);
      else this.stopPadLoop(index, time);
      return;
    }
    if (event.instrument === 'analog') {
      if (event.type === 'on') this.analog?.noteOn(event.note, event.velocity, time);
      else this.analog?.noteOff(event.note, time);
      return;
    }
    if (event.instrument === 'xy') {
      // A loop track's XY notes go through its own effects (a held voice keeps where it started).
      if (event.type === 'on') this.xyOn(event.note, event.velocity, time, own?.input);
      else if (this.xyTone?.note === event.note) this.xyOff(time);
      return;
    }
    if (event.instrument === 'acid') {
      if (event.type === 'on') this.acidOn(event.note, event.velocity, time);
      else if (this.acid?.note === event.note) this.acidOff(time);
      return;
    }
    // A loop track's voice is its own: the same pitch played live (or on another loop) does not cut it.
    const key = event.loopTrack === undefined ? `${event.instrument}:${event.note}` : `${event.instrument}:${event.note}@${event.loopTrack}`;
    if (event.type === 'off') {
      const voice = this.voices.get(key);
      const now = ctx.currentTime;
      if (this.releasing.length) this.releasing = this.releasing.filter((r) => r.at > now);
      if (voice) {
        voice.release(time);
        this.voices.delete(key);
        if (time > now + 0.05) this.releasing.push({ key, voice, at: time });
      } else {
        // An earlier off for a note whose release was booked later: let go now.
        for (const r of this.releasing) {
          if (r.key !== key || r.at <= time) continue;
          r.voice.release(time);
          r.at = time;
        }
      }
      return;
    }
    const existing = this.voices.get(key);
    if (existing) {
      existing.release(time);
      this.voices.delete(key);
    }
    this.stealIfFull(event.instrument, time);
    const voice = event.instrument === 'synth'
      ? this.synthVoice(key, event.note, event.velocity, time, event.patch as SynthPatch | undefined, own?.input)
      : event.instrument === 'drone'
        ? this.droneLibraryVoice(key, event.note, event.velocity, time, own?.input)
        : this.keysVoice(key, event.note, event.velocity, time, event.patch as KeysPatch | undefined, own?.input);
    this.voices.set(key, voice);
  }

  /** Release every sounding note. One part failing to let go never keeps the others sounding. */
  /** A new song comes in at `at` (context seconds): the tone engines' echoes from before fade out there. */
  fadeToneTails(at: number): void {
    try { this.tones?.fadeTails(at); } catch { /* not running */ }
  }

  allNotesOff(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const step = (fn: () => void) => {
      try { fn(); } catch (err) { console.warn('[Studio] A part did not let go cleanly:', err); }
    };
    for (const voice of this.voices.values()) step(() => voice.release(t));
    this.voices.clear();
    for (const r of this.releasing) if (r.at > t) step(() => r.voice.release(t));
    this.releasing = [];
    step(() => this.acidOff(t));
    step(() => this.xyOff(t));
    step(() => this.dubBass?.off(t));
    step(() => this.siren?.off(t));
    step(() => this.analog?.allOff(t));
    step(() => this.tones?.panic());
    step(() => this.stopPadLoops(0.4));
  }

  dispose(): void {
    this.allNotesOff();
    this.bandFx?.dispose();
    this.bandFx = null;
    this.tones?.dispose();
    this.tones = null;
    this.unsubscribeGraph?.();
    this.unsubscribeGraph = null;
    try { this.output?.disconnect(); } catch { /* already gone */ }
    this.output = null;
    this.safety?.dispose();
    this.safety = null;
    // The meters and tap hang off the old graph: a new one makes its own.
    this.masterMeters = null;
    this.masterTap = null;
    this.masterGain = null;
    this.analyserTap = null;
    this.bus = null;
    this.strips.clear();
    this.inputSends.clear();
    this.ducker?.dispose();
    this.ducker = null;
    this.ctx = null;
  }

  private ensure(): AudioContext {
    if (this.ctx && this.ctx.state !== 'closed') {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const ctx = audioAnalyzer.getOrCreateAudioContext();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.masterVolume;
    // Gentle bus compression keeps chords and drum stacks from clipping.
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.2;
    // The macros' sound effects sit between the mix and the bus compressor.
    this.macroChain = new MacroFxChain(ctx);
    // Build-ups and drops sit on the whole mix, before the macro effects (buildFx.ts).
    this.build = new BuildFx(ctx, makeNoise(ctx));
    master.connect(this.build.input);
    // The master's insert effects, after the build and before the macros.
    this.insertChains.clear();
    this.ownChainTo.clear();
    const masterInserts = new MacroFxChain(ctx);
    this.insertChains.set('master', masterInserts);
    this.build.output.connect(masterInserts.input);
    masterInserts.output.connect(this.macroChain.input);
    this.macroChain.output.connect(compressor);
    this.macroChain.sync(this.macroSlots, this.tempo);
    // The brickwall limiter and soft clip before the interface (masterSafety.ts).
    this.safety = new MasterSafety(ctx);
    compressor.connect(this.safety.input);
    this.safety.output.connect(ctx.destination);
    this.masterGain = master;
    this.output = this.safety.output;
    const bus = {} as Record<InstrumentId, GainNode>;
    this.strips.clear();
    // The returns before the strips, so every strip gets its sends.
    this.returns = new SendReturns(ctx, master);
    this.returns.set(this.returnLevels, this.tempo);
    // A saved mix that already sends to a reverb gets it at full level now, before any sound.
    this.returns.route(this.returnsInUse(), true);
    this.inputSends.clear();
    const ducker = new Ducker(ctx);
    this.ducker = ducker;
    for (const id of INSTRUMENTS) {
      const g = ctx.createGain();
      g.gain.value = this.volumes[id];
      bus[id] = g;
      // The ducked instruments pass a gain that dips under the band's kick, after their fader.
      // Each instrument's insert effects sit after its fader bus, before its strip.
      const inserts = new MacroFxChain(ctx);
      g.connect(inserts.input);
      this.insertChains.set(id, inserts);
      this.strips.set(id, this.makeStrip(ctx, DUCKED_INSTRUMENTS.has(id) ? ducker.after(inserts.output) : inserts.output));
    }
    const inputGain = ctx.createGain();
    inputGain.gain.value = (this.inputs[0]?.volume ?? 0.5) * 2;
    this.strips.set('input', this.makeStrip(ctx, inputGain));
    this.bus = bus;
    this.noise = makeNoise(ctx);
    this.dubBass = new DubBass(ctx, bus.dubbass);
    this.siren = new Siren(ctx, bus.siren);
    this.analog = new AnalogSynth(ctx, bus.analog, this.noise);
    this.analog.setParams(this.params);
    this.analog.setRoutes(this.analogRoutes);
    this.scan = new ScanSynth(ctx, bus.scan);
    this.syncInserts();
    this.dubShots = new DubShotBank(ctx, bus.shots, this.noise);
    this.dubShots.setTempo(this.tempo);
    this.dubShots.setShots(this.dubShotSettings);
    this.agentShots = new DubShotBank(ctx, bus.shots, this.noise);
    this.agentShots.setTempo(this.tempo);
    this.tones = new ToneHost(ctx, { synth: bus.synth, keys: bus.keys, drums: bus.drums, machine: bus.drums });
    if (this.machine) this.tones.setMachineKit(this.machine.kit);
    this.tones.setTempo(this.tempo);
    this.applyTones();
    // The band comes in after its EQ and pan, before the monitor gate: its
    // effects work whether or not its dry sound is played here.
    this.bandFx = new BandFx(ctx, master);
    // Each band input's strip, with its send into the band effects.
    this.syncInputStrips();
    master.connect(this.bandFx.freezeInput);
    this.bandFx.setSettings(this.bandSettings, this.tempo, true);
    this.applyRouting();
    this.applyMixer();
    this.syncAnalyserTap();
    this.unsubscribeGraph = audioAnalyzer.onGraphChange(() => this.syncAnalyserTap());
    return ctx;
  }

  /** Feed the mix into the audio analyser while it listens to an input that is not itself played out. */
  private syncAnalyserTap(): void {
    const output = this.output;
    if (!output) return;
    const analyser = audioAnalyzer.getAnalyserNode();
    const wanted = analyser && !audioAnalyzer.analyserFeedsDestination() ? analyser : null;
    if (wanted === this.analyserTap) return;
    if (this.analyserTap) {
      try { output.disconnect(this.analyserTap); } catch { /* not connected */ }
    }
    this.analyserTap = null;
    if (wanted) {
      try {
        output.connect(wanted);
        this.analyserTap = wanted;
      } catch { /* analyser on another context */ }
    }
  }

  private stealIfFull(instrument: InstrumentId, time: number): void {
    const mine = [...this.voices.values()].filter((v) => v.key.startsWith(`${instrument}:`));
    if (mine.length < MAX_VOICES_PER_INSTRUMENT) return;
    const oldest = mine.reduce((a, b) => (a.startedAt <= b.startedAt ? a : b));
    oldest.kill(time);
    this.voices.delete(oldest.key);
  }

  private synthVoice(key: string, note: number, velocity: number, time: number, patch?: SynthPatch, out?: AudioNode): MelodicVoice {
    const ctx = this.ctx!;
    const p = SUBTRACTIVE[patch && patch in SUBTRACTIVE ? patch : this.synthPatch];
    const freq = midiToHz(note);
    const peak = velocityGain(velocity) * p.level;

    const osc1 = ctx.createOscillator();
    osc1.type = p.osc1;
    osc1.frequency.value = freq;
    const osc2 = ctx.createOscillator();
    osc2.type = p.osc2;
    osc2.frequency.value = freq;
    osc2.detune.value = p.detune;
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = p.osc2Level;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = p.q;
    // Brighter with velocity and a little with pitch, like a played synth.
    const base = Math.min(18000, p.cutoff * (0.7 + 0.6 * velocity) * Math.pow(freq / 261.6, 0.3));
    const top = Math.min(18000, base + p.envAmount * (0.4 + 0.6 * velocity));
    // A slow patch (the pad) swells in on a soft touch and speaks quickly when played firmly,
    // so a keyboard does not feel late.
    const attack = p.attack > 0.1 ? p.attack * Math.max(0.15, 1.15 - velocity) : p.attack;
    filter.frequency.setValueAtTime(base, time);
    filter.frequency.linearRampToValueAtTime(top, time + Math.max(0.003, attack));
    filter.frequency.setTargetAtTime(base + (top - base) * p.sustain, time + attack, Math.max(0.01, p.decay / 3));

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(peak, time + Math.max(0.003, attack));
    amp.gain.setTargetAtTime(peak * p.sustain, time + attack, Math.max(0.01, p.decay / 3));

    osc1.connect(filter);
    osc2.connect(osc2Gain).connect(filter);
    filter.connect(amp).connect(out ?? this.bus!.synth);
    osc1.start(time);
    osc2.start(time);

    const stopAll = (at: number) => {
      try { osc1.stop(at); osc2.stop(at); } catch { /* already stopped */ }
    };
    osc1.onended = () => { try { amp.disconnect(); } catch { /* gone */ } };
    return {
      key,
      startedAt: time,
      release: (at) => {
        holdAt(amp.gain, at);
        amp.gain.setTargetAtTime(0, at, Math.max(0.01, p.release / 4));
        stopAll(at + p.release * 1.6 + 0.05);
      },
      kill: (at) => {
        holdAt(amp.gain, at);
        amp.gain.linearRampToValueAtTime(0, at + 0.01);
        stopAll(at + 0.02);
      },
    };
  }

  private keysVoice(key: string, note: number, velocity: number, time: number, own?: KeysPatch, out?: AudioNode): MelodicVoice {
    const ctx = this.ctx!;
    const patch: KeysPatch = own === 'epiano' || own === 'organ' || own === 'bell' ? own : this.keysPatch;
    const freq = midiToHz(note);
    const peak = velocityGain(velocity) * (patch === 'organ' ? 0.22 : 0.38);
    const amp = ctx.createGain();
    const oscs: OscillatorNode[] = [];
    let release = 0.5;

    if (patch === 'organ') {
      // Drawbar-style: fundamental, octave and twelfth, held flat.
      for (const [ratio, level] of [[1, 1], [2, 0.55], [3, 0.3], [4, 0.15]] as const) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq * ratio;
        const g = ctx.createGain();
        g.gain.value = level;
        osc.connect(g).connect(amp);
        oscs.push(osc);
      }
      amp.gain.setValueAtTime(0, time);
      amp.gain.linearRampToValueAtTime(peak, time + 0.008);
      release = 0.12;
    } else {
      // Two-operator FM: a bright attack that mellows as the index falls.
      const ratio = patch === 'bell' ? 3.5 : 1;
      const index = (patch === 'bell' ? 5 : 2.4) * (0.5 + velocity);
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.value = freq;
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.value = freq * ratio;
      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(freq * index, time);
      modGain.gain.setTargetAtTime(freq * index * 0.12, time, patch === 'bell' ? 0.6 : 0.35);
      mod.connect(modGain).connect(carrier.frequency);
      carrier.connect(amp);
      oscs.push(carrier, mod);
      const decay = patch === 'bell' ? 2.2 : 1.1;
      amp.gain.setValueAtTime(0, time);
      amp.gain.linearRampToValueAtTime(peak, time + 0.004);
      amp.gain.setTargetAtTime(peak * 0.25, time + 0.004, decay);
      release = patch === 'bell' ? 1.4 : 0.45;
    }

    amp.connect(out ?? this.bus!.keys);
    for (const osc of oscs) osc.start(time);
    const stopAll = (at: number) => {
      for (const osc of oscs) { try { osc.stop(at); } catch { /* already stopped */ } }
    };
    oscs[0].onended = () => { try { amp.disconnect(); } catch { /* gone */ } };
    return {
      key,
      startedAt: time,
      release: (at) => {
        holdAt(amp.gain, at);
        amp.gain.setTargetAtTime(0, at, release / 4);
        stopAll(at + release * 1.6 + 0.05);
      },
      kill: (at) => {
        holdAt(amp.gain, at);
        amp.gain.linearRampToValueAtTime(0, at + 0.01);
        stopAll(at + 0.02);
      },
    };
  }

  private machine: { kit: DrumKit; tweaks: DrumTweak[] } | null = null;

  /** The drum machine's kit and each pad's tune, level and decay. */
  setMachine(kit: DrumKit, tweaks: DrumTweak[]): void {
    this.machine = { kit, tweaks };
    this.tones?.setMachineKit(kit);
    if (this.tones && !this.tones.ready) void this.tones.load();
  }

  private hitMachine(pad: number, velocity: number, time: number, fallback?: DrumVoice): void {
    const m = this.machine;
    if (m && this.tones?.ready) {
      this.tones.machineHit(pad, velocity, time, m.tweaks[pad] ?? { tune: 0.5, decay: 0.5, tone: 0.5, drive: 0.5, level: 1 }, this.padChain(pad)?.input);
      return;
    }
    // Until the tone engine is ready, the set's own drum plays.
    if (this.tones && !this.tones.ready) void this.tones.load();
    if (fallback) this.playDrum(fallback, velocity, time);
  }

  /**
   * A loop track's own effects chain (insert channel "loop:N"), into the
   * channel of the instrument it plays; made on first use, moved when the
   * track's instrument changes.
   */
  private ownChain(channel: string, instrument: InstrumentId): MacroFxChain | null {
    if (!this.ctx || !this.bus) return null;
    let chain = this.insertChains.get(channel);
    if (!chain) {
      chain = new MacroFxChain(this.ctx);
      this.insertChains.set(channel, chain);
      this.syncInserts();
    }
    if (this.ownChainTo.get(channel) !== instrument) {
      try { chain.output.disconnect(); } catch { /* not connected */ }
      chain.output.connect(this.bus[instrument]);
      this.ownChainTo.set(channel, instrument);
    }
    return chain;
  }
  private ownChainTo = new Map<string, InstrumentId>();

  /** A pad's own effects chain (insert channel "pad:N") when it has any switched on; made on first use. */
  private padChain(pad: number): MacroFxChain | null {
    const channel = `pad:${pad}`;
    if (!(this.insertSettings[channel] ?? []).some((fx) => fx.enabled)) return null;
    let chain = this.insertChains.get(channel);
    if (!chain && this.ctx && this.bus) {
      chain = new MacroFxChain(this.ctx);
      chain.output.connect(this.bus.drums);
      this.insertChains.set(channel, chain);
      this.syncInserts();
    }
    return chain ?? null;
  }

  /** Play a sound on the drum machine's spare slot, to hear it before it goes on a pad. */
  auditionMachine(sound: DrumSound): void {
    const ctx = this.ensure();
    if (!this.tones) return;
    if (!this.tones.ready) {
      void this.tones.load();
      return;
    }
    const base = this.machine?.kit;
    const sounds = [...(base?.sounds ?? [])];
    const slot = sounds.length;
    const kit: DrumKit = { id: 'audition', name: 'Audition', blurb: '', sounds: [...sounds, sound], fx: base?.fx, gain: base?.gain ?? 1 };
    this.tones.setMachineKit(kit);
    this.tones.machineHit(slot, 0.85, ctx.currentTime + 0.03, { tune: 0.5, decay: 0.5, tone: 0.5, drive: 0.5, level: 1 });
  }

  /** A hit on the tone engine's kit, with the mixer's tune and level and the drum's own decay, tone and drive. */
  private hitKit(voice: DrumVoice, velocity: number, time: number, played = false): void {
    const p = this.params;
    this.tones!.hit(DRUM_VOICES.indexOf(voice), velocity, time, played, {
      tune: p[`mix.${voice}.tune`] ?? 0.5,
      level: (p[`mix.${voice}.level`] ?? 0.8) / 0.8,
      decay: p[`drum.${voice}.decay`] ?? 0.5,
      tone: p[`drum.${voice}.tone`] ?? 0.5,
      drive: p[`drum.${voice}.drive`] ?? 0.5,
    });
  }

  private playDrum(voice: DrumVoice, velocity: number, time: number): void {
    const ctx = this.ctx!;
    const out = this.bus!.drums;
    const p = this.params;
    const level = velocityGain(velocity) * (p[`mix.${voice}.level`] ?? 0.8) * 1.25;
    const cents = ((p[`mix.${voice}.tune`] ?? 0.5) - 0.5) * 1200;
    this.drumRate = Math.pow(2, cents / 1200);
    switch (voice) {
      case 'kick': {
        const osc = ctx.createOscillator();
        osc.detune.value = cents;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(160, time);
        osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);
        const amp = envelope(ctx, time, level * 1.0, 0.002, 0.42);
        osc.connect(amp).connect(out);
        // A short click on top keeps the kick audible on small speakers.
        this.noiseHit(time, level * 0.25, 0.012, 'highpass', 2500, out);
        osc.start(time);
        osc.stop(time + 0.5);
        break;
      }
      case 'snare': {
        const osc = ctx.createOscillator();
        osc.detune.value = cents;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(220, time);
        osc.frequency.exponentialRampToValueAtTime(160, time + 0.08);
        const amp = envelope(ctx, time, level * 0.45, 0.001, 0.12);
        osc.connect(amp).connect(out);
        osc.start(time);
        osc.stop(time + 0.2);
        this.noiseHit(time, level * 0.6, 0.2, 'highpass', 1200, out);
        break;
      }
      case 'clap': {
        for (let i = 0; i < 3; i++) this.noiseHit(time + i * 0.011, level * 0.45, 0.02, 'bandpass', 1400, out);
        this.noiseHit(time + 0.033, level * 0.5, 0.22, 'bandpass', 1200, out);
        break;
      }
      case 'hatClosed': {
        if (this.openHat && this.openHat.time <= time) {
          // A closed hat chokes a ringing open one, like a real hi-hat.
          holdAt(this.openHat.gain.gain, time);
          this.openHat.gain.gain.linearRampToValueAtTime(0, time + 0.01);
          this.openHat = null;
        }
        this.noiseHit(time, level * 0.35, 0.05, 'highpass', 7500, out);
        break;
      }
      case 'hatOpen': {
        const gain = this.noiseHit(time, level * 0.32, 0.42, 'highpass', 7000, out);
        this.openHat = { gain, time };
        break;
      }
      case 'tom': {
        const osc = ctx.createOscillator();
        osc.detune.value = cents;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(210, time);
        osc.frequency.exponentialRampToValueAtTime(110, time + 0.3);
        const amp = envelope(ctx, time, level * 0.8, 0.002, 0.36);
        osc.connect(amp).connect(out);
        osc.start(time);
        osc.stop(time + 0.45);
        break;
      }
      case 'rim': {
        const osc = ctx.createOscillator();
        osc.detune.value = cents;
        osc.type = 'square';
        osc.frequency.value = 820;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1700;
        const amp = envelope(ctx, time, level * 0.35, 0.001, 0.035);
        osc.connect(filter).connect(amp).connect(out);
        osc.start(time);
        osc.stop(time + 0.08);
        break;
      }
      case 'crash': {
        this.noiseHit(time, level * 0.32, 1.6, 'highpass', 4500, out);
        break;
      }
    }
  }

  private droneCutoff(note: number): number {
    const tone = this.params['drone.tone'] ?? 0.35;
    return Math.min(12000, 180 + tone * tone * 5000 + midiToHz(note) * 0.5);
  }

  /** A slow pad: detuned saws, a sub, shimmer an octave and a twelfth up, a touch of air. */
  private droneVoice(key: string, note: number, velocity: number, time: number): MelodicVoice {
    const ctx = this.ctx!;
    const p = this.params;
    if (!this.droneLfo) {
      const osc = ctx.createOscillator();
      osc.frequency.value = 0.03 + (p['drone.motion'] ?? 0.6) * 0.35;
      const depth = ctx.createGain();
      depth.gain.value = (p['drone.motion'] ?? 0.6) * 900;
      osc.connect(depth);
      osc.start();
      this.droneLfo = { osc, depth };
    }
    const freq = midiToHz(note);
    const detune = (p['drone.detune'] ?? 0.25) * 22;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.7;
    filter.frequency.value = this.droneCutoff(note);
    this.droneLfo.depth.connect(filter.frequency);
    const panner = ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 2 - 1) * (p['drone.width'] ?? 0.8) * 0.8;
    const amp = ctx.createGain();
    const sources: AudioScheduledSourceNode[] = [];
    for (const cents of [-detune, 0, detune]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = cents;
      const g = ctx.createGain();
      g.gain.value = 0.22;
      o.connect(g).connect(filter);
      sources.push(o);
    }
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = freq / 2;
    const subGain = ctx.createGain();
    subGain.gain.value = (p['drone.depth'] ?? 0.6) * 0.5;
    sub.connect(subGain).connect(amp);
    sources.push(sub);
    const shimmer = ctx.createGain();
    shimmer.gain.value = (p['drone.shimmer'] ?? 0.5) * 0.35;
    for (const ratio of [2, 3]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * ratio;
      o.detune.value = ratio === 3 ? 4 : -3;
      o.connect(shimmer);
      sources.push(o);
    }
    shimmer.connect(amp);
    const noise = ctx.createBufferSource();
    noise.buffer = this.noise;
    noise.loop = true;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.value = 6000;
    airFilter.Q.value = 0.6;
    const air = ctx.createGain();
    air.gain.value = (p['drone.air'] ?? 0.25) * 0.05;
    noise.connect(airFilter).connect(air).connect(amp);
    sources.push(noise);
    filter.connect(amp);
    amp.connect(panner).connect(this.bus!.drone);
    const peak = velocityGain(velocity) * 0.32;
    const swell = 0.4 + (p['drone.swell'] ?? 0.55) * 6;
    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(peak, time + swell);
    for (const src of sources) src.start(time);
    const handle = { filter, shimmer, air, note };
    this.droneVoices.add(handle);
    const stopAll = (at: number) => {
      for (const src of sources) { try { src.stop(at); } catch { /* stopped */ } }
      setTimeout(() => {
        this.droneVoices.delete(handle);
        try { amp.disconnect(); this.droneLfo?.depth.disconnect(filter.frequency); } catch { /* gone */ }
      }, Math.max(0, (at - ctx.currentTime) * 1000 + 100));
    };
    const release = 1.5 + (p['drone.swell'] ?? 0.55) * 5;
    return {
      key,
      startedAt: time,
      release: (at) => {
        holdAt(amp.gain, at);
        amp.gain.setTargetAtTime(0, at, release / 4);
        stopAll(at + release * 1.5 + 0.1);
      },
      kill: (at) => {
        holdAt(amp.gain, at);
        amp.gain.linearRampToValueAtTime(0, at + 0.05);
        stopAll(at + 0.1);
      },
    };
  }

  /** A singing bowl: inharmonic partials, each a slowly beating pair, ringing for seconds. */
  private strikeBowl(note: number, velocity: number, time: number): void {
    const ctx = this.ctx!;
    const p = this.params;
    const freq = midiToHz(note);
    const ring = 2 + (p['bowls.ring'] ?? 0.7) * 18;
    const tone = p['bowls.tone'] ?? 0.5;
    const spread = (p['bowls.spread'] ?? 0.5) * 3;
    const out = ctx.createGain();
    out.gain.value = velocityGain(velocity) * 0.3;
    out.connect(this.bus!.bowls);
    const partials: Array<[number, number, number]> = [[1, 1, 1], [3, 0.45 + tone * 0.4, 0.7], [6, 0.15 + tone * 0.4, 0.45], [8, tone * 0.25, 0.3]];
    let longest = 0;
    for (const [ratio, level, decayShare] of partials) {
      const decay = ring * decayShare;
      longest = Math.max(longest, decay);
      for (const beat of [-spread / 2, spread / 2]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = freq * ratio + beat * ratio;
        const g = envelope(ctx, time, level * 0.5, 0.004, decay);
        o.connect(g).connect(out);
        o.start(time);
        o.stop(time + decay + 0.1);
      }
    }
    setTimeout(() => { try { out.disconnect(); } catch { /* gone */ } }, (time - ctx.currentTime + longest + 0.5) * 1000);
  }

  /** The acid line: one voice, a resonant filter swept by an accented envelope, glide between tied notes. */
  private acidOn(note: number, velocity: number, time: number): void {
    const ctx = this.ctx!;
    const p = this.params;
    const freq = midiToHz(note);
    const accent = velocity > 0.9 ? 1 : 0;
    const cutoff = 60 + Math.pow(p['acid.cutoff'] ?? 0.35, 2) * 3500;
    const env = (p['acid.env'] ?? 0.6) * (3000 + accent * (p['acid.accent'] ?? 0.7) * 4000);
    const decay = 0.06 + (p['acid.decay'] ?? 0.35) * 0.6;
    if (this.acid) {
      // Tied to the step before: slide the pitch and keep the voice.
      const v = this.acid;
      v.osc.frequency.cancelScheduledValues(time);
      v.osc.frequency.setValueAtTime(midiToHz(v.note), time);
      v.osc.frequency.exponentialRampToValueAtTime(freq, time + 0.06);
      v.note = note;
      v.filter.frequency.cancelScheduledValues(time);
      v.filter.frequency.setValueAtTime(cutoff + env * 0.5, time);
      v.filter.frequency.setTargetAtTime(cutoff, time, decay / 3);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1 + (p['acid.reso'] ?? 0.75) * 20;
    filter.frequency.setValueAtTime(cutoff + env, time);
    filter.frequency.setTargetAtTime(cutoff, time + 0.005, decay / 3);
    const drive = ctx.createWaveShaper();
    const amount = 1 + (p['acid.drive'] ?? 0.4) * 8;
    const curve = new Float32Array(512);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / 511) * 2 - 1;
      curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
    }
    drive.curve = curve;
    const amp = ctx.createGain();
    const level = (0.28 + accent * 0.12) * velocityGain(velocity);
    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(level, time + 0.004);
    osc.connect(filter).connect(drive).connect(amp).connect(this.bus!.acid);
    osc.start(time);
    this.acid = { osc, filter, amp, note };
  }

  private xyCutoff(): number {
    return 250 + Math.pow(this.params['xy.y'] ?? 0.5, 2) * 7000;
  }

  /** The XY pad's own voice: a soft gliding tone, brighter towards the top of the pad. */
  private xyOn(note: number, velocity: number, time: number, out?: AudioNode): void {
    const ctx = this.ctx!;
    const freq = midiToHz(note);
    if (this.xyTone) {
      for (const [i, o] of this.xyTone.oscs.entries()) {
        o.frequency.cancelScheduledValues(time);
        o.frequency.setTargetAtTime(freq * (i === 1 ? 2 : 1), time, 0.06);
      }
      this.xyTone.note = note;
      return;
    }
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2;
    filter.frequency.value = this.xyCutoff();
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, time);
    amp.gain.linearRampToValueAtTime(velocityGain(velocity) * 0.28, time + 0.08);
    const vibrato = ctx.createOscillator();
    vibrato.frequency.value = 5.2;
    const vibratoDepth = ctx.createGain();
    vibratoDepth.gain.value = 6;
    vibrato.connect(vibratoDepth);
    const oscs = (['triangle', 'sine'] as OscillatorType[]).map((type, i) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq * (i === 1 ? 2 : 1);
      vibratoDepth.connect(o.detune);
      const g = ctx.createGain();
      g.gain.value = i === 1 ? 0.3 : 1;
      o.connect(g).connect(filter);
      o.start(time);
      return o;
    });
    vibrato.start(time);
    oscs.push(vibrato);
    filter.connect(amp).connect(out ?? this.bus!.xy);
    this.xyTone = { oscs, filter, amp, note };
  }

  private xyOff(time: number): void {
    const v = this.xyTone;
    if (!v) return;
    this.xyTone = null;
    holdAt(v.amp.gain, time);
    v.amp.gain.setTargetAtTime(0, time, 0.25);
    for (const o of v.oscs) { try { o.stop(time + 1.5); } catch { /* stopped */ } }
    v.oscs[0].onended = () => { try { v.amp.disconnect(); } catch { /* gone */ } };
  }

  private acidOff(time: number): void {
    const v = this.acid;
    if (!v) return;
    this.acid = null;
    holdAt(v.amp.gain, time);
    v.amp.gain.setTargetAtTime(0, time, 0.015);
    try { v.osc.stop(time + 0.15); } catch { /* stopped */ }
    v.osc.onended = () => { try { v.amp.disconnect(); } catch { /* gone */ } };
  }

  /** A filtered burst of noise with an exponential tail. Returns its gain, for choking. */
  private noiseHit(time: number, level: number, decay: number, type: BiquadFilterType, freq: number, out: AudioNode): GainNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = this.drumRate;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq * this.drumRate;
    const amp = envelope(ctx, time, level, 0.001, decay);
    src.connect(filter).connect(amp).connect(out);
    src.start(time);
    src.stop(time + decay * 1.5 + 0.05);
    src.onended = () => { try { amp.disconnect(); } catch { /* gone */ } };
    return amp;
  }
}

/** Freeze a param at its current scheduled value from `time`, so a new ramp starts there. */
/** Fade `node` to silence from `time` over `seconds`, then disconnect it. */
function fadeOutAndDrop(node: GainNode, time: number, seconds: number): void {
  const ctx = node.context;
  const at = Math.max(ctx.currentTime, time);
  holdAt(node.gain, at);
  node.gain.linearRampToValueAtTime(0, at + seconds);
  const wait = (at - ctx.currentTime + seconds + 0.1) * 1000;
  setTimeout(() => { try { node.disconnect(); } catch { /* already gone */ } }, Math.max(0, wait));
}

function holdAt(param: AudioParam, time: number): void {
  const p = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (typeof p.cancelAndHoldAtTime === 'function') {
    p.cancelAndHoldAtTime(time);
  } else {
    param.cancelScheduledValues(time);
    param.setValueAtTime(param.value, time);
  }
}

/** A percussive gain envelope: fast attack, exponential decay to silence. */
function envelope(ctx: AudioContext, time: number, level: number, attack: number, decay: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, time);
  g.gain.linearRampToValueAtTime(Math.max(0.0002, level), time + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, time + attack + decay);
  return g;
}

function makeNoise(ctx: AudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}
