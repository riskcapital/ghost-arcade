import { get } from 'svelte/store';
import { addonUsable } from '../../addons/addonAccess';
import type { McpToolResult } from '../mcpTools';
import { fail, finite, inRange, isObj, ok } from './common';

/**
 * Audio Lab for AI clients: read the studio, write songs and clips, play it
 * live, patch control cables. Everything goes through the Audio Lab's own
 * store (musicStudio) and runtime, loaded on first use as the Audio Lab
 * panel loads them. Edits to clips and patterns close one Audio Lab undo
 * step each (history_action scope "audio-lab"); mixer, cable and song edits
 * are not part of that history, as in the panel.
 *
 * Sound morph as a direct action is not in this build yet: it answers
 * "not available in this build" (PENDING_FEATURES). Publishing over Link
 * Audio, the Live modes and clearing clips go through audioLabActions.ts.
 */

export const AUDIO_LAB_TOOL_NAMES = [
  'get_audio_lab_state', 'author_audio_lab_song', 'edit_audio_lab_track', 'control_audio_lab_live', 'patch_audio_lab_cables',
] as const;

/** Calls that wait on store functions not in this build yet. */
export const PENDING_FEATURES = {
  'sound-morph': 'Sound morph as a direct action (today it follows the Throw and Drop holds)',
} as const;

function notInThisBuild(feature: keyof typeof PENDING_FEATURES): McpToolResult {
  return fail(`Not available in this build: ${PENDING_FEATURES[feature]}. It arrives with the next Audio Lab update.`);
}

const LOCKED = 'Audio Lab is locked on this computer (Settings > Add-ons).';

async function lab() {
  const [store, runtime, songRuntime, songs, sets, session, pattern, history, loops, tempo, tones, kits, palettes, scenes, build, dropFx] = await Promise.all([
    import('../../music/musicStudioStore'),
    import('../../music/musicRuntime'),
    import('../../music/songRuntime'),
    import('../../music/songs'),
    import('../../music/studioSets'),
    import('../../music/session'),
    import('../../music/drumPattern'),
    import('../../music/audioLabHistory'),
    import('../../music/loopStation'),
    import('../../music/studioTempo'),
    import('../../music/tone/tones'),
    import('../../music/tone/kits'),
    import('../../music/studioPalettes'),
    import('../../music/visualScenes'),
    import('../../music/buildDrop'),
    import('../../music/dropFx'),
  ]);
  // Clip and pattern edits are undoable even before the Audio Lab panel has been opened.
  history.startAudioLabHistory();
  return { store, runtime, songRuntime, songs, sets, session, pattern, history, loops, tempo, tones, kits, palettes, scenes, build, dropFx };
}
type Lab = Awaited<ReturnType<typeof lab>>;

// ── Schema (served by get_schema domain "audio-lab") ────────────────────

export async function audioLabSchema(section = 'all'): Promise<McpToolResult> {
  if (!addonUsable('addon.audio-lab')) return fail(LOCKED);
  const L = await lab();
  const s = get(L.store.musicStudio);
  const want = (k: string) => section === 'all' || section === k;
  const out: Record<string, unknown> = {};
  if (want('tones')) out.tones = L.tones.TONES.map((t) => ({ id: t.id, name: t.name, family: t.family }));
  if (want('kits')) out.kits = L.kits.DRUM_KITS.map((k) => ({ id: k.id, name: k.name, ...(k.live ? { live: k.live } : {}) }));
  if (want('songs')) {
    out.keys = { roots: L.sets.ROOT_NAMES, scales: Object.keys(L.sets.SCALES) };
    out.tracks = L.session.TRACK_IDS;
    out.drumVoices = ['kick', 'snare', 'clap', 'hatClosed', 'hatOpen', 'tom', 'rim', 'crash'];
    out.clip = {
      notes: '{ beats, notes: [{ beat, dur, note (MIDI), velocity 0..1 }], tone?, instrument? } on bass, lead, chords or texture',
      beat: '{ pattern: { steps 16|32|…, swing 0..0.5, tracks: { kick: [velocities per step 0..1], … } }, kit? } on beats',
    };
    out.song = '{ name, bpm 20..300 | null, notes?, sections?: [{ name, row, bars }], voices?: [visual voice file], palette? }';
    out.studioSets = L.sets.STUDIO_SETS.map((x: { id: string }) => x.id);
    out.build = { styles: L.build.BUILD_STYLES, lengths: L.build.BUILD_LENGTHS };
    out.dropFx = L.dropFx.DROP_FX.map((d: { id: string }) => d.id);
  }
  if (want('visual-voices')) {
    out.visualVoices = L.scenes.VOICE_SHADERS.map((v) => ({ file: v.file, name: v.name, family: v.family }));
    out.palettes = [...L.palettes.STUDIO_PALETTE_LIST.map((p) => p.id), 'auto', 'key', 'classic'];
  }
  if (want('cables')) {
    out.cables = {
      sources: { control: L.sets.controlSources(s.set), audio: (L.sets.AUDIO_SOURCES[s.set] ?? []).map((i: string) => `audio:${i}`) },
      targets: [
        'fx:in (audio)', 'dest:layer:<deck layer 0..>', 'dest:voice.<n>.level', 'dest:macro:<macro id>',
        'dest:mix.<channel>.pan', 'dest:mix.<channel>.send.<reverb|echo|spring>', 'dest:dropfx.amount',
        ...(s.set === 'analog' ? ['dest:analog.cutoff', 'dest:analog.pitch', 'dest:analog.amp'] : []),
      ],
      channels: L.runtime.mixerChannels(s.set),
      shape: '{ amount -1..1, attack s, release s, mode env|trig }',
    };
  }
  out.pending = PENDING_FEATURES;
  return ok(out);
}

// ── get_audio_lab_state ─────────────────────────────────────────────────

async function state(input: Record<string, unknown>): Promise<McpToolResult> {
  const L = await lab();
  const s = get(L.store.musicStudio);
  const includePatterns = input.includePatterns === true;
  const session = Object.fromEntries(L.session.TRACK_IDS.map((track) => [track, (s.session[track] ?? []).map((clip, row) => clip ? {
    row, id: clip.id, kind: clip.kind, name: clip.name,
    ...(includePatterns && clip.kind === 'beat' ? { pattern: clip.pattern, kit: clip.kit } : {}),
    ...(includePatterns && clip.kind === 'notes' ? { beats: clip.beats, notes: clip.notes, tone: clip.tone } : {}),
  } : null).filter(Boolean)]));
  const loops = get(L.loops.loopStationView).tracks.map((t, i) => ({ track: i, phase: t.phase, beats: t.beats, layers: t.layers }));
  return ok({
    set: s.set,
    key: { root: L.sets.ROOT_NAMES[s.key.root], scale: s.key.scale },
    tempo: Math.round(get((await import('../../stores/audio')).audioBpm) * 100) / 100,
    sound: { synthTone: s.synthTone, keysTone: s.keysTone, drumKit: s.drumKit, swing: s.pattern.swing },
    songs: s.songs.map((song) => ({ id: song.id, name: song.name, bpm: song.bpm, sections: song.grid?.sections ?? [] })),
    currentSongId: s.currentSongId,
    setlists: s.setlists.map((x) => ({ id: x.id, name: x.name, songIds: x.songIds })),
    playback: get(L.songRuntime.songPlayback),
    build: { ...get(L.runtime.buildState), settings: s.build },
    session,
    mixer: { volumes: s.volumes, strips: s.mixer },
    cables: s.cables[s.set] ?? [],
    loopStation: loops,
    ...(includePatterns ? { pattern: s.pattern } : {}),
    undo: get(L.history.audioLabHistory),
  });
}

// ── author_audio_lab_song ───────────────────────────────────────────────

function checkSong(L: Lab, raw: Record<string, unknown>, errors: string[]) {
  const patch: Record<string, unknown> = {};
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string' || !raw.name.trim()) errors.push('name must be text'); else patch.name = raw.name.trim().slice(0, 80);
  }
  if (raw.bpm !== undefined) {
    if (raw.bpm === null) patch.bpm = null;
    else { const e = inRange('bpm', raw.bpm, L.songs.MIN_SONG_BPM, L.songs.MAX_SONG_BPM); if (e) errors.push(e); else patch.bpm = raw.bpm; }
  }
  if (raw.notes !== undefined) patch.notes = String(raw.notes).slice(0, 2000);
  return patch;
}

async function authorSong(input: Record<string, unknown>): Promise<McpToolResult> {
  const L = await lab();
  const action = String(input.action ?? '');
  const s = get(L.store.musicStudio);
  const song = isObj(input.song) ? input.song : {};
  const existing = typeof input.songId === 'string' ? s.songs.find((x) => x.id === input.songId) : undefined;

  if (action === 'delete' || action === 'load') {
    if (!existing) return fail('Unknown songId. get_audio_lab_state lists them.');
    if (action === 'delete') { L.store.musicStudio.removeSong(existing.id); return ok({ deleted: existing.id }); }
    return L.songRuntime.callSong(existing.id) ? ok({ called: existing.id, note: 'It comes up on the next bar.' }) : fail('The song could not be called up.');
  }
  if (action !== 'create' && action !== 'patch') return fail('action must be create, patch, load or delete.');
  if (action === 'patch' && !existing) return fail('Unknown songId. get_audio_lab_state lists them.');

  const errors: string[] = [];
  const patch = checkSong(L, song, errors);
  const voices = song.voices;
  let voiceList: Array<{ file: string; source: string; auto: boolean; level: number }> | undefined;
  if (voices !== undefined) {
    if (!Array.isArray(voices)) errors.push('voices must be a list of visual voice files');
    else {
      const files = new Set(L.scenes.VOICE_SHADERS.map((v) => v.file));
      voiceList = [];
      for (const v of voices) {
        const file = typeof v === 'string' ? v : isObj(v) ? String(v.file ?? '') : '';
        if (!files.has(file)) { errors.push(`no visual voice "${file}" (get_schema("audio-lab") section visual-voices)`); continue; }
        voiceList.push({ file, source: isObj(v) && typeof v.source === 'string' ? v.source : 'all', auto: true, level: isObj(v) && finite(v.level) ? Math.max(0, Math.min(1, v.level)) : 1 });
      }
    }
  }
  if (song.palette !== undefined && !L.palettes.isPaletteId(song.palette)) errors.push(`palette must be one of ${L.palettes.STUDIO_PALETTE_LIST.map((p) => p.id).join(', ')}, auto, key or classic`);
  let sections: Array<{ name: string; row: number; bars: number }> | undefined;
  if (song.sections !== undefined) {
    if (!Array.isArray(song.sections)) errors.push('sections must be a list');
    else {
      sections = [];
      song.sections.forEach((x, i) => {
        if (!isObj(x)) { errors.push(`sections[${i}] must be { name, row, bars }`); return; }
        const row = Number(x.row); const bars = Number(x.bars);
        if (!Number.isInteger(row) || row < 0 || row >= L.session.MAX_SESSION_ROWS) errors.push(`sections[${i}].row must be 0..${L.session.MAX_SESSION_ROWS - 1}`);
        else if (!Number.isInteger(bars) || bars < 1 || bars > 128) errors.push(`sections[${i}].bars must be 1..128`);
        else sections!.push({ name: String(x.name ?? `Part ${i + 1}`).slice(0, 40), row, bars });
      });
    }
  }
  if (errors.length) return fail('The song was not changed.', errors);

  let id = existing?.id;
  if (action === 'create') {
    // A song is the studio as it is now (clips, sounds, key), as Save song makes it.
    const made = L.songRuntime.saveSong(typeof patch.name === 'string' ? patch.name : undefined);
    if (!made) return fail('The song could not be saved (the song list may be full).');
    id = made.id;
  }
  const current = get(L.store.musicStudio).songs.find((x) => x.id === id)!;
  const update: Record<string, unknown> = { ...patch };
  if (voiceList || song.palette !== undefined) {
    update.visuals = {
      ...current.visuals,
      ...(voiceList ? { voices: voiceList } : {}),
      ...(song.palette !== undefined ? { look: { ...(current.visuals.look ?? { mix: 'auto', finish: 'none' }), palette: song.palette } } : {}),
    };
  }
  if (sections) {
    const grid = current.grid ?? { session: get(L.store.musicStudio).session, key: get(L.store.musicStudio).key, sections: [] };
    update.grid = { ...grid, sections };
  }
  if (Object.keys(update).length) L.store.musicStudio.updateSong(id!, update as never);
  const after = get(L.store.musicStudio).songs.find((x) => x.id === id)!;
  return ok({ songId: id, name: after.name, bpm: after.bpm, sections: after.grid?.sections ?? [], voices: after.visuals.voices?.map((v) => v.file) ?? null });
}

// ── edit_audio_lab_track ────────────────────────────────────────────────

async function editTrack(input: Record<string, unknown>): Promise<McpToolResult> {
  const L = await lab();
  const st = L.store.musicStudio;
  const errors: string[] = [];
  const done: string[] = [];
  const s = get(st);

  // Check everything before changing anything.
  const tone = input.tone;
  const toneOn = input.instrument === 'keys' ? 'keys' : 'synth';
  if (tone !== undefined && tone !== null && !L.tones.toneById(String(tone))) errors.push(`no tone "${tone}"`);
  if (input.kit !== undefined && input.kit !== null && !L.kits.kitById(String(input.kit))) errors.push(`no kit "${input.kit}"`);
  if (input.swing !== undefined) { const e = inRange('swing', input.swing, 0, 0.5); if (e) errors.push(e); }

  let clip: ReturnType<typeof L.session.normalizeClip> = null;
  const track = input.track as string | undefined;
  const row = input.row === undefined ? 0 : Number(input.row);
  // clip: null clears the cell.
  const clearClip = input.clip === null && input.pattern === undefined;
  if (clearClip) {
    if (!track || !(L.session.TRACK_IDS as readonly string[]).includes(track)) errors.push(`track must be one of ${L.session.TRACK_IDS.join(', ')}`);
    else if (!Number.isInteger(row) || row < 0 || row >= L.session.MAX_SESSION_ROWS) errors.push(`row must be 0..${L.session.MAX_SESSION_ROWS - 1}`);
  } else if (input.clip !== undefined || input.pattern !== undefined) {
    if (!track || !(L.session.TRACK_IDS as readonly string[]).includes(track)) errors.push(`track must be one of ${L.session.TRACK_IDS.join(', ')}`);
    else if (!Number.isInteger(row) || row < 0 || row >= L.session.MAX_SESSION_ROWS) errors.push(`row must be 0..${L.session.MAX_SESSION_ROWS - 1}`);
    else if (track === 'beats') {
      const p = isObj(input.pattern) ? input.pattern : isObj(input.clip) && isObj(input.clip.pattern) ? input.clip.pattern : null;
      if (!p) errors.push('beats takes pattern: { steps, swing, tracks: { kick: [0..1 per step], … } }');
      else {
        for (const [voice, steps] of Object.entries(isObj(p.tracks) ? p.tracks : {})) {
          if (!Array.isArray(steps) || steps.some((v) => !finite(v) || v < 0 || v > 1)) errors.push(`pattern.tracks.${voice} must be step velocities 0..1`);
        }
        const kit = isObj(input.clip) && typeof input.clip.kit === 'string' ? input.clip.kit : undefined;
        if (kit && !L.kits.kitById(kit)) errors.push(`no kit "${kit}"`);
        clip = L.session.normalizeClip({ kind: 'beat', id: `mcp-${crypto.randomUUID().slice(0, 13)}`, name: String((isObj(input.clip) && input.clip.name) || 'Agent beat'), pattern: L.pattern.normalizePattern(p), ...(kit ? { kit } : {}) });
      }
    } else {
      const c = isObj(input.clip) ? input.clip : null;
      if (!c || !Array.isArray(c.notes)) errors.push(`${track} takes clip: { beats, notes: [{ beat, dur, note, velocity }] }`);
      else {
        const beats = Number(c.beats ?? 4);
        if (!Number.isFinite(beats) || beats < 1 || beats > 256) errors.push('clip.beats must be 1..256');
        c.notes.forEach((n, i) => {
          if (!isObj(n)) { errors.push(`clip.notes[${i}] must be { beat, dur, note, velocity }`); return; }
          for (const [k, lo, hi] of [['beat', 0, beats], ['dur', 0.01, beats], ['note', 0, 127], ['velocity', 0, 1]] as const) {
            const e = inRange(`clip.notes[${i}].${k}`, n[k], lo, hi);
            if (e) errors.push(e);
          }
        });
        if (c.tone !== undefined && !L.tones.toneById(String(c.tone))) errors.push(`no tone "${c.tone}"`);
        clip = L.session.normalizeClip({ kind: 'notes', id: `mcp-${crypto.randomUUID().slice(0, 13)}`, name: String(c.name ?? 'Agent part'), beats, notes: c.notes, key: s.key, instrument: null, ...(c.tone ? { tone: String(c.tone) } : {}) });
      }
    }
    if (!errors.length && !clip) errors.push('the clip could not be read');
  }

  const mixer = isObj(input.mixer) ? input.mixer : null;
  if (mixer) {
    const channels = L.runtime.mixerChannels(s.set) as string[];
    if (!channels.includes(String(mixer.channel))) errors.push(`mixer.channel must be one of ${channels.join(', ')}`);
    if (mixer.level !== undefined) { const e = inRange('mixer.level', mixer.level, 0, 1.5); if (e) errors.push(e); }
    if (mixer.pan !== undefined) { const e = inRange('mixer.pan', mixer.pan, -1, 1); if (e) errors.push(e); }
    for (const [k, v] of Object.entries(isObj(mixer.sends) ? mixer.sends : {})) {
      if (!['reverb', 'echo', 'spring'].includes(k)) errors.push(`mixer.sends.${k}: sends are reverb, echo, spring`);
      else { const e = inRange(`mixer.sends.${k}`, v, 0, 1); if (e) errors.push(e); }
    }
  }
  // A live kit's room, crush and dub echo (0-1), checked with the rest.
  const kitLive = isObj(input.kitLive) ? input.kitLive : null;
  if (kitLive) {
    const kitId = input.kit !== undefined && input.kit !== null ? String(input.kit) : s.drumKit;
    const kit = kitId ? L.kits.kitById(kitId) : null;
    if (!kit?.live) errors.push('kitLive is for live kits (kit.splice, kit.veranda, kit.baffle)');
    for (const k of ['room', 'crush', 'echo']) if (kitLive[k] !== undefined) { const e = inRange(`kitLive.${k}`, kitLive[k], 0, 1); if (e) errors.push(e); }
  }
  if (errors.length) return fail('Nothing was changed.', errors);

  if (tone !== undefined) { st.setTone(toneOn, tone === null ? null : String(tone)); done.push(`${toneOn} tone`); }
  if (input.kit !== undefined) { st.setDrumKit(input.kit === null ? null : String(input.kit)); done.push('kit'); }
  if (kitLive) {
    const kitId = input.kit !== undefined && input.kit !== null ? String(input.kit) : get(st).drumKit;
    if (kitId) { st.setKitLive(kitId, kitLive as never); done.push('kit live sound'); }
  }
  if (input.swing !== undefined) { st.setSwing(input.swing as number); done.push('swing'); }
  if (clearClip && track) { st.setSessionClip(track as never, row, null); done.push(`${track} row ${row} cleared`); }
  if (clip && track) {
    while (L.session.sessionRows(get(st).session) <= row) st.addSessionRow();
    st.setSessionClip(track as never, row, clip);
    done.push(`${track} row ${row}`);
  }
  // Clip and pattern edits are one Audio Lab undo step.
  L.history.closeStep();
  if (mixer) {
    const ch = String(mixer.channel);
    if (mixer.level !== undefined && !ch.startsWith('input')) st.setVolume(ch as never, mixer.level as number);
    const strip: Record<string, unknown> = {};
    if (typeof mixer.mute === 'boolean') strip.mute = mixer.mute;
    if (typeof mixer.solo === 'boolean') strip.solo = mixer.solo;
    if (mixer.pan !== undefined) strip.pan = mixer.pan;
    if (isObj(mixer.sends)) strip.sends = { ...(s.mixer[ch as never] as { sends?: object } | undefined)?.sends, ...mixer.sends };
    if (Object.keys(strip).length) st.setStrip(ch as never, strip as never);
    done.push(`mixer ${ch}`);
  }
  if (!done.length) return fail('Give tone, kit, kitLive, swing, clip/pattern with track (clip null clears it), or mixer.');
  return ok({ changed: done, ...(clip ? { clipId: clip.id } : {}), ...(mixer ? { note: 'Mixer moves are not part of the Audio Lab undo history.' } : {}) });
}

// ── control_audio_lab_live ──────────────────────────────────────────────

async function live(input: Record<string, unknown>): Promise<McpToolResult> {
  const L = await lab();
  const action = String(input.action ?? '');
  switch (action) {
    case 'launch_row': {
      const row = Number(input.row);
      if (!Number.isInteger(row) || row < 0 || row >= L.session.sessionRows(get(L.store.musicStudio).session)) return fail('row must be an existing session row.');
      L.runtime.launchRow(row);
      return ok({ launched: row, note: 'Lands on the next bar when something is playing.' });
    }
    case 'launch_section': {
      const s = get(L.store.musicStudio);
      // Sections launch rows of the song that is up; another song's would play this one's rows.
      if (input.songId !== undefined && input.songId !== s.currentSongId) return fail('That song is not the one up: play_song it first, then launch its sections.');
      const song = s.songs.find((x) => x.id === s.currentSongId);
      const sections = song?.grid?.sections ?? [];
      const i = Number(input.section ?? 0);
      if (!song) return fail('No song: give songId, or call one up first.');
      if (!Number.isInteger(i) || i < 0 || i >= sections.length) return fail(`section must be 0..${Math.max(0, sections.length - 1)}`);
      L.runtime.launchRow(sections[i].row);
      return ok({ song: song.name, section: sections[i].name, row: sections[i].row });
    }
    case 'play_song': {
      const index = Number(input.index ?? 0);
      return L.songRuntime.playSong(Number.isInteger(index) ? index : 0) ? ok({ playing: true }) : fail('Nothing to play: add songs to the set first.');
    }
    case 'set_tempo_key': {
      const out: Record<string, unknown> = {};
      if (input.bpm !== undefined) {
        const e = inRange('bpm', input.bpm, 30, 300);
        if (e) return fail(e);
      }
      let key = null as null | { root: number; scale: string };
      if (input.root !== undefined || input.scale !== undefined) {
        const cur = get(L.store.musicStudio).key;
        const root = input.root === undefined ? cur.root : typeof input.root === 'string' ? L.sets.ROOT_NAMES.indexOf(input.root as never) : Number(input.root);
        const scale = input.scale === undefined ? cur.scale : String(input.scale);
        if (!Number.isInteger(root) || root < 0 || root > 11) return fail(`root must be 0..11 or one of ${L.sets.ROOT_NAMES.join(' ')}`);
        if (!(scale in L.sets.SCALES)) return fail(`scale must be one of ${Object.keys(L.sets.SCALES).join(', ')}`);
        key = { root, scale };
      }
      if (input.bpm !== undefined) { L.tempo.setStudioTempo(input.bpm as number); out.bpm = input.bpm; }
      if (key) { L.store.musicStudio.setKey(key as never); out.key = { root: L.sets.ROOT_NAMES[key.root], scale: key.scale }; }
      return Object.keys(out).length ? ok(out) : fail('Give bpm, root or scale.');
    }
    case 'build_drop': {
      const what = String(input.phase ?? 'start');
      if (input.style !== undefined || input.bars !== undefined) {
        if (input.style !== undefined && !L.build.BUILD_STYLES.includes(input.style as never)) return fail(`style must be ${L.build.BUILD_STYLES.join(', ')}`);
        if (input.bars !== undefined && !L.build.BUILD_LENGTHS.includes(input.bars as never)) return fail(`bars must be ${L.build.BUILD_LENGTHS.join(', ')}`);
        L.store.musicStudio.setBuild({ ...(input.style !== undefined ? { style: input.style } : {}), ...(input.bars !== undefined ? { bars: input.bars } : {}) } as never);
      }
      if (what === 'start') L.runtime.startBuild();
      else if (what === 'drop') L.runtime.dropNow();
      else if (what === 'cancel') L.runtime.cancelBuild();
      else return fail('phase must be start, drop or cancel.');
      return ok({ build: what, state: get(L.runtime.buildState) });
    }
    case 'drop_fx': {
      const ids = L.dropFx.DROP_FX.map((d: { id: string }) => d.id);
      if (input.fx !== undefined && !ids.includes(String(input.fx))) return fail(`fx must be one of ${ids.join(', ')}`);
      if (input.amount !== undefined) { const e = inRange('amount', input.amount, 0, 1); if (e) return fail(e); }
      L.store.musicStudio.setBuild({ ...(input.fx !== undefined ? { dropFx: input.fx } : {}), ...(input.amount !== undefined ? { dropFxAmount: input.amount } : {}) } as never);
      return ok({ dropFx: get(L.store.musicStudio).build });
    }
    case 'hold': {
      if (input.throw !== undefined) L.runtime.setThrow(input.throw === true);
      if (input.drop !== undefined) L.runtime.setDrop(input.drop === true);
      return ok({ throw: input.throw === true, drop: input.drop === true });
    }
    case 'sound_morph':
      return notInThisBuild('sound-morph');
    case 'loop_station': {
      const i = Number(input.track ?? 0);
      const count = get(L.loops.loopStationView).tracks.length;
      if (!Number.isInteger(i) || i < 0 || i >= count) return fail(`track must be 0..${count - 1}`);
      const cmd = String(input.command ?? 'press');
      if (cmd === 'press' || cmd === 'record' || cmd === 'overdub') L.loops.pressLoopTrack(i);
      else if (cmd === 'play') L.loops.startLoopTrack(i);
      else if (cmd === 'stop') L.loops.stopLoopTrack(i);
      else if (cmd === 'clear') L.loops.clearLoopTrack(i);
      else if (cmd === 'stop_all') L.loops.stopAllLoopTracks();
      else if (cmd === 'play_all') L.loops.startAllLoopTracks();
      else return fail('command must be press, record, overdub, play, stop, clear, play_all or stop_all.');
      return ok({ track: i, command: cmd, now: get(L.loops.loopStationView).tracks[i]?.phase });
    }
    case 'play_all':
      L.runtime.playAll();
      return ok({ playing: true });
    case 'stop_all':
      L.runtime.stopAll();
      return ok({ stopped: true });
    case 'live_mode': {
      const { setLiveMode } = await import('../../music/audioLabActions');
      const r = setLiveMode(String(input.mode ?? '') as never);
      return r.ok ? ok({ liveMode: input.mode }) : fail(r.error);
    }
    case 'link_audio_publish': {
      const { publishAudioLab } = await import('../../music/audioLabActions');
      const on = input.on !== false;
      const r = await publishAudioLab(on, typeof input.name === 'string' ? input.name.slice(0, 64) : undefined);
      return r.ok ? ok({ publishing: on }) : fail(r.error);
    }
    default:
      return fail('action must be launch_row, launch_section, play_song, set_tempo_key, build_drop, drop_fx, hold, sound_morph, loop_station, play_all, stop_all or link_audio_publish.');
  }
}

// ── patch_audio_lab_cables ──────────────────────────────────────────────

const TARGET_PATTERNS = [
  /^fx:in$/, /^dest:layer:\d+$/, /^dest:voice\.\d+\.level$/, /^dest:macro:[\w-]+$/, /^dest:mix\.[\w]+\.pan$/,
  /^dest:mix\.[\w]+\.send\.(reverb|echo|spring)$/, /^dest:dropfx\.amount$/, /^dest:analog\.(cutoff|pitch|amp)$/,
];

async function cables(input: Record<string, unknown>): Promise<McpToolResult> {
  const L = await lab();
  const st = L.store.musicStudio;
  const s = get(st);
  const list = s.cables[s.set] ?? [];
  const action = String(input.action ?? '');
  const shape = (raw: unknown, errors: string[]) => {
    const c = isObj(raw) ? raw : {};
    const out: Record<string, unknown> = {};
    if (c.amount !== undefined) { const e = inRange('amount', c.amount, -1, 1); if (e) errors.push(e); else out.amount = c.amount; }
    for (const k of ['attack', 'release'] as const) if (c[k] !== undefined) { const e = inRange(k, c[k], 0, 10); if (e) errors.push(e); else out[k] = c[k]; }
    if (c.mode !== undefined) { if (c.mode !== 'env' && c.mode !== 'trig') errors.push('mode must be env or trig'); else out.mode = c.mode; }
    return out;
  };
  switch (action) {
    case 'list':
      return ok({ set: s.set, cables: list });
    case 'add': {
      const c = isObj(input.cable) ? input.cable : {};
      const from = String(c.from ?? '');
      const to = String(c.to ?? '');
      const errors: string[] = [];
      const sources = [...L.sets.controlSources(s.set), ...(L.sets.AUDIO_SOURCES[s.set] ?? []).map((i: string) => `audio:${i}`)];
      if (!sources.includes(from)) errors.push(`from must be one of this set's outputs: ${sources.join(', ')}`);
      if (!TARGET_PATTERNS.some((re) => re.test(to))) errors.push('to is not a cable input (get_schema("audio-lab") section cables)');
      if (!errors.length && !L.sets.canConnect(from, to)) errors.push('an audio output goes to fx:in, a control output to a dest: input');
      const sh = shape(c, errors);
      if (errors.length) return fail('No cable was added.', errors);
      const id = `mcp-${crypto.randomUUID().slice(0, 13)}`;
      st.connectCable({ id, from, to, ...sh } as never);
      L.history.closeStep();
      const added = (get(st).cables[s.set] ?? []).find((x) => x.from === from && x.to === to);
      return added ? ok({ cable: added, note: 'Remove it with action remove; cables are not part of the Audio Lab undo history.' }) : fail('The cable was not added (that input may take only one cable).');
    }
    case 'update': {
      const cable = list.find((x) => x.id === input.cableId);
      if (!cable) return fail('Unknown cableId. Use action list.');
      const errors: string[] = [];
      const sh = shape(input.cable, errors);
      if (errors.length) return fail('The cable was not changed.', errors);
      st.shapeCable(cable.id, { ...cable, ...sh } as never);
      L.history.closeStep();
      return ok({ cable: (get(st).cables[s.set] ?? []).find((x) => x.id === cable.id) });
    }
    case 'remove': {
      const cable = list.find((x) => x.id === input.cableId);
      if (!cable) return fail('Unknown cableId. Use action list.');
      st.disconnectCable(cable.id);
      L.history.closeStep();
      return ok({ removed: cable.id });
    }
    default:
      return fail('action must be list, add, update or remove.');
  }
}

/** Undo or redo in the Audio Lab's own history (clips, patterns, cables). */
export async function audioLabHistoryAction(action: 'undo' | 'redo' | 'status'): Promise<McpToolResult> {
  if (!addonUsable('addon.audio-lab')) return fail(LOCKED);
  const h = await import('../../music/audioLabHistory');
  h.startAudioLabHistory();
  if (action === 'status') return ok({ scope: 'audio-lab', ...get(h.audioLabHistory) });
  const moved = action === 'undo' ? h.undoAudioLab() : h.redoAudioLab();
  return moved ? ok({ scope: 'audio-lab', [action === 'undo' ? 'undone' : 'redone']: 1, ...get(h.audioLabHistory) }) : fail(`Nothing to ${action} in Audio Lab.`);
}

export function isAudioLabTool(name: string): boolean {
  return (AUDIO_LAB_TOOL_NAMES as readonly string[]).includes(name);
}

export async function executeAudioLabTool(name: string, input: Record<string, unknown>): Promise<McpToolResult> {
  if (!addonUsable('addon.audio-lab')) return fail(LOCKED);
  switch (name) {
    case 'get_audio_lab_state': return state(input);
    case 'author_audio_lab_song': return authorSong(input);
    case 'edit_audio_lab_track': return editTrack(input);
    case 'control_audio_lab_live': return live(input);
    case 'patch_audio_lab_cables': return cables(input);
    default: return fail(`Unknown tool: ${name}`);
  }
}
