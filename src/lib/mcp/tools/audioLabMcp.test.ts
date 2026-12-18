import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.hoisted(() => {
  const style = { setProperty: () => {} };
  const element = () => ({ style, setAttribute: () => {}, appendChild: () => {}, classList: { add: () => {}, remove: () => {}, toggle: () => {} }, dataset: {} });
  Object.assign(globalThis, {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { documentElement: element(), body: element(), head: element(), createElement: element, addEventListener: () => {}, getElementById: () => null, querySelector: () => null },
  });
});
const access = vi.hoisted(() => ({ usable: true }));
vi.mock('../../addons/addonAccess', async (original) => ({ ...(await original<object>()), addonUsable: () => access.usable }));

import { musicStudio } from '../../music/musicStudioStore';
import { startAudioLabHistory, audioLabHistory } from '../../music/audioLabHistory';
import { executeAudioLabTool, audioLabSchema } from './audioLabMcp';
import { executeAbletonTool } from './abletonMcp';

const call = executeAudioLabTool;
const body = (r: { text?: string }) => JSON.parse(r.text ?? '{}');

beforeEach(() => { access.usable = true; });

describe('Audio Lab tools', () => {
  it('refuse when Audio Lab is locked', async () => {
    access.usable = false;
    expect((await call('get_audio_lab_state', {})).text).toMatch(/locked/);
  });

  it('serve the catalogs through get_schema', async () => {
    const s = body(await audioLabSchema());
    expect(s.tones.length).toBeGreaterThan(50);
    expect(s.kits.some((k: { id: string }) => k.id === 'kit.veranda')).toBe(true);
    expect(s.cables.sources.control.length).toBeGreaterThan(0);
  });

  it('writes a notes clip and a beat as Audio Lab undo steps', async () => {
    startAudioLabHistory();
    const notes = await call('edit_audio_lab_track', {
      track: 'bass', row: 1, clip: { name: 'Root walk', beats: 4, notes: [{ beat: 0, dur: 1, note: 40, velocity: 0.9 }, { beat: 2, dur: 1, note: 43, velocity: 0.8 }] },
    });
    expect(notes.isError).toBeFalsy();
    expect(get(musicStudio).session.bass[1]?.name).toBe('Root walk');
    const beat = await call('edit_audio_lab_track', { track: 'beats', row: 1, pattern: { steps: 16, swing: 0.1, tracks: { kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] } } });
    expect(beat.isError).toBeFalsy();
    expect(get(musicStudio).session.beats[1]?.kind).toBe('beat');
    expect(get(audioLabHistory).undo).toBeGreaterThan(0);
  });

  it('refuses out-of-range values and changes nothing', async () => {
    const before = JSON.stringify(get(musicStudio).session);
    const r = await call('edit_audio_lab_track', { track: 'lead', row: 0, clip: { beats: 4, notes: [{ beat: 0, dur: 1, note: 200, velocity: 3 }] }, swing: 2 });
    expect(r.isError).toBe(true);
    expect(body(r).details.join(' ')).toMatch(/note 200 is outside 0..127/);
    expect(JSON.stringify(get(musicStudio).session)).toBe(before);
    expect((await call('edit_audio_lab_track', { tone: 'no-such-tone' })).isError).toBe(true);
  });

  it('creates a song with sections and visual voices, and refuses a bad tempo', async () => {
    const made = await call('author_audio_lab_song', { action: 'create', song: { name: 'Agent set opener', bpm: 124, sections: [{ name: 'Intro', row: 0, bars: 8 }, { name: 'Drop', row: 1, bars: 16 }], voices: ['VX-Barcode.fs'], palette: 'cobalt-chrome' } });
    expect(made.isError).toBeFalsy();
    const { songId } = body(made);
    const song = get(musicStudio).songs.find((x) => x.id === songId)!;
    expect(song.bpm).toBe(124);
    expect(song.grid?.sections.map((x) => x.name)).toEqual(['Intro', 'Drop']);
    expect(song.visuals.look?.palette).toBe('cobalt-chrome');
    expect((await call('author_audio_lab_song', { action: 'patch', songId, song: { bpm: 900 } })).isError).toBe(true);
    expect((await call('author_audio_lab_song', { action: 'create', song: { voices: ['VX-Nope.fs'] } })).isError).toBe(true);
    expect((await call('author_audio_lab_song', { action: 'delete', songId })).isError).toBeFalsy();
  });

  it('refuses a cable between jacks that do not fit', async () => {
    const r = await call('patch_audio_lab_cables', { action: 'add', cable: { from: 'cv:nothing', to: 'dest:layer:0' } });
    expect(r.isError).toBe(true);
    expect((await call('patch_audio_lab_cables', { action: 'add', cable: { from: 'cv:scan.level', to: 'dest:layer:0', amount: 4 } })).isError).toBe(true);
  });

  it('answers clearly for what this build does not have yet', async () => {
    expect((await call('control_audio_lab_live', { action: 'sound_morph' })).text).toMatch(/Not available in this build/);
  });

  it('publishes the Audio Lab mix to Link Audio and routes channels through the Audio Lab actions', async () => {
    for (const r of [await call('control_audio_lab_live', { action: 'link_audio_publish', on: false }), await executeAbletonTool('manage_link_audio', { action: 'unpublish_output' })]) {
      expect(r.text).not.toMatch(/Not available in this build/);
    }
    // A channel not in the session is refused before anything is routed.
    expect((await executeAbletonTool('manage_link_audio', { action: 'route_input', channelId: 'nope', destination: 'audio-lab-band' })).text).toMatch(/Unknown channelId/);
  });

  it('clears a clip, sets a live kit’s sound and the Live mode', async () => {
    const { get } = await import('svelte/store');
    const { musicStudio } = await import('../../music/musicStudioStore');
    const made = await call('edit_audio_lab_track', { track: 'bass', row: 1, clip: { beats: 4, notes: [{ beat: 0, dur: 1, note: 40, velocity: 0.8 }] } });
    expect(made.isError).toBeFalsy();
    expect(get(musicStudio).session.bass[1]).toBeTruthy();
    expect((await call('edit_audio_lab_track', { track: 'bass', row: 1, clip: null })).isError).toBeFalsy();
    expect(get(musicStudio).session.bass[1] ?? null).toBeNull();
    expect((await call('edit_audio_lab_track', { kit: 'kit.boom', kitLive: { room: 0.5 } })).isError).toBe(true);
    expect(get(musicStudio).drumKit).not.toBe('kit.boom');
    expect((await call('edit_audio_lab_track', { kit: 'kit.veranda', kitLive: { room: 0.3 } })).isError).toBeFalsy();
    expect(get(musicStudio).kitLive['kit.veranda'].room).toBe(0.3);
    expect((await call('control_audio_lab_live', { action: 'live_mode', mode: 'hybrid' })).isError).toBeFalsy();
    expect(get(musicStudio).liveMode).toBe('hybrid');
  });

  it('says why instead of failing quietly', async () => {
    expect((await call('control_audio_lab_live', { action: 'launch_section', songId: 'not-the-one-up', section: 0 })).text).toMatch(/not the one up|No song/);
    const state = JSON.parse((await executeAbletonTool('get_ableton_state', { includeLoopers: true })).text!);
    expect(state.loopersNote).toMatch(/asked for its Loopers/);
    expect((await executeAbletonTool('control_ableton_live', { action: 'set_param', track: 0, device: 0, param: 0, value: 0.5 })).isError).toBe(true);
  });

  it('refuses Live commands while Live is not connected', async () => {
    expect((await executeAbletonTool('control_ableton_live', { action: 'launch_scene', scene: 0 })).text).toMatch(/not connected/);
    expect((await executeAbletonTool('get_ableton_state', {})).isError).toBeFalsy();
  });
});
