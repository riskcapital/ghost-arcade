import { afterEach, describe, expect, it } from 'vitest';

// Output windows start the audio receiver and never stop it themselves: they
// close. The editor broadcasts audio frames only while it counts a receiver,
// so a closing window has to say goodbye or the broadcast never stops.
describe('audio broadcast receiver', () => {
  const g = globalThis as any;
  const hadWindow = 'window' in g;
  const previousWindow = g.window;
  let watcher: BroadcastChannel | null = null;

  afterEach(() => {
    watcher?.close();
    watcher = null;
    if (hadWindow) g.window = previousWindow;
    else delete g.window;
  });

  it('says goodbye when its page goes away', async () => {
    g.window = new EventTarget();
    const { startAudioBroadcastReceiver } = await import('./audioBroadcast');
    const seen: string[] = [];
    watcher = new BroadcastChannel('ghostarcade-audio-sync');
    watcher.onmessage = (ev) => { if (ev.data?.type) seen.push(ev.data.type); };
    const stop = startAudioBroadcastReceiver({ onFrame: () => {} });
    g.window.dispatchEvent(new Event('pagehide'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['audio-receiver-hello', 'audio-receiver-bye']);
    // Stopping again (a caller that also cleans up) does not say it twice.
    stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(seen).toEqual(['audio-receiver-hello', 'audio-receiver-bye']);
    // The receiver can start again (a reload of the same page).
    const again = startAudioBroadcastReceiver({ onFrame: () => {} });
    again();
  });
});
