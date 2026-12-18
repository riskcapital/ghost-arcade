/**
 * Audience polls in the show. When a deck is presented, each poll on it is
 * opened on the website (one call; the site gives a code, the link phones
 * vote at, and a key only this app holds). While a poll's slide is up, its
 * counts are read every second and a half and sent to the deck's pages,
 * which draw the bars filling up. When the show ends, voting closes.
 *
 * The site is ghostarcade.live for now; set VITE_POLL_SERVICE_URL to move it.
 */
import QRCode from 'qrcode';
import type { DeckPollElement, PresentationDeck } from './deckTypes';

const ENV_URL = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_POLL_SERVICE_URL;
export const POLL_SERVICE_URL = (ENV_URL || 'https://ghostarcade.live').replace(/\/+$/, '');

export interface OpenPoll {
  code: string;
  hostKey: string;
  url: string;
  qr: { size: number; d: string };
  /** The link as people can type it, without https://. */
  label: string;
}

/** A QR code as one SVG path of its dark squares (with a quiet border of 2). */
export function qrPath(text: string): { size: number; d: string } {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const pad = 2;
  const parts: string[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (qr.modules.get(x, y)) parts.push(`M${x + pad} ${y + pad}h1v1h-1z`);
    }
  }
  return { size: n + pad * 2, d: parts.join('') };
}

/** Polls on a deck, ready to open (a question and two answers at least). */
export function deckPolls(deck: PresentationDeck): { slide: number; element: DeckPollElement }[] {
  const out: { slide: number; element: DeckPollElement }[] = [];
  deck.slides.forEach((s, slide) => {
    for (const e of s.elements) if (e.kind === 'poll' && e.question.trim() && e.options.length >= 2) out.push({ slide, element: e });
  });
  return out;
}

async function openPoll(el: DeckPollElement, fetcher: typeof fetch, key: string): Promise<OpenPoll> {
  const r = await fetcher(`${POLL_SERVICE_URL}/api/polls`, {
    method: 'POST',
    // One key per show and poll: a retried open is the same poll to the site.
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ question: el.question, options: el.options }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || typeof body.code !== 'string' || typeof body.url !== 'string') throw new Error(body.error || `The poll could not be opened (${r.status}).`);
  return { code: body.code, hostKey: body.hostKey, url: body.url, qr: qrPath(body.url), label: body.url.replace(/^https?:\/\//, '') };
}

export interface PollRun {
  stop: () => void;
  /** The polls opened so far, by element id; and the last problem, if any. */
  opened: Map<string, OpenPoll>;
  error: () => string;
}

/**
 * Run a deck's polls for one show. `step` says which slide is up; counts are
 * read only for polls on it (the others already show their QR code). `send`
 * hands a message to every page drawing the deck.
 */
export function runDeckPolls(deck: PresentationDeck, step: () => { slide: number }, send: (message: unknown) => void, fetcher: typeof fetch = fetch): PollRun {
  const polls = deckPolls(deck);
  const opened = new Map<string, OpenPoll>();
  /** Opens under way, by element: a poll is never created twice. */
  const opening = new Map<string, Promise<void>>();
  const session = Math.random().toString(36).slice(2) + Date.now().toString(36);
  /** Count reads in flight, aborted on stop. */
  const reads = new AbortController();
  let stopped = false;
  let busy = false;
  let error = '';
  let timer: ReturnType<typeof setInterval> | null = null;

  const close = (p: OpenPoll) => {
    void fetcher(`${POLL_SERVICE_URL}/api/polls/${p.code}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostKey: p.hostKey, status: 'closed' }),
    }).catch(() => {});
  };

  function open(element: DeckPollElement): Promise<void> {
    const running = opening.get(element.id);
    if (running) return running;
    const attempt = openPoll(element, fetcher, `${session}:${element.id}`)
      .then((p) => {
        // Created after the show stopped: close it, say nothing.
        if (stopped) { close(p); return; }
        opened.set(element.id, p);
        send({ ghostDeckPoll: { id: element.id, url: p.url, label: p.label, qr: p.qr } });
        error = '';
      }, (err) => {
        if (!stopped) error = err instanceof Error ? err.message : String(err);
      })
      .finally(() => { opening.delete(element.id); });
    opening.set(element.id, attempt);
    return attempt;
  }

  async function tick() {
    // One tick at a time: a slow site never stacks reads or opens.
    if (stopped || busy) return;
    busy = true;
    try {
      // Opened as needed (a poll that failed is tried again).
      await Promise.all(polls.filter(({ element }) => !opened.has(element.id)).map(({ element }) => open(element)));
      const now = step().slide;
      for (const { slide, element } of polls) {
        const p = opened.get(element.id);
        if (!p || slide !== now || stopped) continue;
        try {
          const r = await fetcher(`${POLL_SERVICE_URL}/api/polls/${p.code}`, { cache: 'no-store', signal: reads.signal });
          if (!r.ok || stopped) continue;
          const body = await r.json();
          if (stopped) return;
          // The QR comes along each time: a page that reloaded gets it back.
          send({ ghostDeckPoll: { id: element.id, url: p.url, label: p.label, qr: p.qr, counts: body.counts, status: body.status } });
        } catch { /* the next tick tries again */ }
      }
    } finally {
      busy = false;
    }
  }

  if (polls.length) {
    void tick();
    timer = setInterval(() => void tick(), 1500);
  }

  return {
    opened,
    error: () => error,
    stop() {
      if (stopped) return;
      stopped = true;
      if (timer) clearInterval(timer);
      reads.abort();
      // Count reads stop now. An open still in flight is left to finish so
      // a poll the site did create is closed (above), not left open.
      for (const p of opened.values()) close(p);
    },
  };
}
