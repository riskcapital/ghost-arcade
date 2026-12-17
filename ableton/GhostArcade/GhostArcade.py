# Ghost Arcade control surface.
#
# Reports the Live set (tracks, scenes, clip names and colours, locators)
# and every clip and scene launch to Ghost Arcade as JSON over UDP on this
# machine, so visuals can be linked to the set by name and fire on the same
# bar. On request it also streams device knobs, track levels and the notes
# of visual score tracks.
#
# Ghost Arcade listens on 127.0.0.1:11050; this script listens on
# 127.0.0.1:11051 for requests (resync, launch, transport, what to watch).
#
# LAN mode (Live and Ghost Arcade on two computers): a config.json beside
# this file, written by Ghost Arcade's Export LAN Remote Script, gives the
# Ghost Arcade computer's address and a shared key. Every datagram is then
# signed (lan.py), and anything from another computer without a good
# signature is dropped. Without config.json nothing changes: loopback only.
#
# Works with Live 10 (Python 2.7) through Live 12 (Python 3.11).
#
# Protocol 6 adds, for the Timeline: set_locators (create or move
# arrangement locators by name, never deleting one) and a launch quantise
# per scene launch (fire_scene with "q"). Older scripts ignore both.
#
# Protocol 7 adds play_track (a MIDI track made ready for Audio Lab's
# keyboard). Protocol 8 adds Live's Looper devices: scan_loopers finds every
# Looper on tracks, return tracks and the master, inside racks too, and
# reports its parameters and every change to them; looper_cmd presses its
# buttons (record, play, overdub, stop, clear, undo, half and double length
# and speed, reverse); set_param moves any device parameter. "devices" also
# reports each device's class name.

import errno
import json
import os
import socket
import time

import Live

try:
    from . import lan
except ImportError:
    # Loaded as a lone file (a test harness): lan.py sits beside it.
    import sys as _sys
    _sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import lan

try:
    from _Framework.ControlSurface import ControlSurface
except ImportError:
    from ableton.v2.control_surface import ControlSurface

APP_ADDRESS = ("127.0.0.1", 11050)
SCRIPT_ADDRESS = ("127.0.0.1", 11051)
PROTOCOL = 8
NAME_LIMIT = 64
# update_display runs roughly ten times a second.
HEARTBEAT_TICKS = 10
SCENE_TICKS = 5
# Tracks compared for changes each tick, round-robin, so a big set never
# stalls Live's UI thread.
TRACKS_PER_TICK = 4
# Track levels go out at most this often per track (seconds).
LEVEL_INTERVAL = 0.02
# A clip fired with a start position is jumped there once it plays; a
# request still waiting after this long (seconds) is dropped.
JUMP_TIMEOUT = 8.0
# Notes beyond this many per clip are left out of a score.
NOTE_LIMIT = 512
# Every datagram stays under this size: macOS drops UDP sends over 9216
# bytes by default.
CHUNK_BYTES = 8000
# Signed datagrams are longer (the message is quoted inside), and across a
# network one that fits a single Ethernet frame (1500 bytes) is never split
# into IP fragments, which Wi-Fi loses: much smaller chunks.
LAN_CHUNK_BYTES = 1000
# A port that was busy is tried again this often (update_display ticks).
REBIND_TICKS = 30
# Windows reports an earlier send to a closed port as a reset on recvfrom.
RESET_ERRORS = (errno.ECONNRESET, 10054)
# Live's Looper: its class name, and its State parameter's values.
LOOPER_CLASS = "Looper"
LOOPER_STATES = {"stop": 0, "record": 1, "play": 2, "overdub": 3}
# Looper buttons Live 12 can press itself (LooperDevice functions). On an
# older Live, record/play/overdub/stop move the State parameter instead and
# reverse flips the Reverse parameter; the others need Live 12.
LOOPER_METHODS = {
    "record": "record", "play": "play", "overdub": "overdub", "stop": "stop",
    "clear": "clear", "undo": "undo",
    "half": "half_length", "double": "double_length",
    "half_length": "half_length", "double_length": "double_length",
    "half_speed": "half_speed", "double_speed": "double_speed",
}
# Racks nest; a Looper deeper than this is not looked for.
RACK_DEPTH = 4


def _name(value):
    return (value or "")[:NAME_LIMIT]


def _key(value):
    """A port name to compare: lower case, letters and digits only."""
    return "".join(c for c in (value or "").lower() if c.isalnum())


def _dumps(value):
    return json.dumps(value, separators=(",", ":"))


def _normalized(parameter):
    span = parameter.max - parameter.min
    return (parameter.value - parameter.min) / span if span else 0.0


def _chunks(items):
    """Split items into runs whose JSON stays under CHUNK_BYTES."""
    chunk, size = [], 0
    for item in items:
        length = len(_dumps(item)) + 1
        if chunk and size + length > CHUNK_BYTES:
            yield chunk
            chunk, size = [], 0
        chunk.append(item)
        size += length
    yield chunk


def _clip_notes(clip):
    """The clip's loop as [pitch, start, duration, velocity], start from the loop start."""
    start = clip.loop_start
    span = clip.loop_end - clip.loop_start
    notes = []
    if hasattr(clip, "get_notes_extended"):
        for note in clip.get_notes_extended(0, 128, start, span):
            if not note.mute:
                notes.append([note.pitch, note.start_time - start, note.duration, int(note.velocity)])
    else:
        for pitch, at, duration, velocity, mute in clip.get_notes(start, 0, span, 128):
            if not mute:
                notes.append([pitch, at - start, duration, int(velocity)])
    notes.sort(key=lambda note: note[1])
    return notes[:NOTE_LIMIT]


def _level(track):
    """Live's current level; output_meter_level holds its peak for a second."""
    try:
        return max(track.output_meter_left, track.output_meter_right)
    except AttributeError:
        return track.output_meter_level


class GhostArcade(ControlSurface):

    def __init__(self, c_instance):
        ControlSurface.__init__(self, c_instance)
        self._socket = None
        self._send_failed = False
        self._ticks = 0
        # LAN mode, from config.json beside this file (None: loopback only).
        self._lan = lan.load_config(os.path.dirname(os.path.abspath(__file__)))
        self._replay = lan.ReplayGuard()
        self._rejected = 0
        if self._lan is not None:
            global CHUNK_BYTES
            CHUNK_BYTES = LAN_CHUNK_BYTES
            # The code Ghost Arcade's Settings shows: the same on both means the same key.
            self._log("Ghost Arcade LAN: sending to %s, pairing code %s" % (self._lan["app_host"], self._lan.get("pairing_code") or "?"))
        self._scene_signature = None
        self._track_signatures = {}
        self._scan = 0
        self._revision = 0
        self._listeners = []
        self._watchers = []
        self._watch = {"params": [], "levels": [], "score": []}
        self._level_sent = {}
        self._level_pending = {}
        # Score clip notes, read once and refreshed when Live reports a
        # change: (track, slot) -> (clip, fingerprint, notes), and the
        # listener.
        self._notes_cache = {}
        self._note_listeners = {}
        self._rebuild = True
        # Clips fired from a Timeline block part way through: jumped to
        # their place once Live has started them.
        self._pending_jumps = []
        # Live's Loopers (protocol 8): reported once the app asks, then kept
        # up to date. path -> device, and the listeners on them.
        self._loopers_wanted = False
        self._loopers_dirty = False
        self._loopers = {}
        self._looper_listeners = []
        self._song = Live.Application.get_application().get_document()
        self._open_socket()
        self._song.add_tracks_listener(self._structure_changed)
        self._song.add_scenes_listener(self._structure_changed)
        self._song.add_cue_points_listener(self._structure_changed)
        # Transport and tempo changes go out at once so Ghost Arcade's
        # song position never runs on a stale tempo.
        self._song.add_is_playing_listener(self._send_hello)
        self._song.add_tempo_listener(self._send_hello)
        self._crossfader().add_value_listener(self._send_crossfader)
        self._notify("Ghost Arcade connected")

    # Live lifecycle

    def disconnect(self):
        self._send({"t": "bye"})
        self._remove_listeners()
        self._remove_watchers()
        self._remove_listeners(self._looper_listeners)
        self._forget_notes()
        for remove, callback in (
            (self._song.remove_tracks_listener, self._structure_changed),
            (self._song.remove_scenes_listener, self._structure_changed),
            (self._song.remove_cue_points_listener, self._structure_changed),
            (self._song.remove_is_playing_listener, self._send_hello),
            (self._song.remove_tempo_listener, self._send_hello),
            (self._crossfader().remove_value_listener, self._send_crossfader),
        ):
            try:
                remove(callback)
            except Exception:
                pass
        if self._socket is not None:
            self._socket.close()
            self._socket = None
        ControlSurface.disconnect(self)

    def update_display(self):
        ControlSurface.update_display(self)
        if self._socket is None and self._ticks % REBIND_TICKS == 0:
            # The port was busy (another copy of the script, or Live still
            # closing the last set): try again.
            self._open_socket(quiet=True)
        self._receive()
        if self._rebuild:
            self._rebuild = False
            # Track and slot indices may have moved.
            self._forget_notes()
            self._add_listeners()
            self._apply_watch()
            self._send_structure(force=True)
            if self._loopers_wanted:
                self._loopers_dirty = True
        if self._loopers_dirty:
            self._loopers_dirty = False
            self._send_loopers()
        self._ticks += 1
        if self._song.is_playing:
            # The song position, so jumps and loop wraps reach Ghost
            # Arcade within a tick.
            self._send({"t": "pos", "beat": self._song.current_song_time})
        if self._ticks % SCENE_TICKS == 0:
            self._send_scenes()
        self._scan_tracks()
        if self._pending_jumps:
            self._run_jumps()
        if self._ticks % HEARTBEAT_TICKS == 0:
            self._send_hello()
        self._flush_levels()

    # Transport

    def _app_address(self):
        if self._lan is not None:
            return (self._lan["app_host"], self._lan["app_port"])
        return APP_ADDRESS

    def _bind_address(self):
        if self._lan is not None:
            return (self._lan["bind_host"], self._lan["script_port"])
        return SCRIPT_ADDRESS

    def _open_socket(self, quiet=False):
        address = self._bind_address()
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 1 << 16)
            except Exception:
                pass
            sock.bind(address)
            sock.setblocking(False)
            self._socket = sock
            if quiet:
                self._notify("Ghost Arcade connected")
            if self._lan is not None:
                self._log("Ghost Arcade: LAN mode, sending to %s:%d" % self._app_address())
        except Exception as error:
            self._socket = None
            if not quiet:
                self._log("Ghost Arcade: could not open %s:%d (%s)" % (address[0], address[1], error))
                self._notify("Ghost Arcade: port %d is busy, trying again" % address[1])

    def _send(self, message):
        if self._socket is None:
            return
        try:
            text = lan.seal(self._lan["key"], message) if self._lan is not None else _dumps(message)
            self._socket.sendto(text.encode("utf-8"), self._app_address())
        except Exception as error:
            # Usually Ghost Arcade isn't listening yet and the next heartbeat
            # retries; log the first failure in case it's something else.
            if not self._send_failed:
                self._send_failed = True
                self._log("Ghost Arcade: send failed (%s)" % error)

    def _receive(self):
        if self._socket is None:
            return
        for _ in range(64):
            try:
                data, address = self._socket.recvfrom(65536)
            except socket.error as error:
                if getattr(error, "errno", None) in RESET_ERRORS:
                    continue
                return
            try:
                message = self._open(data.decode("utf-8"), address)
                if message is not None:
                    self._handle(message)
            except Exception as error:
                self._log("Ghost Arcade: bad request (%s)" % error)

    def _open(self, text, address):
        """A request, or None when it is dropped: from another computer it must be signed with the key."""
        if self._lan is not None:
            message, why = lan.open_packet(self._lan["key"], text, self._replay)
            if message is not None:
                return message
            if why != "unsigned" or not lan.is_loopback(address[0]):
                self._rejected += 1
                if self._rejected in (1, 10, 100):
                    self._log("Ghost Arcade: dropped a request from %s (%s)" % (address[0], why))
                return None
        elif not lan.is_loopback(address[0]):
            return None
        return json.loads(text)

    def _track(self, index):
        """A track by index; -1 is the master track."""
        if index == -1:
            return self._song.master_track
        tracks = self._song.tracks
        return tracks[index] if 0 <= index < len(tracks) else None

    def _handle(self, message):
        kind = message.get("t")
        song = self._song
        if kind == "sync":
            self._send_hello()
            self._send_structure(force=True)
        elif kind == "fire_scene":
            index = int(message.get("s", -1))
            if 0 <= index < len(song.scenes):
                scene = song.scenes[index]
                if message.get("q") is not None:
                    self._quantized_call(int(message["q"]), scene.fire)
                else:
                    scene.fire()
        elif kind == "set_locators":
            self._set_locators(message)
        elif kind == "fire_clip":
            track = self._track(int(message.get("i", -2)))
            slot = int(message.get("s", -1))
            if track is not None and 0 <= slot < len(track.clip_slots):
                self._fire_slot(track.clip_slots[slot], message)
        elif kind == "stop_all":
            if message.get("q") is not None:
                self._quantized_call(int(message["q"]), song.stop_all_clips)
            else:
                song.stop_all_clips()
        elif kind == "play":
            song.start_playing()
        elif kind == "continue":
            song.continue_playing()
        elif kind == "stop":
            song.stop_playing()
        elif kind == "stop_track":
            track = self._track(int(message.get("i", -2)))
            if track is not None and track != song.master_track:
                if message.get("q") is not None:
                    self._quantized_call(int(message["q"]), track.stop_all_clips)
                else:
                    track.stop_all_clips()
        elif kind == "jump":
            song.current_song_time = max(0.0, float(message.get("time", 0)))
        elif kind == "crossfader":
            fader = self._crossfader()
            fader.value = fader.min + max(0.0, min(1.0, float(message.get("v", 0)))) * (fader.max - fader.min)
        elif kind == "assign":
            # Crossfader side for a track: 0 = A, 1 = none, 2 = B.
            track = self._track(int(message.get("i", -2)))
            side = int(message.get("x", 1))
            if track is not None and track != song.master_track and side in (0, 1, 2):
                track.mixer_device.crossfade_assign = side
        elif kind == "toggle_cue":
            song.set_or_delete_cue()
        elif kind == "create_score_track":
            try:
                song.create_midi_track(len(song.tracks))
                song.tracks[len(song.tracks) - 1].name = "Ghost Arcade"
            except Exception as error:
                # Live Intro and Lite cap the number of tracks.
                self._send({"t": "error", "what": "create_score_track", "detail": str(error)})
        elif kind == "setup":
            self._setup(message)
        elif kind == "play_track":
            self._play_track(message)
        elif kind == "devices":
            self._send_devices(int(message.get("i", -2)))
        elif kind == "scan_loopers":
            self._loopers_wanted = message.get("on", True) is not False
            if self._loopers_wanted:
                self._send_loopers()
            else:
                self._remove_listeners(self._looper_listeners)
                self._loopers = {}
        elif kind == "looper_cmd":
            self._looper_cmd(message)
        elif kind == "set_param":
            self._set_param(message)
        elif kind == "watch":
            self._watch = {
                "params": [list(p) for p in message.get("params", []) if len(p) == 3],
                "levels": [int(i) for i in message.get("levels", [])],
                "score": [int(i) for i in message.get("score", [])],
            }
            self._forget_notes()
            self._apply_watch()
            self._send_structure(force=True)

    # Timeline launches (protocol 5)

    def _quantized_call(self, quantize, call):
        """Run a launch or stop with its own launch quantise (Live's
        numbering, 0 = none) instead of the set's, then put the set's back.
        Stops with 0 also try Live's unquantized form first."""
        song = self._song
        if quantize == 0:
            try:
                call(False)
                return
            except Exception:
                pass
        previous = song.clip_trigger_quantization
        try:
            song.clip_trigger_quantization = self._quantization(quantize)
        except Exception:
            call()
            return
        try:
            call()
        finally:
            try:
                song.clip_trigger_quantization = previous
            except Exception:
                pass

    def _quantization(self, value):
        try:
            return Live.Song.Quantization.values[int(value)]
        except Exception:
            return int(value)

    def _fire_slot(self, slot, message):
        """Fire a clip slot. `q`: launch quantise for this launch only.
        `pos`: beats into the clip it should be at (jumped once it plays)."""
        quantize = message.get("q")
        if quantize is None:
            slot.fire()
        else:
            fired = False
            try:
                slot.fire(launch_quantization=self._quantization(quantize))
                fired = True
            except Exception:
                fired = False
            if not fired:
                self._quantized_call(int(quantize), slot.fire)
        position = message.get("pos")
        try:
            position = float(position) if position is not None else 0.0
        except (TypeError, ValueError):
            position = 0.0
        if position > 0 and slot.has_clip:
            self._pending_jumps = [j for j in self._pending_jumps if j["slot"] != slot]
            self._pending_jumps.append({"slot": slot, "clip": slot.clip, "pos": position, "until": time.time() + JUMP_TIMEOUT})

    def _run_jumps(self):
        """Jump clips that have started to where the Timeline is in them. A
        clip has run as far from its start as the Timeline has, so the jump
        is the start position itself."""
        now = time.time()
        waiting = []
        for job in self._pending_jumps:
            clip = job["clip"]
            try:
                if job["slot"].clip != clip or now > job["until"]:
                    continue
                # A clip already playing that was fired again is triggered
                # until its relaunch: wait for that.
                if clip.is_playing and not clip.is_triggered:
                    self._quantized_call(0, lambda: clip.jump(job["pos"]))
                    continue
                if clip.is_triggered:
                    waiting.append(job)
            except Exception as error:
                self._log("Ghost Arcade: jump failed (%s)" % error)
        self._pending_jumps = waiting

    def _play_track(self, message):
        """Get a MIDI track ready to be played from Ghost Arcade's keyboard:
        its input set to the port Ghost Arcade sends to, armed and selected.
        `prev` is the track picked before, disarmed if Ghost Arcade armed it.
        Never touches any other track."""
        song = self._song
        index = int(message.get("i", -2))
        port = _key(message.get("input"))
        result = {"t": "play_track_done", "i": index, "armed": False, "input": None, "error": None}
        previous = self._track(int(message.get("prev", -2)))
        if previous is not None and previous != song.master_track and message.get("prev_armed"):
            try:
                previous.arm = False
            except Exception:
                pass
        track = self._track(index)
        if track is None or track == song.master_track or not track.has_midi_input:
            result["error"] = "not a MIDI track"
            self._send(result)
            return
        if port:
            try:
                for routing in track.available_input_routing_types:
                    name = _key(routing.display_name)
                    if name and (port in name or name in port):
                        track.input_routing_type = routing
                        result["input"] = _name(routing.display_name)
                        break
            except Exception as error:
                result["error"] = str(error)
        try:
            if track.can_be_armed:
                track.arm = True
                result["armed"] = True
            # Monitoring Off would play nothing: Auto plays it while armed.
            if track.current_monitoring_state == 2:
                track.current_monitoring_state = 1
            song.view.selected_track = track
        except Exception as error:
            result["error"] = result["error"] or str(error)
        self._send(result)

    def _set_locators(self, message):
        """Arrangement locators by name (protocol 6): one that exists moves to
        its new beat, a new name gets a locator there. Nothing is deleted.
        Live only adds a locator at its playhead, so this runs while Live is
        stopped and puts the playhead back after."""
        song = self._song
        wanted = []
        for item in message.get("items", []):
            try:
                wanted.append((str(item["name"])[:200], max(0.0, float(item["beat"]))))
            except (KeyError, TypeError, ValueError):
                pass
        result = {"t": "locators_done", "id": message.get("id"), "added": 0, "moved": 0, "kept": 0, "errors": []}
        if song.is_playing:
            result["errors"].append("playing")
            self._send(result)
            return
        previous = song.current_song_time

        def cue_at(beat):
            for cue in song.cue_points:
                if abs(cue.time - beat) < 1e-3:
                    return cue
            return None

        for name, beat in wanted:
            try:
                same = [cue for cue in song.cue_points if cue.name == name]
                if same and abs(same[0].time - beat) < 1e-3:
                    result["kept"] += 1
                    continue
                if same:
                    song.current_song_time = same[0].time
                    song.set_or_delete_cue()
                there = cue_at(beat)
                if there is None:
                    song.current_song_time = beat
                    song.set_or_delete_cue()
                    there = cue_at(beat)
                if there is None:
                    result["errors"].append("%s: Live did not add it" % name)
                    continue
                there.name = name
                result["moved" if same else "added"] += 1
            except Exception as error:
                result["errors"].append("%s: %s" % (name, error))
        try:
            song.current_song_time = previous
        except Exception:
            pass
        result["errors"] = result["errors"][:8]
        self._send(result)
        self._send_scenes(force=True)

    def _setup(self, message):
        """Lay the set out for the Music Studio: name and colour tracks and
        scenes, and add tracks and scenes at the end. Never deletes or moves
        anything. Live Intro and Lite cap tracks and scenes; what Live refuses
        is reported, the rest still happens."""
        song = self._song
        made = {"tracks": 0, "scenes": 0}
        errors = []

        def colour(target, value):
            if value is None:
                return
            try:
                target.color = int(value) & 0xFFFFFF
            except Exception:
                pass

        for change in message.get("rename", []):
            try:
                kind = change.get("k")
                index = int(change.get("i", -1))
                items = song.tracks if kind == "track" else song.scenes
                if 0 <= index < len(items):
                    if "name" in change:
                        items[index].name = str(change["name"])[:200]
                    colour(items[index], change.get("color"))
            except Exception as error:
                errors.append("rename: %s" % error)
        for track in message.get("tracks", []):
            try:
                index = len(song.tracks)
                if track.get("midi", True):
                    song.create_midi_track(index)
                else:
                    song.create_audio_track(index)
                created = song.tracks[index]
                created.name = str(track.get("name", ""))[:200]
                colour(created, track.get("color"))
                made["tracks"] += 1
            except Exception as error:
                errors.append("track %s: %s" % (track.get("name", ""), error))
                break
        for scene in message.get("scenes", []):
            try:
                index = len(song.scenes)
                song.create_scene(index)
                created = song.scenes[index]
                created.name = str(scene.get("name", ""))[:200]
                colour(created, scene.get("color"))
                made["scenes"] += 1
            except Exception as error:
                errors.append("scene %s: %s" % (scene.get("name", ""), error))
                break
        self._send({"t": "setup_done", "id": message.get("id"), "tracks": made["tracks"], "scenes": made["scenes"], "errors": errors[:8]})
        self._send_structure(force=True)

    # State

    def _send_hello(self):
        song = self._song
        self._send({
            "t": "hello",
            "v": PROTOCOL,
            "tempo": song.tempo,
            "num": song.signature_numerator,
            "den": song.signature_denominator,
            "playing": bool(song.is_playing),
            "quantize": int(song.clip_trigger_quantization),
            "beat": song.current_song_time,
            "xf": _normalized(self._crossfader()),
            "rev": self._revision,
            "lan": self._lan is not None,
        })

    def _crossfader(self):
        return self._song.master_track.mixer_device.crossfader

    def _send_crossfader(self):
        self._send({"t": "xf", "v": _normalized(self._crossfader())})

    def _track_state(self, index, track):
        score = index in self._watch["score"]
        slots = []
        for slot in track.clip_slots:
            if slot.has_clip:
                clip = slot.clip
                entry = [_name(clip.name), clip.color, clip.length]
                if score and clip.is_midi_clip:
                    entry.append(self._score_notes(index, len(slots), clip))
                slots.append(entry)
            else:
                slots.append(None)
        return {"n": _name(track.name), "c": track.color, "midi": bool(track.has_midi_input),
                "x": int(track.mixer_device.crossfade_assign), "slots": slots}

    def _score_notes(self, track_index, slot_index, clip):
        """A score clip's notes, from the cache unless the clip changed."""
        key = (track_index, slot_index)
        fingerprint = (clip.name, clip.length, clip.loop_start, clip.loop_end)
        cached = self._notes_cache.get(key)
        if cached is not None and cached[0] == clip and cached[1] == fingerprint:
            return cached[2]
        notes = _clip_notes(clip)
        self._notes_cache[key] = (clip, fingerprint, notes)
        self._listen_notes(key, clip)
        return notes

    def _listen_notes(self, key, clip):
        previous = self._note_listeners.pop(key, None)
        if previous is not None:
            try:
                previous[0].remove_notes_listener(previous[1])
            except Exception:
                pass

        def changed():
            self._notes_cache.pop(key, None)
        try:
            clip.add_notes_listener(changed)
            self._note_listeners[key] = (clip, changed)
        except Exception:
            # Without the listener the clip is still re-read whenever its
            # name, length or loop changes.
            pass

    def _forget_notes(self):
        for clip, callback in self._note_listeners.values():
            try:
                clip.remove_notes_listener(callback)
            except Exception:
                pass
        self._note_listeners = {}
        self._notes_cache = {}

    def _send_track(self, index, track, state):
        """One track, split so every datagram stays small."""
        playing = track.playing_slot_index
        position = None
        if playing >= 0:
            clip = track.clip_slots[playing].clip
            if clip is not None:
                # How far into its loop the playing clip is, so a clip that
                # was already playing lines up with the song position.
                position = clip.playing_position - clip.loop_start
        parts = list(_chunks(state["slots"]))
        offset = 0
        for number, part in enumerate(parts):
            if number == 0:
                message = dict(state)
                message.update({"t": "track", "rev": self._revision, "i": index, "count": len(state["slots"]),
                                "slots": part, "play": playing, "fired": track.fired_slot_index, "pos": position})
            else:
                message = {"t": "slots", "i": index, "o": offset, "slots": part}
            self._send(message)
            offset += len(part)

    def _scene_state(self):
        song = self._song
        scenes = [{"n": _name(scene.name), "c": getattr(scene, "color", 0)} for scene in song.scenes]
        cues = sorted([[_name(cue.name), cue.time] for cue in song.cue_points], key=lambda cue: cue[1])
        return scenes, cues

    def _send_scenes(self, force=False):
        scenes, cues = self._scene_state()
        signature = _dumps([scenes, cues, len(self._song.tracks)])
        if not force and signature == self._scene_signature:
            return
        self._scene_signature = signature
        self._revision += 1
        parts = list(_chunks(scenes))
        self._send({"t": "set", "rev": self._revision, "scenes": parts[0], "count": len(scenes),
                    "tracks": len(self._song.tracks), "cues": cues})
        offset = len(parts[0])
        for part in parts[1:]:
            self._send({"t": "scenes", "o": offset, "scenes": part})
            offset += len(part)

    def _scan_tracks(self):
        """Compare a few tracks per tick and send any that changed."""
        tracks = self._song.tracks
        if not tracks:
            return
        for _ in range(min(TRACKS_PER_TICK, len(tracks))):
            index = self._scan % len(tracks)
            self._scan += 1
            track = tracks[index]
            state = self._track_state(index, track)
            signature = _dumps(state)
            if signature != self._track_signatures.get(index):
                self._track_signatures[index] = signature
                self._send_track(index, track, state)

    def _send_structure(self, force=False):
        """The whole set: scenes, locators and every track."""
        self._send_scenes(force=force)
        self._track_signatures = {}
        for index, track in enumerate(self._song.tracks):
            state = self._track_state(index, track)
            self._track_signatures[index] = _dumps(state)
            self._send_track(index, track, state)

    def _send_devices(self, index):
        track = self._track(index)
        if track is None:
            return
        devices = []
        for device in track.devices:
            devices.append({
                "n": _name(device.name),
                "cls": _name(getattr(device, "class_name", "")),
                "p": [[_name(parameter.name), _normalized(parameter)] for parameter in device.parameters],
            })
        self._send({"t": "devices", "i": index, "devices": devices})

    # Loopers (protocol 8)

    def _track_at(self, kind, index):
        """A track by kind ("t" track, "r" return, "m" master) and index."""
        song = self._song
        if kind == "m":
            return song.master_track
        items = song.tracks if kind == "t" else getattr(song, "return_tracks", [])
        return items[index] if 0 <= index < len(items) else None

    def _resolve(self, path):
        """The device a path names: "t3/d1" is the second device on the
        fourth track, "r0/d0/c1/d2" the third device in the second chain of
        a rack on the first return track, "m/d0" the master's first. None
        when the path no longer leads to a device."""
        try:
            parts = str(path).split("/")
            head = parts[0]
            kind = head[:1]
            if kind not in ("t", "r", "m"):
                return None
            holder = self._track_at(kind, int(head[1:]) if kind != "m" else 0)
            device = None
            for part in parts[1:]:
                if holder is None:
                    return None
                letter, index = part[:1], int(part[1:])
                if letter == "d":
                    devices = holder.devices
                    if not 0 <= index < len(devices):
                        return None
                    device = devices[index]
                    holder = None
                    pending = device
                elif letter == "c":
                    chains = getattr(pending, "chains", None) if device is not None else None
                    if not chains or not 0 <= index < len(chains):
                        return None
                    holder = chains[index]
                    device = None
                else:
                    return None
            return device
        except (TypeError, ValueError, IndexError, AttributeError):
            return None

    def _find_loopers(self):
        """Every Looper in the set: [(path, device, track)]."""
        found = []

        def walk(devices, prefix, track, depth):
            for j, device in enumerate(devices):
                path = "%s/d%d" % (prefix, j)
                if getattr(device, "class_name", "") == LOOPER_CLASS:
                    found.append((path, device, track))
                if depth < RACK_DEPTH and getattr(device, "can_have_chains", False):
                    try:
                        chains = device.chains
                    except Exception:
                        chains = []
                    for c, chain in enumerate(chains):
                        walk(chain.devices, "%s/c%d" % (path, c), track, depth + 1)

        song = self._song
        for i, track in enumerate(song.tracks):
            walk(track.devices, "t%d" % i, track, 0)
        for i, track in enumerate(getattr(song, "return_tracks", [])):
            walk(track.devices, "r%d" % i, track, 0)
        walk(song.master_track.devices if hasattr(song.master_track, "devices") else [], "m", song.master_track, 0)
        return found

    def _looper_state(self, path, device, track):
        parameters = []
        for parameter in device.parameters:
            entry = [_name(parameter.name), parameter.value, parameter.min, parameter.max]
            if getattr(parameter, "is_quantized", False):
                try:
                    entry.append([_name(str(item)) for item in parameter.value_items])
                except Exception:
                    entry.append([])
            parameters.append(entry)
        return {"p": path, "n": _name(device.name), "tn": _name(getattr(track, "name", "")),
                "tc": getattr(track, "color", 0), "live12": hasattr(device, "record"), "params": parameters}

    def _send_loopers(self):
        """Report every Looper and follow its parameters, its track's and
        its rack's devices (a Looper added or removed rescans)."""
        self._remove_listeners(self._looper_listeners)
        self._loopers = {}
        items = []
        for path, device, track in self._find_loopers():
            self._loopers[path] = device
            items.append(self._looper_state(path, device, track))
            for k, parameter in enumerate(device.parameters):
                try:
                    self._listen(parameter, "value", self._make_looper_callback(path, k, parameter), self._looper_listeners)
                except Exception:
                    pass
        song = self._song
        for holder in list(song.tracks) + list(getattr(song, "return_tracks", [])):
            try:
                self._listen(holder, "devices", self._loopers_changed, self._looper_listeners)
            except Exception:
                pass
        parts = list(_chunks(items))
        offset = 0
        for number, part in enumerate(parts):
            self._send({"t": "loopers", "o": offset, "count": len(items), "items": part})
            offset += len(part)

    def _loopers_changed(self):
        self._loopers_dirty = True

    def _make_looper_callback(self, path, k, parameter):
        def callback():
            self._send({"t": "lp", "p": path, "k": k, "v": parameter.value})
        return callback

    def _parameter(self, device, message):
        """A device parameter by index `k`, or by name `name`."""
        parameters = device.parameters
        if message.get("name") is not None:
            wanted = str(message["name"]).lower()
            for parameter in parameters:
                if parameter.name.lower() == wanted:
                    return parameter
            return None
        k = int(message.get("k", -1))
        return parameters[k] if 0 <= k < len(parameters) else None

    def _set_param(self, message):
        """Move a device parameter: `v` normalised 0..1, or `raw` in its own
        range. The device by `p` (a path), or `i` (track, -1 master) and `j`."""
        if message.get("p") is not None:
            device = self._resolve(message["p"])
        else:
            track = self._track(int(message.get("i", -2)))
            j = int(message.get("j", -1))
            device = track.devices[j] if track is not None and 0 <= j < len(track.devices) else None
        parameter = self._parameter(device, message) if device is not None else None
        if parameter is None:
            self._send({"t": "error", "what": "set_param", "detail": "no such parameter"})
            return
        try:
            if message.get("raw") is not None:
                value = float(message["raw"])
            else:
                value = parameter.min + max(0.0, min(1.0, float(message.get("v", 0)))) * (parameter.max - parameter.min)
            value = max(parameter.min, min(parameter.max, value))
            if getattr(parameter, "is_quantized", False):
                value = round(value)
            parameter.value = value
        except Exception as error:
            self._send({"t": "error", "what": "set_param", "detail": str(error)})

    def _looper_cmd(self, message):
        """Press a Looper button. Live 12 presses it itself; an older Live
        moves the State parameter (record, play, overdub, stop) or flips
        Reverse, and reports the rest as needing Live 12."""
        path = message.get("p")
        command = str(message.get("cmd", ""))
        device = self._loopers.get(path) or self._resolve(path)
        result = {"t": "looper_done", "p": path, "cmd": command, "ok": False, "via": None, "error": None}
        if device is None or getattr(device, "class_name", "") != LOOPER_CLASS:
            result["error"] = "no Looper there"
            self._send(result)
            return
        method = LOOPER_METHODS.get(command)
        try:
            if method is not None and callable(getattr(device, method, None)):
                getattr(device, method)()
                result.update(ok=True, via="device")
            elif command in LOOPER_STATES:
                state = self._parameter(device, {"name": "State"})
                if state is None:
                    raise ValueError("no State parameter")
                state.value = LOOPER_STATES[command]
                result.update(ok=True, via="state")
            elif command == "reverse":
                reverse = self._parameter(device, {"name": "Reverse"})
                if reverse is None:
                    raise ValueError("no Reverse parameter")
                reverse.value = reverse.min if reverse.value > reverse.min else reverse.max
                result.update(ok=True, via="param")
            elif method is not None:
                result["error"] = "needs Live 12"
            else:
                result["error"] = "unknown command"
        except Exception as error:
            result["error"] = str(error)
        self._send(result)

    # Launch events

    def _structure_changed(self):
        self._rebuild = True

    def _listen(self, subject, prop, callback, into=None):
        getattr(subject, "add_%s_listener" % prop)(callback)
        (self._listeners if into is None else into).append((subject, prop, callback))

    def _add_listeners(self):
        self._remove_listeners()
        for index, track in enumerate(self._song.tracks):
            self._listen(track, "playing_slot_index", self._make_track_callback(index, track, "play"))
            self._listen(track, "fired_slot_index", self._make_track_callback(index, track, "fired"))
        for index, scene in enumerate(self._song.scenes):
            self._listen(scene, "is_triggered", self._make_scene_callback(index, scene))

    def _remove_listeners(self, listeners=None):
        listeners = self._listeners if listeners is None else listeners
        for subject, prop, callback in listeners:
            try:
                getattr(subject, "remove_%s_listener" % prop)(callback)
            except Exception:
                pass
        del listeners[:]

    def _make_track_callback(self, index, track, kind):
        attribute = "playing_slot_index" if kind == "play" else "fired_slot_index"

        def callback():
            self._send({"t": kind, "i": index, "s": getattr(track, attribute), "beat": self._song.current_song_time})
        return callback

    def _make_scene_callback(self, index, scene):
        def callback():
            self._send({"t": "scene", "s": index, "trig": bool(scene.is_triggered), "beat": self._song.current_song_time})
        return callback

    # Knobs and levels

    def _remove_watchers(self):
        self._remove_listeners(self._watchers)

    def _apply_watch(self):
        self._remove_watchers()
        for i, j, k in self._watch["params"]:
            track = self._track(i)
            if track is None or not 0 <= j < len(track.devices):
                continue
            parameters = track.devices[j].parameters
            if not 0 <= k < len(parameters):
                continue
            callback = self._make_param_callback(i, j, k, parameters[k])
            self._listen(parameters[k], "value", callback, self._watchers)
            callback()
        for i in self._watch["levels"]:
            track = self._track(i)
            if track is not None:
                self._listen(track, "output_meter_level", self._make_level_callback(i, track), self._watchers)

    def _make_param_callback(self, i, j, k, parameter):
        def callback():
            self._send({"t": "param", "i": i, "j": j, "k": k, "v": _normalized(parameter)})
        return callback

    def _make_level_callback(self, i, track):
        def callback():
            now = time.time()
            if now - self._level_sent.get(i, 0) >= LEVEL_INTERVAL:
                self._level_sent[i] = now
                self._level_pending.pop(i, None)
                self._send({"t": "lvl", "i": i, "v": _level(track)})
            else:
                self._level_pending[i] = track
        return callback

    def _flush_levels(self):
        # A level held back by the rate limit still goes out, so meters
        # settle on their real value.
        for i, track in list(self._level_pending.items()):
            self._send({"t": "lvl", "i": i, "v": _level(track)})
        self._level_pending = {}

    # Messages

    def _log(self, text):
        if hasattr(self, "log_message"):
            self.log_message(text)

    def _notify(self, text):
        if hasattr(self, "show_message"):
            self.show_message(text)
