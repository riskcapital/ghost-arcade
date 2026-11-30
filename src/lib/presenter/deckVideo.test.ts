import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage, deckForPage, deckVideoUrl } from './deckPage';
import { deckPowerPoint } from './deckExport';

const video = (o: Record<string, unknown> = {}) => ({ kind: 'video', src: 'C:\\Users\\me\\Videos\\Launch day #2.mp4', name: 'Launch day #2.mp4', rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, ...o });

describe('videos on slides', () => {
  it('keeps a video with its file, and settles its trim', () => {
    const { deck } = normalizeDeck({ slides: [{ elements: [
      video({ loop: true, start: 2, end: 1, fit: 'contain' }),
      video({ src: 'javascript:alert(1)' }),
      video({ src: '' }),
    ] }] });
    const [v, bad, none] = deck.slides[0].elements;
    expect(v).toMatchObject({ kind: 'video', name: 'Launch day #2.mp4', fit: 'contain', loop: true, muted: false, start: 2 });
    expect(v.kind === 'video' && v.end).toBeFalsy();
    expect(bad).toMatchObject({ kind: 'video', src: '' });
    expect(none.kind).toBe('text');
  });

  it('plays from the app’s own file address, with odd names made safe', () => {
    expect(deckVideoUrl('C:\\Users\\me\\Videos\\Launch day #2.mp4')).toBe('ghost-asset://localhost/C:/Users/me/Videos/Launch%20day%20%232.mp4');
    expect(deckVideoUrl('/home/me/clip?.webm')).toBe('ghost-asset://localhost/home/me/clip%3F.webm');
    const { deck } = normalizeDeck({ slides: [{ elements: [video()] }] });
    const page = deckForPage(deck) as unknown as { slides: { elements: { url?: string }[] }[] };
    expect(page.slides[0].elements[0].url).toMatch(/^ghost-asset:\/\/localhost\/C:\//);
    expect(buildDeckPage(deck)).toContain('VIDEOS.push');
  });

  it('goes into a PowerPoint as a video, or as its name when it could not be read', async () => {
    const { deck } = normalizeDeck({ slides: [{ elements: [video({ id: 'v1' }), video({ id: 'v2', name: 'Missing.mov' })] }] });
    const videos = new Map([['v1', { data: 'video/mp4;base64,AAAAIGZ0eXBpc29t', extn: 'mp4' }]]);
    const files = unzipSync(await deckPowerPoint(deck, { videos }));
    expect(Object.keys(files).some((f) => /^ppt\/media\/.*\.mp4$/.test(f))).toBe(true);
    expect(strFromU8(files['ppt/slides/slide1.xml'])).toContain('Video: Missing.mov');
  });
});

describe('videos in the web page', () => {
  it('go inside the page when given, and play from there', async () => {
    const { deckWebPage } = await import('./deckExport');
    const { deck } = normalizeDeck({ slides: [{ elements: [video({ id: 'v1' }), video({ id: 'v2' })] }] });
    const page = deckWebPage(deck, new Map([['v1', 'data:video/mp4;base64,AAAA']]));
    expect(page).toContain('data:video/mp4;base64,AAAA');
    // The other still points at the file (it says so if it can't be found).
    expect(page).toContain('ghost-asset://localhost/C:/Users/me/Videos/Launch%20day%20%232.mp4');
  });
});
