/**
 * The show's soundtrack as an Audio response source (I7: the iPad's visuals react to the iPad's own
 * analysis of the soundtrack). The soundtrack's audio elements are routed through one WebAudio graph
 * (to the speakers and to an analyser), and the analyser is read as a native-shaped audio handle, so
 * StandaloneAudio's bands, beat and tempo work on it unchanged.
 *
 * An element given to WebAudio only sounds through that graph, so the tap is made only once the
 * graph is running (WebKit starts it from a tap or a key: GO). Until then the soundtrack plays on
 * its own, unheard by the visuals, rather than risk silence.
 */
import { AUDIO_BINS, AUDIO_WAVE, type AudioFrame, type NativeAudioHandle } from '../../../nativeAudio';

type AudioContextClass = typeof AudioContext;

/** Route `elements` through an analyser; null when WebAudio is missing or not allowed to run yet. */
export async function tapSoundtrack(elements: readonly HTMLAudioElement[]): Promise<NativeAudioHandle | null> {
  const AC: AudioContextClass | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext;
  if (!AC || !elements.length) return null;
  const ctx = new AC();
  // Resume inside the gesture that called us; give WebKit a moment to start the graph.
  const resumed = ctx.resume().catch(() => undefined);
  await Promise.race([resumed, new Promise((r) => setTimeout(r, 300))]);
  if (ctx.state !== 'running') { void ctx.close().catch(() => undefined); return null; }
  const analyser = ctx.createAnalyser();
  analyser.fftSize = AUDIO_BINS * 2;
  analyser.smoothingTimeConstant = 0.7;
  let nodes: MediaElementAudioSourceNode[];
  try {
    nodes = elements.map((el) => {
      const node = ctx.createMediaElementSource(el);
      node.connect(ctx.destination);
      node.connect(analyser);
      return node;
    });
  } catch {
    void ctx.close().catch(() => undefined);
    return null;
  }
  const spectrum = new Uint8Array(new ArrayBuffer(AUDIO_BINS));
  const waveform = new Uint8Array(new ArrayBuffer(AUDIO_WAVE));
  let sequence = 0;
  return {
    frame(): AudioFrame {
      analyser.getByteFrequencyData(spectrum);
      analyser.getByteTimeDomainData(waveform);
      return { sequence: ++sequence, source: 'player', sampleRate: ctx.sampleRate, arriving: elements.some((el) => !el.paused), spectrum, waveform };
    },
    release() {
      for (const n of nodes) n.disconnect();
      analyser.disconnect();
      void ctx.close().catch(() => undefined);
    },
  };
}
