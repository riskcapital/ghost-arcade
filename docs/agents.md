# Agents driving Ghost Arcade

`docs/mcp.md` covers connecting an AI client and the five core tools. This
page is about **autonomous** agents, programs that run Ghost Arcade for hours
with nobody approving each change. A gallery installation that runs all day
is the example.

The core tools were written for a person's assistant working the VJ decks.
An agent that owns one sculpture needs more than that:

- It has to address that sculpture's layer by id, not "the selected layer".
- It has to know which inputs the shader there has, and their ranges.
- It has to put new content on the layer, set colours, run its LED strip, and
  read what the room's sensors say.
- It needs all of that to keep working when the app restarts without anyone
  there.

## The endpoint file

The bearer token is regenerated every time the MCP server starts. While the
server runs, Ghost Arcade writes the URL and token to `mcp-endpoint.json` in
its user-data folder, and removes the file when the server stops:

| OS | Path |
| --- | --- |
| Windows | `%APPDATA%\Ghost Arcade Pro\mcp-endpoint.json` |
| macOS | `~/Library/Application Support/Ghost Arcade Pro/mcp-endpoint.json` |
| Linux | `~/.config/Ghost Arcade Pro/mcp-endpoint.json` |

```json
{ "url": "http://127.0.0.1:7420/", "token": "…", "pid": 1234, "startedAt": "…" }
```

The folder is named after the product name. A development run started with
`GA_USER_DATA_DIR` set writes the file into that folder instead.

On macOS and Linux the file can only be read by your user (mode 0600). It
gives nothing that a program running as your user could not already reach,
and the server still accepts connections only from this machine. MCP is still
**off until you turn it on** (Settings → OSC → AI control). Once it is on, it
stays on across restarts, and the file is rewritten with each new token.

## Agent tools

| Tool | Does |
| --- | --- |
| `list_surfaces` | Every mapping layer, with its id, name, opacity and what it plays. For a shader, each input with its range, its choices and its current value. Also every LED controller and LED effect. |
| `list_content` | The curated catalog that Auto show uses, tagged by energy tier (calm, groove, drive, peak), mood (dark, warm, cool, acid, mono), texture and render cost. Also the LED patterns agents may use. `all: true` adds the whole ISF library. |
| `set_layer` | Change one layer by id: `opacity`, `visible`, and shader `values`. Numbers are clamped to the input's range, `long` inputs snap to their allowed values, and colours can be given as `[r,g,b(,a)]` (0..1) or `"#rrggbb"`. Unknown inputs are reported back, not applied. `glideSeconds` eases opacity and values there instead of jumping; each input glides on its own, and lets go when a person moves it. |
| `cast_content` | Put a shader on a layer: a catalog id plus an optional mood, or an ISF file name. Optional starting values and opacity. Returns the new inputs. Only layers marked `castable` in `list_surfaces`. |
| `set_led` | One controller's brightness (capped at **0.85**), its source (`picture`, `fx` or `auto`), and one agent-owned effect on it: pattern, colours, speed and amount. |
| `get_signals` | Read live 0..1 signals: `audio:*`, `sensor:kinect.*`, `sensor:cam.*`, `data:<feed>.<field>`. With no names, it lists what is available. Sensors start polling when they are first read. |
| `ensure_feed` | Register a DataHub WebSocket feed from a program on this machine, so its values arrive as `data:<id>.<field>` signals with slew smoothing. Loopback URLs only. |
| `play_audio_lab` | Play Audio Lab: design and fire a dub shot (sound, echo, repeat time, feedback, pitch, tone), throw a recording from this machine (`voiceUrl`, for example an agent's spoken line) into a dub echo, or play a note in the studio key. `stop` silences it all. Agents have eight echo slots of their own, so saved pads never change, and every note lets go by itself. Audio Lab must be unlocked. |

`set_control` also takes an optional `layerId`, which aims a `map:…` path at
that layer instead of the selected one.

### Safety rules that are not negotiable from the client side

- **No strobing LED patterns.** `strobe`, `random-blink`, `lightning`,
  `random-blackout`, `signal-burst`, `packet-drop`, `scan-tear`,
  `noise-blocks`, `beat-pulse`, `bass-hits` and `hi-hat-sparkle` are refused.
  Full-field flashing faster than about 3 Hz is a photosensitive-seizure risk,
  and an agent cannot see the room.
- **No strobe shaders.** `STAGE-Strobe`, `DM-Strobe` and `StrobeFlash` are
  not listed and cannot be cast. Other shaders can still be bright and fast:
  curate what your agents may use.
- **Changes are spaced out.** Two changes to the same layer or strip are at
  least 0.4 s apart; a later one waits its turn. Put everything that belongs
  together in one call. `set_control` is not paced.
- **LED brightness ceiling.** Agents cannot set LED brightness above 0.85.
- **You come first.** Each controller gets one agent effect, and several
  controllers play theirs at the same time. An LED FX you latch, your
  auto-play sequence and the Timeline's LED rows play instead of it wherever
  they reach, and the agent's comes back after.
- **Agent effects stay out of the automatic sequence.** The effect has the id
  `agent-fx-<controllerId>`. You can turn it off or delete it in the LED
  panel like any other effect.
- **Loopback feeds only.** `ensure_feed` accepts only `ws://` URLs on this
  machine, and only changes feeds an agent made. Your own feeds cannot be
  replaced, and feeds you switched off stay off.

The same rules do not limit a person at the controls. Blackout, master
opacity and every panel work exactly as before.

## Pre-mapping the room

The intended split is that **you map, the agents perform**.

1. **Make one mapping layer per surface** (sculpture, wall, floor) and name
   it. The agent service is configured with those layer ids or names.
2. **Add the LED controllers** in the LED panel as usual. Agents address them
   by id.
3. **Route continuous values.** When the agent service starts, it calls
   `ensure_feed`, and its values appear as `data:agents.<field>` signals. In
   any panel, use **Modulate from…** (the signal bus) on a parameter and pick
   one of those signals. The bus and the feed both smooth the value, so it
   glides instead of stepping.
4. **Curate.** Agents cast only what is in their repertoire, which the agent
   service builds from `list_content`. Remove a catalog entry from the agent
   service's config and it is gone from their options.
