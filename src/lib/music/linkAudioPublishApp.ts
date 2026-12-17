/** The app's one Link Audio publisher, on Audio Lab's engine (linkAudioPublish.ts). */
import { createLinkAudioPublisher } from './linkAudioPublish';
import { studioAudio } from './musicRuntime';

export const linkAudioPublish = createLinkAudioPublisher({
  master() {
    const engine = studioAudio();
    const node = engine.recordingNode();
    const ctx = engine.context();
    return node && ctx ? { ctx, node } : null;
  },
  current: () => studioAudio().masterOutput(),
});
