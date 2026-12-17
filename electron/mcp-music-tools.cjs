'use strict';

/**
 * Schemas for the Audio Lab and Ableton Live tools (handlers in
 * src/lib/mcp/tools/audioLabMcp.ts and abletonMcp.ts). Catalogs and the
 * song contract load through get_schema domains "audio-lab" and "ableton".
 */

const MUSIC_TOOLS = [
  {
    name: 'get_audio_lab_state',
    description:
      'The Audio Lab as it is now: set, key, tempo, sounds, songs and set lists, the session grid of clips, mixer, '
      + 'cables, build/drop and Loop Station. includePatterns adds every clip\'s notes and steps. Audio Lab must be unlocked.',
    inputSchema: { type: 'object', properties: { includePatterns: { type: 'boolean' } } },
  },
  {
    name: 'author_audio_lab_song',
    description:
      'Songs in the Audio Lab set: create (the studio as it is now, plus bpm, sections, visual voices and palette), '
      + 'patch, load (comes up on the next bar) or delete. Build the clips first with edit_audio_lab_track. '
      + 'See get_schema("audio-lab").',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'patch', 'load', 'delete'] },
        songId: { type: 'string' },
        song: { type: 'object', description: '{ name, bpm 20..300 | null, notes?, sections?: [{ name, row, bars }], voices?: [visual voice file], palette? }' },
      },
      required: ['action'],
    },
  },
  {
    name: 'edit_audio_lab_track',
    description:
      'Change one part of the Audio Lab: a clip on a session track and row (notes on bass/lead/chords/texture, a '
      + 'drum pattern on beats), the synth or keys tone, the drum kit, swing, or a mixer channel (level, mute, '
      + 'solo, pan, reverb/echo/spring sends). Values are range-checked; clip edits are one Audio Lab undo step.',
    inputSchema: {
      type: 'object',
      properties: {
        track: { type: 'string', enum: ['beats', 'bass', 'lead', 'chords', 'texture'] },
        row: { type: 'integer' },
        clip: { type: ['object', 'null'], description: 'null clears the cell. notes: { name?, beats, notes: [{ beat, dur, note, velocity }], tone? }; beats: { name?, pattern, kit? }' },
        pattern: { type: 'object', description: 'beats: { steps, swing, tracks: { kick: [0..1 per step], … } }' },
        tone: { type: ['string', 'null'] },
        instrument: { type: 'string', enum: ['synth', 'keys'], description: 'Which instrument tone sets (default synth).' },
        kit: { type: ['string', 'null'] },
        kitLive: { type: 'object', description: 'A live kit\'s { room, crush, echo }, each 0..1 (the set\'s kit, or kit).' },
        swing: { type: 'number', description: '0..0.5' },
        mixer: { type: 'object', description: '{ channel, level?, mute?, solo?, pan?, sends?: { reverb, echo, spring } }' },
      },
    },
  },
  {
    name: 'control_audio_lab_live',
    description:
      'Play the Audio Lab on the grid: launch a row or a song section (next bar), play a song, set tempo and key, '
      + 'build and drop, drop FX, Throw/Drop holds, the Loop Station (press, play, stop, clear) and play/stop all.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['launch_row', 'launch_section', 'play_song', 'set_tempo_key', 'build_drop', 'drop_fx', 'hold', 'sound_morph',
            'loop_station', 'play_all', 'stop_all', 'link_audio_publish', 'live_mode'],
        },
        row: { type: 'integer' }, songId: { type: 'string' }, section: { type: 'integer' }, index: { type: 'integer' },
        bpm: { type: 'number' }, root: { type: ['string', 'integer'] }, scale: { type: 'string' },
        phase: { type: 'string', enum: ['start', 'drop', 'cancel'] }, style: { type: 'string' }, bars: { type: 'integer' },
        fx: { type: 'string' }, amount: { type: 'number' },
        throw: { type: 'boolean' }, drop: { type: 'boolean' },
        track: { type: 'integer' }, command: { type: 'string' },
        mode: { type: 'string', enum: ['standalone', 'hybrid', 'follow'], description: 'live_mode: Audio Lab on its own, alongside Ableton Live, or following Live.' },
        on: { type: 'boolean', description: 'link_audio_publish: publish (default) or stop publishing.' }, name: { type: 'string', description: 'link_audio_publish: the channel name Live sees.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'patch_audio_lab_cables',
    description:
      'The Audio Lab patch bay: list, add, update or remove control cables, from drum hits, envelopes, LFOs or pads '
      + 'to deck layers, visual voices, macros, mixer pan and sends, or drop FX. Remove a cable to take it back.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'update', 'remove'] },
        cableId: { type: 'string' },
        cable: { type: 'object', description: '{ from, to, amount -1..1, attack s, release s, mode env|trig }' },
      },
      required: ['action'],
    },
  },
  {
    name: 'get_ableton_state',
    description:
      'Ableton Live through the Ghost Arcade control surface: connection, transport, scenes, tracks and clips, '
      + 'locators, Link (tempo, peers) and, on request, devices, Loopers and Link Audio channels.',
    inputSchema: {
      type: 'object',
      properties: {
        includeDevices: { type: 'boolean' }, includeLoopers: { type: 'boolean' }, includeLinkAudio: { type: 'boolean' },
      },
    },
  },
  {
    name: 'control_ableton_live',
    description:
      'Drive Live: play/stop, launch scenes and clips, stop tracks, crossfader, jump, device parameters, Looper '
      + 'commands, arm a track for a played instrument, build tracks and scenes (setup_set) and place locators.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['play', 'stop', 'stop_all_clips', 'launch_scene', 'launch_clip', 'stop_track', 'set_crossfader', 'jump',
            'request_devices', 'set_param', 'looper_cmd', 'play_track', 'setup_set', 'set_locators'],
        },
        scene: { type: 'integer' }, track: { type: 'integer' }, slot: { type: 'integer' }, quantize: { type: 'number' },
        value: { type: 'number' }, beat: { type: 'number' }, device: { type: 'integer' }, param: { type: ['integer', 'string'] },
        path: { type: 'string' }, command: { type: 'string' }, input: { type: 'string' },
        plan: { type: 'object' }, locators: { type: 'array', items: { type: 'object' } },
      },
      required: ['action'],
    },
  },
  {
    name: 'link_ableton_visuals',
    description:
      'Tie Live to the visuals: scenes, clips and locators to VJ columns, clips, snapshots, Stage presets, controls '
      + 'or Timeline phrases; MIDI score tracks and lanes; track meters and device params to controls; and which '
      + 'Live track plays which Audio Lab visual voice role.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add_link', 'remove_link', 'set_score_track', 'set_score_lane', 'add_signal', 'remove_signal', 'set_studio_role'] },
        source: { type: 'object' }, visual: { type: ['object', 'null'] }, linkId: { type: 'string' },
        trackName: { type: 'string' }, on: { type: 'boolean' }, pitch: { type: 'integer' },
        signalSource: { type: 'object' }, target: { type: 'object' }, signalId: { type: 'string' },
        role: { type: ['string', 'null'] },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_link_audio',
    description:
      'Link Audio (Live 12.1+): enable or disable it, list the channels in the session, listen to one '
      + '(monitor false: meter only), route one into the visual analyzer or an Audio Lab band input (its monitor '
      + 'off), and publish or unpublish the Audio Lab mix as a channel.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['enable', 'disable', 'list_channels', 'route_input', 'publish_output', 'unpublish_output'] },
        channelId: { type: 'string' },
        destination: { type: 'string', enum: ['monitor', 'visual-analyzer', 'audio-lab-band'] },
        bandInput: { type: 'integer', description: 'audio-lab-band: the band input, from 0 (default 0).' },
        monitor: { type: 'boolean', description: 'monitor: play it here too (default true).' },
        name: { type: 'string', description: 'publish_output: the channel name Live sees.' },
      },
      required: ['action'],
    },
  },
];

module.exports = { MUSIC_TOOLS };
