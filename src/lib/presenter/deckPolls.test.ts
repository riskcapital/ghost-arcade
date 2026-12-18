import { describe, expect, it, vi } from 'vitest';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage } from './deckPage';
import { POLL_SERVICE_URL, deckPolls, qrPath, runDeckPolls } from './deckPolls';

function deck() {
  return normalizeDeck({
    slides: [
      { layout: 'title', elements: [] },
      { layout: 'blank', elements: [{ id: 'p1', kind: 'poll', question: 'Which next?', options: ['A', 'B', 'C'] }] },
      { layout: 'blank', elements: [{ id: 'p2', kind: 'poll', question: '', options: ['A', 'B'] }] },
    ],
  }).deck;
}

describe('audience polls', () => {
  it('a poll element survives normalizing, with at least two answers', () => {
    const d = deck();
    expect(d.slides[1].elements[0]).toMatchObject({ kind: 'poll', question: 'Which next?', options: ['A', 'B', 'C'], qr: true, pulse: true });
    const one = normalizeDeck({ slides: [{ elements: [{ kind: 'poll', question: 'Q', options: ['Only'] }] }] }).deck.slides[0].elements[0];
    expect(one.kind === 'poll' && one.options).toEqual(['Only', 'Yes']);
    // A poll without a question is not opened.
    expect(deckPolls(d).map((p) => p.element.id)).toEqual(['p1']);
  });

  it('draws a QR code as one path', () => {
    const q = qrPath('https://ghostarcade.live/p/ABC234');
    expect(q.size).toBeGreaterThanOrEqual(25);
    expect(q.d).toMatch(/^(M\d+ \d+h1v1h-1z)+$/);
  });

  it('opens each poll once, reads counts only for the slide that is up, and closes them when the show ends', async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
      if (init?.method === 'POST') return new Response(JSON.stringify({ code: 'ABC234', hostKey: 'k'.repeat(32), url: 'https://ghostarcade.live/p/ABC234' }), { status: 201 });
      if (init?.method === 'PATCH') return new Response('{"ok":true}');
      return new Response(JSON.stringify({ counts: [3, 1, 0], status: 'open' }));
    }) as unknown as typeof fetch;
    let slide = 0;
    const sent: unknown[] = [];
    const run = runDeckPolls(deck(), () => ({ slide }), (m) => sent.push(m), fetcher);
    await vi.waitFor(() => expect(run.opened.size).toBe(1));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(calls[0].url).toBe(`${POLL_SERVICE_URL}/api/polls`);
    expect(JSON.parse(calls[0].body!)).toEqual({ question: 'Which next?', options: ['A', 'B', 'C'] });
    // The pages get the link and its QR code at once.
    expect(sent[0]).toMatchObject({ ghostDeckPoll: { id: 'p1', url: 'https://ghostarcade.live/p/ABC234', label: 'ghostarcade.live/p/ABC234' } });
    // Slide 0 is up: no counts read yet.
    expect(calls.some((c) => c.method === 'GET')).toBe(false);
    run.stop();
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toBe(`${POLL_SERVICE_URL}/api/polls/ABC234`);
    expect(JSON.parse(patch.body!)).toMatchObject({ status: 'closed' });
    slide = 1;
  });

  it('the page has the poll, with made-up votes in the editor', () => {
    const page = buildDeckPage(deck());
    expect(page).toContain('poll-wrap');
    expect(page).toContain('ghostDeckPoll');
  });
});

describe('poll ownership with a slow site', () => {
  it('a 4 s create with a stop at 2 s: one create, no messages after stop, the late poll closed', async () => {
    vi.useFakeTimers();
    const { runDeckPolls } = await import('./deckPolls');
    const calls: Array<{ url: string; method: string }> = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET' });
      if (init?.method === 'POST') {
        await new Promise((r) => setTimeout(r, 4000));
        return { ok: true, status: 200, json: async () => ({ code: 'ABC', hostKey: 'k', url: 'https://x/p/ABC' }) };
      }
      return { ok: true, status: 200, json: async () => ({ counts: [1, 2], status: 'open' }) };
    }) as unknown as typeof fetch;
    const deck = { slides: [{ elements: [{ kind: 'poll', id: 'p1', question: 'Q?', options: ['a', 'b'] }] }] } as never;
    const sent: unknown[] = [];
    const run = runDeckPolls(deck, () => ({ slide: 0 }), (m) => sent.push(m), fetcher);
    await vi.advanceTimersByTimeAsync(2000);
    run.stop();
    await vi.advanceTimersByTimeAsync(4000);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(sent).toHaveLength(0);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
    vi.useRealTimers();
  });
});
