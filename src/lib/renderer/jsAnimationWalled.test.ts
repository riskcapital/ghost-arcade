/** An AI client's sketch is tried and played in the walled session, like a community page. */
import { describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({ invoke: vi.fn(async (_cmd: string, _args: Record<string, unknown>) => ({ ok: true, errors: [], responding: true })), isDesktopApp: true }));
vi.mock('../bridge', () => bridge);

import { jsAnimationWalled, mcpSketchOrigin, trialRunJSAnimation } from './js-animation';
import { jsAnimationFromHtml } from './jsAnimationPage';

const page = '<!DOCTYPE html><html><body><script src="https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.11.0/p5.min.js"></script><script>function setup(){createCanvas(10,10)}</script></body></html>';

describe('walled pages', () => {
  it('walls community pages, agent pages and the safety placeholder, not the person’s own', () => {
    const own = jsAnimationFromHtml(page);
    expect(jsAnimationWalled(own)).toBe(false);
    expect(jsAnimationWalled({ ...own, origin: mcpSketchOrigin('x') })).toBe(true);
    expect(jsAnimationWalled({ ...own, origin: { ...mcpSketchOrigin('x'), kind: 'community', importedFrom: 'community' } })).toBe(true);
    expect(jsAnimationWalled({ ...own, removedForSafety: { sha256: 'a', reason: 'b' } })).toBe(true);
  });

  it('runs an agent page’s trial in the walled session', async () => {
    await trialRunJSAnimation({ ...jsAnimationFromHtml(page), origin: mcpSketchOrigin('Check') }, 200);
    const [cmd, args] = bridge.invoke.mock.calls.at(-1)!;
    expect(cmd).toBe('js_source_trial');
    expect(args.walled).toBe(true);
    await trialRunJSAnimation(jsAnimationFromHtml(page), 200);
    expect(bridge.invoke.mock.calls.at(-1)![1].walled).toBe(false);
  });
});
