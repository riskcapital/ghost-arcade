/**
 * Ghost Arcade — Ableton Link native addon.
 *
 * Thin N-API wrapper around ableton::Link (vendored at vendor/link,
 * GPLv2 — commercial distribution requires Ableton's no-cost
 * proprietary Link license, see docs/time-sync-review-2026-06.md).
 *
 * Design: ONE LinkSession instance lives in the Electron main process.
 * Link spawns its own network/service threads internally and every
 * method we expose is thread-safe by Link's design. The renderer POLLS
 * getState() (Link clients conventionally capture state per tick anyway),
 * and the JS side re-anchors a local beat-phase extrapolation on each
 * poll. Start/stop and peer-count changes are also pushed at once through
 * setEventHandler(fn) (an N-API thread-safe function), so a transport
 * change in another app does not wait for the next poll.
 *
 * Link Audio (Live 12.1+ and other Link Audio apps): the session is an
 * ableton::LinkAudio, which is Link plus audio channels shared between
 * peers. Off until enableAudio(true). A subscribed channel's buffers land in
 * a ring here (float, stereo) with the local beat of the newest frame, and
 * JS reads them with readAudio(); publishAudio() announces one channel of
 * Ghost Arcade's own and writeAudio() sends to it. Peers only send to a
 * channel someone listens to, so an idle channel costs nothing.
 */

#include <napi.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include <ableton/LinkAudio.hpp>

namespace {

/** What the Link callbacks and the JS thread share. Held by shared_ptr so
 *  an event still queued for the JS thread keeps Link alive until it runs. */
struct LinkCore {
    explicit LinkCore(double bpm) : link(bpm, "Ghost Arcade") {}
    ableton::LinkAudio link;
    std::atomic<double> quantum{4.0};
};

/** A channel id as 16 hex digits, and back. */
std::string idToHex(const ableton::ChannelId& id) {
    char out[17];
    for (size_t i = 0; i < 8; ++i) std::snprintf(out + i * 2, 3, "%02x", static_cast<unsigned>(id[i]));
    return std::string(out, 16);
}

std::optional<ableton::ChannelId> idFromHex(const std::string& hex) {
    if (hex.size() != 16) return std::nullopt;
    ableton::link::NodeIdArray bytes{};
    for (size_t i = 0; i < 8; ++i) {
        unsigned value = 0;
        if (std::sscanf(hex.c_str() + i * 2, "%2x", &value) != 1) return std::nullopt;
        bytes[i] = static_cast<std::uint8_t>(value);
    }
    return ableton::ChannelId(bytes);
}

/** Received audio for one channel: interleaved stereo float frames in a
 *  ring, written on Link's thread, read on the JS thread. */
struct AudioRing {
    explicit AudioRing(size_t capacityFrames) : data(capacityFrames * 2, 0.0f), capacity(capacityFrames) {}
    std::mutex mutex;
    std::vector<float> data;
    size_t capacity;
    /** Frames ever written and read; written - read is what is waiting. */
    uint64_t written = 0;
    uint64_t read = 0;
    uint64_t dropped = 0;
    uint32_t sampleRate = 48000;
    double tempo = 120.0;
    /** The local beat at frame `beatFrame` (the newest buffer's first frame); NaN when the buffer was from another session. */
    double beat = std::numeric_limits<double>::quiet_NaN();
    uint64_t beatFrame = 0;
    uint64_t buffers = 0;
};

/** Ring length: two seconds at the highest rate Link Audio carries. */
constexpr size_t RING_FRAMES = 192000 * 2;

double clampQuantum(double q, double fallback) {
    return (q >= 1.0 && q <= 64.0) ? q : fallback;
}

/** The session as JS reads it, captured now against `quantum`. */
Napi::Object stateObject(Napi::Env env, LinkCore& core, double quantum) {
    auto& link = core.link;
    const auto time = link.clock().micros();
    const auto state = link.captureAppSessionState();
    const auto playingTime = state.timeForIsPlaying();

    Napi::Object out = Napi::Object::New(env);
    out.Set("enabled", Napi::Boolean::New(env, link.isEnabled()));
    out.Set("tempo", Napi::Number::New(env, state.tempo()));
    out.Set("beat", Napi::Number::New(env, state.beatAtTime(time, quantum)));
    out.Set("phase", Napi::Number::New(env, state.phaseAtTime(time, quantum)));
    out.Set("quantum", Napi::Number::New(env, quantum));
    out.Set("peers", Napi::Number::New(env, static_cast<double>(link.numPeers())));
    out.Set("playing", Napi::Boolean::New(env, state.isPlaying()));
    out.Set("startStopSync", Napi::Boolean::New(env, link.isStartStopSyncEnabled()));
    out.Set("micros", Napi::Number::New(env, static_cast<double>(time.count())));
    // When the transport last started or stopped (Link's clock, µs), and the
    // beat there against the same quantum.
    out.Set("playingMicros", Napi::Number::New(env, static_cast<double>(playingTime.count())));
    out.Set("playingBeat", Napi::Number::New(env, state.beatAtTime(playingTime, quantum)));
    return out;
}

} // namespace

class LinkSession : public Napi::ObjectWrap<LinkSession> {
public:
    static Napi::Object Init(Napi::Env env, Napi::Object exports) {
        Napi::Function func = DefineClass(env, "LinkSession", {
            InstanceMethod("enable", &LinkSession::Enable),
            InstanceMethod("isEnabled", &LinkSession::IsEnabled),
            InstanceMethod("setTempo", &LinkSession::SetTempo),
            InstanceMethod("setQuantum", &LinkSession::SetQuantum),
            InstanceMethod("enableStartStopSync", &LinkSession::EnableStartStopSync),
            InstanceMethod("isStartStopSyncEnabled", &LinkSession::IsStartStopSyncEnabled),
            InstanceMethod("setIsPlaying", &LinkSession::SetIsPlaying),
            InstanceMethod("setIsPlayingAndRequestBeatAtTime", &LinkSession::SetIsPlayingAndRequestBeatAtTime),
            InstanceMethod("requestBeatAtStartPlayingTime", &LinkSession::RequestBeatAtStartPlayingTime),
            InstanceMethod("timeAtBeat", &LinkSession::TimeAtBeat),
            InstanceMethod("takeTempoAt", &LinkSession::TakeTempoAt),
            InstanceMethod("clockMicros", &LinkSession::ClockMicros),
            InstanceMethod("setEventHandler", &LinkSession::SetEventHandler),
            InstanceMethod("getState", &LinkSession::GetState),
            InstanceMethod("enableAudio", &LinkSession::EnableAudio),
            InstanceMethod("isAudioEnabled", &LinkSession::IsAudioEnabled),
            InstanceMethod("audioChannels", &LinkSession::AudioChannels),
            InstanceMethod("subscribeAudio", &LinkSession::SubscribeAudio),
            InstanceMethod("unsubscribeAudio", &LinkSession::UnsubscribeAudio),
            InstanceMethod("readAudio", &LinkSession::ReadAudio),
            InstanceMethod("publishAudio", &LinkSession::PublishAudio),
            InstanceMethod("unpublishAudio", &LinkSession::UnpublishAudio),
            InstanceMethod("writeAudio", &LinkSession::WriteAudio),
        });
        exports.Set("LinkSession", func);
        return exports;
    }

    /** new LinkSession(initialBpm = 120) — Link starts DISABLED; call
     *  enable(true) to join/announce on the local network. */
    LinkSession(const Napi::CallbackInfo& info)
        : Napi::ObjectWrap<LinkSession>(info)
    {
        double bpm = 120.0;
        if (info.Length() >= 1 && info[0].IsNumber()) {
            bpm = info[0].As<Napi::Number>().DoubleValue();
        }
        if (bpm < 20.0 || bpm > 999.0) bpm = 120.0;
        m_core = std::make_shared<LinkCore>(bpm);
    }

    ~LinkSession() override {
        clearEventHandler();
        std::lock_guard<std::mutex> lock(m_audioMutex);
        m_sources.clear();
        m_sink.reset();
    }

private:
    std::shared_ptr<LinkCore> m_core;
    std::mutex m_eventsMutex;
    Napi::ThreadSafeFunction m_events;
    bool m_hasEvents = false;
    /** Link Audio: subscribed channels (hex id) and the one channel we publish. */
    std::mutex m_audioMutex;
    std::map<std::string, std::pair<std::shared_ptr<AudioRing>, std::unique_ptr<ableton::LinkAudioSource>>> m_sources;
    std::unique_ptr<ableton::LinkAudioSink> m_sink;

    ableton::LinkAudio& link() { return m_core->link; }

    static double numberArg(const Napi::CallbackInfo& info, size_t i, double fallback) {
        return info.Length() > i && info[i].IsNumber() ? info[i].As<Napi::Number>().DoubleValue() : fallback;
    }

    Napi::Value Enable(const Napi::CallbackInfo& info) {
        bool on = info.Length() >= 1 ? info[0].ToBoolean().Value() : true;
        link().enable(on);
        return info.Env().Undefined();
    }

    Napi::Value IsEnabled(const Napi::CallbackInfo& info) {
        return Napi::Boolean::New(info.Env(), link().isEnabled());
    }

    Napi::Value SetTempo(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        if (info.Length() < 1 || !info[0].IsNumber()) {
            Napi::TypeError::New(env, "bpm number expected").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        double bpm = info[0].As<Napi::Number>().DoubleValue();
        if (bpm < 20.0 || bpm > 999.0) return Napi::Boolean::New(env, false);
        auto state = link().captureAppSessionState();
        state.setTempo(bpm, link().clock().micros());
        link().commitAppSessionState(state);
        return Napi::Boolean::New(env, true);
    }

    Napi::Value SetQuantum(const Napi::CallbackInfo& info) {
        if (info.Length() >= 1 && info[0].IsNumber()) {
            double q = info[0].As<Napi::Number>().DoubleValue();
            if (q >= 1.0 && q <= 64.0) m_core->quantum = q;
        }
        return info.Env().Undefined();
    }

    Napi::Value EnableStartStopSync(const Napi::CallbackInfo& info) {
        bool on = info.Length() >= 1 ? info[0].ToBoolean().Value() : true;
        link().enableStartStopSync(on);
        return info.Env().Undefined();
    }

    Napi::Value IsStartStopSyncEnabled(const Napi::CallbackInfo& info) {
        return Napi::Boolean::New(info.Env(), link().isStartStopSyncEnabled());
    }

    /** setIsPlaying(playing, timeMicros = now). */
    Napi::Value SetIsPlaying(const Napi::CallbackInfo& info) {
        bool playing = info.Length() >= 1 ? info[0].ToBoolean().Value() : true;
        const auto now = link().clock().micros();
        const auto at = std::chrono::microseconds(static_cast<long long>(numberArg(info, 1, static_cast<double>(now.count()))));
        auto state = link().captureAppSessionState();
        state.setIsPlaying(playing, at);
        link().commitAppSessionState(state);
        return info.Env().Undefined();
    }

    /** setIsPlayingAndRequestBeatAtTime(playing, timeMicros, beat, quantum). */
    Napi::Value SetIsPlayingAndRequestBeatAtTime(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        if (info.Length() < 4 || !info[1].IsNumber() || !info[2].IsNumber() || !info[3].IsNumber()) {
            Napi::TypeError::New(env, "(playing, timeMicros, beat, quantum) expected").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        const bool playing = info[0].ToBoolean().Value();
        const auto at = std::chrono::microseconds(static_cast<long long>(info[1].As<Napi::Number>().DoubleValue()));
        const double beat = info[2].As<Napi::Number>().DoubleValue();
        const double quantum = clampQuantum(info[3].As<Napi::Number>().DoubleValue(), m_core->quantum);
        auto state = link().captureAppSessionState();
        state.setIsPlayingAndRequestBeatAtTime(playing, at, beat, quantum);
        link().commitAppSessionState(state);
        return env.Undefined();
    }

    /** requestBeatAtStartPlayingTime(beat, quantum): a no-op while not playing. */
    Napi::Value RequestBeatAtStartPlayingTime(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        if (info.Length() < 2 || !info[0].IsNumber() || !info[1].IsNumber()) {
            Napi::TypeError::New(env, "(beat, quantum) expected").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        const double beat = info[0].As<Napi::Number>().DoubleValue();
        const double quantum = clampQuantum(info[1].As<Napi::Number>().DoubleValue(), m_core->quantum);
        auto state = link().captureAppSessionState();
        state.requestBeatAtStartPlayingTime(beat, quantum);
        link().commitAppSessionState(state);
        return env.Undefined();
    }

    /**
     * takeTempoAt(bpm, timeMicros, beat, quantum, startPlaying) — in one
     * commit: the tempo, the session's beat `beat` (a bar line) at
     * `timeMicros` for every peer, and optionally the transport playing
     * from there. Moving every peer's beat grid is what Link calls forcing
     * it; Ghost Arcade does it only when nothing in the session plays (a
     * first free loop setting the tempo), so no peer hears a jump.
     * Returns false and changes nothing while the session plays.
     */
    Napi::Value TakeTempoAt(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        if (info.Length() < 4 || !info[0].IsNumber() || !info[1].IsNumber() || !info[2].IsNumber() || !info[3].IsNumber()) {
            Napi::TypeError::New(env, "(bpm, timeMicros, beat, quantum, startPlaying?) expected").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        const double bpm = info[0].As<Napi::Number>().DoubleValue();
        if (bpm < 20.0 || bpm > 999.0) return Napi::Boolean::New(env, false);
        const auto at = std::chrono::microseconds(static_cast<long long>(info[1].As<Napi::Number>().DoubleValue()));
        const double beat = info[2].As<Napi::Number>().DoubleValue();
        const double quantum = clampQuantum(info[3].As<Napi::Number>().DoubleValue(), m_core->quantum);
        const bool start = info.Length() >= 5 && info[4].ToBoolean().Value();
        auto state = link().captureAppSessionState();
        if (state.isPlaying()) return Napi::Boolean::New(env, false);
        state.setTempo(bpm, at);
        state.forceBeatAtTime(beat, at, quantum);
        if (start) state.setIsPlaying(true, at);
        link().commitAppSessionState(state);
        return Napi::Boolean::New(env, true);
    }

    /** timeAtBeat(beat, quantum) → Link clock µs when the session reaches `beat`. */
    Napi::Value TimeAtBeat(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        if (info.Length() < 1 || !info[0].IsNumber()) {
            Napi::TypeError::New(env, "beat number expected").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        const double beat = info[0].As<Napi::Number>().DoubleValue();
        const double quantum = clampQuantum(numberArg(info, 1, m_core->quantum), m_core->quantum);
        const auto state = link().captureAppSessionState();
        return Napi::Number::New(env, static_cast<double>(state.timeAtBeat(beat, quantum).count()));
    }

    Napi::Value ClockMicros(const Napi::CallbackInfo& info) {
        return Napi::Number::New(info.Env(), static_cast<double>(link().clock().micros().count()));
    }

    void clearEventHandler() {
        // Swap the callbacks out first: Link holds its callback mutex while it
        // calls them, so once these return no callback is still running.
        link().setStartStopCallback([](bool) {});
        link().setNumPeersCallback([](std::size_t) {});
        link().setChannelsChangedCallback([]() {});
        std::lock_guard<std::mutex> lock(m_eventsMutex);
        if (m_hasEvents) {
            m_events.Release();
            m_hasEvents = false;
        }
    }

    /** setEventHandler(fn | null): fn({ type: 'startStop' | 'peers', ...state })
     *  on the JS thread for each start/stop or peer-count change. */
    Napi::Value SetEventHandler(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        clearEventHandler();
        if (info.Length() < 1 || !info[0].IsFunction()) return env.Undefined();

        {
            std::lock_guard<std::mutex> lock(m_eventsMutex);
            m_events = Napi::ThreadSafeFunction::New(env, info[0].As<Napi::Function>(), "LinkEvents", 0, 1);
            // Pushed events never keep the process alive on their own.
            m_events.Unref(env);
            m_hasEvents = true;
        }

        auto post = [this](const char* type) {
            std::lock_guard<std::mutex> lock(m_eventsMutex);
            if (!m_hasEvents) return;
            std::shared_ptr<LinkCore> core = m_core;
            m_events.NonBlockingCall([core, type](Napi::Env env, Napi::Function fn) {
                Napi::Object state = stateObject(env, *core, core->quantum);
                state.Set("type", Napi::String::New(env, type));
                fn.Call({ state });
            });
        };
        link().setStartStopCallback([post](bool) { post("startStop"); });
        link().setNumPeersCallback([post](std::size_t) { post("peers"); });
        link().setChannelsChangedCallback([post]() { post("channels"); });
        return env.Undefined();
    }

    // ── Link Audio ──────────────────────────────────────────────────

    Napi::Value EnableAudio(const Napi::CallbackInfo& info) {
        const bool on = info.Length() >= 1 ? info[0].ToBoolean().Value() : true;
        if (!on) {
            std::lock_guard<std::mutex> lock(m_audioMutex);
            m_sources.clear();
            m_sink.reset();
        }
        link().enableLinkAudio(on);
        return info.Env().Undefined();
    }

    Napi::Value IsAudioEnabled(const Napi::CallbackInfo& info) {
        return Napi::Boolean::New(info.Env(), link().isLinkAudioEnabled());
    }

    /** [{ id, name, peerId, peerName, ours }] — every audio channel in the session. */
    Napi::Value AudioChannels(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        const auto channels = link().channels();
        Napi::Array out = Napi::Array::New(env, channels.size());
        for (size_t i = 0; i < channels.size(); ++i) {
            Napi::Object c = Napi::Object::New(env);
            c.Set("id", idToHex(channels[i].id));
            c.Set("name", channels[i].name);
            c.Set("peerId", idToHex(channels[i].peerId));
            c.Set("peerName", channels[i].peerName);
            out.Set(static_cast<uint32_t>(i), c);
        }
        return out;
    }

    /** subscribeAudio(channelId) → true when listening (already was, or now). */
    Napi::Value SubscribeAudio(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);
        const std::string hex = info[0].As<Napi::String>().Utf8Value();
        const auto id = idFromHex(hex);
        if (!id || !link().isLinkAudioEnabled()) return Napi::Boolean::New(env, false);
        std::lock_guard<std::mutex> lock(m_audioMutex);
        if (m_sources.count(hex)) return Napi::Boolean::New(env, true);
        auto ring = std::make_shared<AudioRing>(RING_FRAMES);
        std::weak_ptr<AudioRing> weakRing = ring;
        std::weak_ptr<LinkCore> weakCore = m_core;
        auto callback = [weakRing, weakCore](ableton::LinkAudioSource::BufferHandle buffer) {
            auto r = weakRing.lock();
            auto core = weakCore.lock();
            if (!r || !core) return;
            const auto& in = buffer.info;
            const size_t channels = in.numChannels;
            const size_t frames = in.numFrames;
            if (channels < 1 || frames == 0 || !buffer.samples) return;
            const double quantum = core->quantum;
            const auto state = core->link.captureAppSessionState();
            const auto begin = in.beginBeats(state, quantum);
            std::lock_guard<std::mutex> ringLock(r->mutex);
            if (in.sampleRate != r->sampleRate && r->written != r->read) {
                // A new rate: what is waiting was for the old one.
                r->read = r->written;
            }
            r->sampleRate = in.sampleRate;
            r->tempo = in.tempo;
            r->beat = begin ? *begin : std::numeric_limits<double>::quiet_NaN();
            r->beatFrame = r->written;
            r->buffers += 1;
            constexpr float scale = 1.0f / 32768.0f;
            for (size_t f = 0; f < frames; ++f) {
                const size_t at = static_cast<size_t>((r->written + f) % r->capacity) * 2;
                const float left = buffer.samples[f * channels] * scale;
                const float right = channels > 1 ? buffer.samples[f * channels + 1] * scale : left;
                r->data[at] = left;
                r->data[at + 1] = right;
            }
            r->written += frames;
            if (r->written - r->read > r->capacity) {
                r->dropped += (r->written - r->read) - r->capacity;
                r->read = r->written - r->capacity;
            }
        };
        try {
            auto source = std::make_unique<ableton::LinkAudioSource>(link(), *id, callback);
            m_sources[hex] = { ring, std::move(source) };
        } catch (const std::exception& error) {
            Napi::Error::New(env, error.what()).ThrowAsJavaScriptException();
            return env.Undefined();
        }
        return Napi::Boolean::New(env, true);
    }

    Napi::Value UnsubscribeAudio(const Napi::CallbackInfo& info) {
        if (info.Length() >= 1 && info[0].IsString()) {
            std::lock_guard<std::mutex> lock(m_audioMutex);
            m_sources.erase(info[0].As<Napi::String>().Utf8Value());
        }
        return info.Env().Undefined();
    }

    /**
     * readAudio(channelId, maxFrames = 4096) → { samples: Float32Array
     * (interleaved stereo), frames, sampleRate, tempo, beat, waiting,
     * dropped, buffers } or null when not subscribed. `beat` is the local
     * beat (against the quantum) at the first frame returned, or null when
     * the audio is from another session or none has come.
     */
    Napi::Value ReadAudio(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        if (info.Length() < 1 || !info[0].IsString()) return env.Null();
        const size_t maxFrames = static_cast<size_t>(std::max(0.0, std::min(65536.0, numberArg(info, 1, 4096))));
        std::shared_ptr<AudioRing> ring;
        {
            std::lock_guard<std::mutex> lock(m_audioMutex);
            auto it = m_sources.find(info[0].As<Napi::String>().Utf8Value());
            if (it == m_sources.end()) return env.Null();
            ring = it->second.first;
        }
        std::lock_guard<std::mutex> ringLock(ring->mutex);
        const uint64_t waiting = ring->written - ring->read;
        const size_t frames = static_cast<size_t>(std::min<uint64_t>(waiting, maxFrames));
        Napi::Float32Array samples = Napi::Float32Array::New(env, frames * 2);
        for (size_t f = 0; f < frames; ++f) {
            const size_t at = static_cast<size_t>((ring->read + f) % ring->capacity) * 2;
            samples[f * 2] = ring->data[at];
            samples[f * 2 + 1] = ring->data[at + 1];
        }
        Napi::Object out = Napi::Object::New(env);
        out.Set("samples", samples);
        out.Set("frames", Napi::Number::New(env, static_cast<double>(frames)));
        out.Set("sampleRate", Napi::Number::New(env, ring->sampleRate));
        out.Set("tempo", Napi::Number::New(env, ring->tempo));
        if (std::isfinite(ring->beat) && ring->sampleRate > 0) {
            // Beats run on from the newest buffer's first frame at its tempo.
            const double offset = (static_cast<double>(ring->read) - static_cast<double>(ring->beatFrame)) / ring->sampleRate;
            out.Set("beat", Napi::Number::New(env, ring->beat + offset * ring->tempo / 60.0));
        } else {
            out.Set("beat", env.Null());
        }
        ring->read += frames;
        out.Set("waiting", Napi::Number::New(env, static_cast<double>(ring->written - ring->read)));
        out.Set("dropped", Napi::Number::New(env, static_cast<double>(ring->dropped)));
        out.Set("buffers", Napi::Number::New(env, static_cast<double>(ring->buffers)));
        return out;
    }

    /** publishAudio(name) — announce Ghost Arcade's channel (renames it if already announced). */
    Napi::Value PublishAudio(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        const std::string name = info.Length() >= 1 && info[0].IsString() ? info[0].As<Napi::String>().Utf8Value() : "Ghost Arcade";
        if (!link().isLinkAudioEnabled()) return Napi::Boolean::New(env, false);
        std::lock_guard<std::mutex> lock(m_audioMutex);
        try {
            if (m_sink) m_sink->setName(name);
            else m_sink = std::make_unique<ableton::LinkAudioSink>(link(), name, 8192 * 2);
        } catch (const std::exception& error) {
            Napi::Error::New(env, error.what()).ThrowAsJavaScriptException();
            return env.Undefined();
        }
        return Napi::Boolean::New(env, true);
    }

    Napi::Value UnpublishAudio(const Napi::CallbackInfo& info) {
        std::lock_guard<std::mutex> lock(m_audioMutex);
        m_sink.reset();
        return info.Env().Undefined();
    }

    /**
     * writeAudio(Float32Array interleaved, channels (1|2), sampleRate,
     * beat?) → true when sent; false when nobody listens or nothing was
     * published. Without `beat`, the buffer is stamped as ending now.
     */
    Napi::Value WriteAudio(const Napi::CallbackInfo& info) {
        Napi::Env env = info.Env();
        if (info.Length() < 3 || !info[0].IsTypedArray() || !info[1].IsNumber() || !info[2].IsNumber()) {
            return Napi::Boolean::New(env, false);
        }
        Napi::TypedArray typed = info[0].As<Napi::TypedArray>();
        if (typed.TypedArrayType() != napi_float32_array) return Napi::Boolean::New(env, false);
        Napi::Float32Array input = info[0].As<Napi::Float32Array>();
        const size_t channels = static_cast<size_t>(info[1].As<Napi::Number>().Uint32Value());
        const uint32_t sampleRate = info[2].As<Napi::Number>().Uint32Value();
        if ((channels != 1 && channels != 2) || sampleRate < 8000 || sampleRate > 192000) return Napi::Boolean::New(env, false);
        const size_t frames = input.ElementLength() / channels;
        if (frames == 0) return Napi::Boolean::New(env, false);
        std::lock_guard<std::mutex> lock(m_audioMutex);
        if (!m_sink) return Napi::Boolean::New(env, false);
        m_sink->requestMaxNumSamples(frames * channels);
        ableton::LinkAudioSink::BufferHandle buffer(*m_sink);
        if (!buffer || buffer.maxNumSamples < frames * channels) return Napi::Boolean::New(env, false);
        for (size_t i = 0; i < frames * channels; ++i) {
            const float v = std::max(-1.0f, std::min(1.0f, input[i]));
            buffer.samples[i] = static_cast<int16_t>(v * 32767.0f);
        }
        const double quantum = m_core->quantum;
        const auto state = link().captureAppSessionState();
        double beat;
        if (info.Length() >= 4 && info[3].IsNumber()) {
            beat = info[3].As<Napi::Number>().DoubleValue();
        } else {
            const auto now = link().clock().micros();
            const auto start = now - std::chrono::microseconds(static_cast<long long>(frames * 1e6 / sampleRate));
            beat = state.beatAtTime(start, quantum);
        }
        return Napi::Boolean::New(env, buffer.commit(state, beat, quantum, frames, channels, sampleRate));
    }

    /** Snapshot of the session: tempo, beat/phase at "now" against the
     *  current quantum, peer count, transport. `micros` is Link's clock
     *  at capture time so JS can extrapolate phase between polls. */
    Napi::Value GetState(const Napi::CallbackInfo& info) {
        return stateObject(info.Env(), *m_core, m_core->quantum);
    }
};

Napi::Object InitModule(Napi::Env env, Napi::Object exports) {
    return LinkSession::Init(env, exports);
}

NODE_API_MODULE(link_addon, InitModule)
