/**
 * Pure parts of Ghost Arcade Pro's Desktop Link: the desktop's WebSocket from a pairing link, and a
 * Paint brush as the desktop's light-painting brush (the wire protocol every released desktop speaks).
 */
import { isLocalNetworkHost, parseCompanionLink } from '../companionLink';
import { brushById } from './paint/brushes';

export type LinkTarget = { url: string; token: string; host: string };

/** The desktop's socket (ws://host:port/) and pairing code from a scanned or pasted pairing link. */
export function socketFromLink(raw: string): LinkTarget {
  const page = new URL(parseCompanionLink(raw));
  const token = page.searchParams.get('pair') || '';
  const port = page.searchParams.get('ws') || '9001';
  const host = page.hostname;
  if (!isLocalNetworkHost(host)) throw Error('Ghost Arcade only links with a desktop on the same Wi-Fi.');
  return { url: `ws://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}/`, token, host: host.replace(/^\[|\]$/g, '') };
}

/** The desktop light-painting brush kinds a Paint brush streams as. */
const KIND: Record<string, string> = {
  neon: 'neon', glow: 'glow', lightline: 'glow', fire: 'flame', aurora: 'ribbon', glitter: 'particle',
  ink: 'calligraphy', fineliner: 'calligraphy', brushpen: 'calligraphy', marker: 'marker', airbrush: 'spray', wash: 'watercolor',
  pencil: 'paintbrush', charcoal: 'paintbrush',
};

/** True for brushes that make light on the desktop (blend, smudge and erase brushes stay on the iPad). */
export const streamsToDesktop = (brushId: string) => brushId in KIND;

/** A Paint stroke's brush as the desktop's LightPaintingBrush (colour 0–255, size 1–100). */
export function desktopBrush(o: { brush: string; color: [number, number, number]; size: number; opacity: number }, paintingWidth: number) {
  const b = brushById(o.brush);
  // Paint sizes are painting pixels; the desktop's are pixels at 1920 wide.
  const size = Math.max(1, Math.min(100, Math.round((o.size * 1920) / Math.max(64, paintingWidth))));
  return {
    type: KIND[o.brush] ?? 'glow',
    color: o.color.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255)) as [number, number, number],
    secondaryColor: null,
    size,
    opacity: Math.max(0.02, Math.min(1, o.opacity)),
    glow: b.blend === 'add' ? 2 : 0.6,
    softness: Math.max(0, Math.min(1, 1 - b.hardness)),
    jitter: 0,
    taper: b.taper > 0,
    pressureSensitive: true,
    // Read by desktops before the field's name was fixed.
    pressureSensitivity: true,
    smoothing: Math.max(0, Math.min(1, b.smoothing)),
    speed: 1,
  };
}
