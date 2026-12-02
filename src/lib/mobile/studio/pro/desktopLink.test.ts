import { describe, expect, it } from 'vitest';
import { desktopBrush, socketFromLink, streamsToDesktop } from './desktopLink';

describe('desktop link', () => {
  it('reads the desktop socket and code from a pairing link, local network only', () => {
    expect(socketFromLink('http://192.168.1.20:5173/?pair=ABCD-1234-EFGH&ws=9001')).toEqual({ url: 'ws://192.168.1.20:9001/', token: 'ABCD1234EFGH', host: '192.168.1.20' });
    expect(socketFromLink('http://studio.local/?pair=ABCD1234').url).toBe('ws://studio.local:9001/');
    expect(() => socketFromLink('http://example.com/?pair=ABCD1234')).toThrow(/local network/);
    expect(() => socketFromLink('not a link')).toThrow();
  });
  it('sends a Paint brush as the desktop light-painting brush, with pressure on', () => {
    const b = desktopBrush({ brush: 'neon', color: [1, 0.5, 0], size: 14, opacity: 1 }, 1920);
    expect(b).toMatchObject({ type: 'neon', color: [255, 128, 0], size: 14, pressureSensitive: true, pressureSensitivity: true });
    expect(desktopBrush({ brush: 'glow', color: [1, 1, 1], size: 800, opacity: 1 }, 3840).size).toBe(100);
    expect(streamsToDesktop('smudge')).toBe(false);
    expect(streamsToDesktop('erase-soft')).toBe(false);
    expect(streamsToDesktop('fire')).toBe(true);
  });
});
