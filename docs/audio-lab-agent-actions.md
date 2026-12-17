# Audio Lab, Ableton Live, Link Audio and Show Pad: actions for tools

Typed functions for anything that drives these features from outside the panels
(agent tools, scripts, tests). They validate their input, go through the same
stores the panels use (undo, saving and the visuals behave the same) and return
`{ ok: true, value? }` or `{ ok: false, error }` instead of throwing.

## `src/lib/music/audioLabActions.ts`

| Function | Does |
|---|---|
| `getAudioLabState(): AudioLabSummary` | Set, key, Live mode, drum kit and live-kit settings, songs with sections, session clip names, cables, Link Audio channels, Live (connected, transport, scenes, tracks, Loopers with state). |
| `setSongSections(songId, sections: {name,row,bars}[])` | A song's arrangement. |
| `setSessionClip(track, row, clip \| null)` | Put or clear a clip (`normalizeClip` shape; beat clips may carry `kit`). |
| `setDrumKit(kitId \| null, live?: {room?,crush?,echo?} \| null)` | The set's kit; Room, Crush and Dub echo (0-1) on live kits (`kit.splice`, `kit.veranda`, `kit.baffle`); `null` puts the kit's own back. |
| `connectCable(from, to, shape?)` / `disconnectCable(id)` | Patch-bay cables in the current set. |
| `loopStation(action: 'press'\|'stop'\|'clear'\|'start-all'\|'stop-all', track?)` | The Loop Station (tracks 0-5). |
| `setLinkAudio(on)` | Link Audio on (enables Ableton Link first) or off. |
| `publishAudioLab(on, name?)` | Publish Audio Lab's master as a Link Audio channel. |
| `routeLinkAudioChannel(channelId, { visuals: true } \| { bandInput })` | A Link Audio channel as the visuals' audio input or a band input. |
| `setLiveMode('standalone'\|'hybrid'\|'follow')` | How Audio Lab plays with Live. |
| `controlLive({do:'play'\|'stop'} \| {do:'scene',index} \| {do:'clip',track,slot} \| {do:'stop-track',track} \| {do:'looper',path,command})` | Live over the bridge. |
| `setLiveLocators([{name, beat}])` | Create or move arrangement locators by name. |

Lower level, already there: `musicStudio.*` (`musicStudioStore.ts`), `abletonBridge.*`
(`ableton/abletonBridge.ts`, including `setupSet`, `setLocators`, `looperCommand`,
`lanStatus`, `setLan`, `exportLanScript`), `linkAudio.*` and `openLinkAudioInput` /
`openLinkAudioOutput` / `acquireLinkAudioInput` (`sync/linkAudio.ts`),
`linkAudioPublish` (`music/linkAudioPublishApp.ts`), `playSong`, `callSong`,
`nextSong` (`music/songRuntime.ts`), and `midiRouter.dispatchPath(path, value)` for
any control path.

Stem onsets: `onset:kick|snare|hat|bass|vocal` on the signal bus;
`setOnsetSource({kind:'input'|'master'} | {kind:'band',index} | {kind:'link',id})`
(`audio/stemOnsetRuntime.ts`).

## Show Pad: `src/lib/showpad/showPadStore.ts`

| Function | Does |
|---|---|
| `writeShowPad(layout) → { id, problems }` | Write a whole layout (replaces the pad with its id or adds it); `problems` lists what was dropped and why. |
| `createShowPad(layout?) → id` | A new pad (the gig cockpit when no layout is given). |
| `addPadItem(padId, item) → { id, problems }`, `updatePadItem(padId, itemId, patch)`, `removePadItem`, `renameShowPad`, `deleteShowPad` | Edit. |
| `openShowPad(songId?)`, `padForSong(songId)` | Show one. |
| `pressPadItem`, `setPadValue`, `setPadXY` | Play its controls. |

Layout format (`showpad/showPad.ts`): `{ name, columns ≤16, rows ≤12, songId?, items }`,
each item `{ kind, x, y, w, h, label, color }` plus its binding:
`button`/`pad`/`fader`/`knob` → `path` (a control path: `studio:<id>`,
`vj:…`, `show:go`…); `xy` → `pathX`, `pathY`; `meter` → `signal` (`onset:kick`,
`audio:level`, `cv:…`); `section-bar` → `source: 'song' | 'live-scenes'`.

## iPad mirror messages: `src/lib/showpad/showPadMirror.ts`

JSON frames on the Desktop Link connection, `t` starting `showpad.`, each with
`v` (1) and a rising sequence `n`. Desktop → iPad: `showpad.layout`,
`showpad.state` (only what changed), `showpad.close`. iPad → desktop:
`showpad.hello`, `showpad.press {id, down}`, `showpad.value {id, value}`,
`showpad.xy {id, x, y}`, `showpad.section {id, index}`. The iPad names items by
id only; `parseFromIpad` refuses anything not on the pad or of the wrong kind.
