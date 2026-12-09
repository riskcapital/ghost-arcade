/**
 * The guided tour of Ghost Arcade Pro: eight steps across Map, Play, Paint, Show, the projector and
 * Desktop Link. Each step names the workspace it shows and the elements it lights up; the workspace
 * moves there and the spotlight finds them on the page. The geometry (cut-outs, where the card goes)
 * is kept here, free of the DOM, so it is unit tested.
 */
import type { ProView } from './proKeyboard';

export type TourStep = {
  id: string;
  /** The workspace the step shows; 'paint' opens Paint with the sample painting. */
  view: ProView | 'paint';
  /** CSS selectors of what the step lights up, the first one being where the card points. */
  anchors: string[];
  title: string;
  body: string;
  /** Short "try this" lines under the text. */
  tries: string[];
  /** In portrait the left column slides in for this step. */
  side?: boolean;
};

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'spaces', view: 'map', anchors: ['.pro-switch-views'],
    title: 'Four spaces',
    body: 'Map shapes your surfaces. Play mixes visuals live. Show runs a show made on the desktop. Paint is an animated Apple Pencil studio.',
    tries: ['⌘1 Map · ⌘2 Play · ⌘3 Show'],
  },
  {
    id: 'warp', view: 'map', anchors: ['.pro-frame', '.pro-canvas-tools'],
    title: 'Warp with precision',
    body: 'Drag any corner of the demo boxes to fit them to a wall. A hovering Pencil shows the point a press would pick, and the hand resting on the glass is ignored.',
    tries: ['Pencil double-tap or squeeze swaps Points and Draw', 'Arrows nudge 1 px, Shift 10 px, Option 0.1 px'],
  },
  {
    id: 'library', view: 'map', anchors: ['.pro-strip', '.pro-left'], side: true,
    title: 'Drag visuals onto surfaces',
    body: 'Drag a visual, an audio voice, a photo or a painting from the library onto any surface. The inspector on the right holds its shape, effects and masks.',
    tries: ['Tap a tile to put it on the selected surface'],
  },
  {
    id: 'play', view: 'play', anchors: ['.pro-centre', '.pro-tools', '[data-draw-live]'],
    title: 'Perform live',
    body: 'Tap pads to launch clips, crossfade the decks, sweep Flux over the picture or press Random. Draw paints straight over the program while it plays.',
    tries: ['Space holds the picture · B blacks out'],
  },
  {
    id: 'paint', view: 'paint', anchors: ['.paint-top'],
    title: 'Animated paint and stage lines',
    body: 'Neon, Fire and Aurora brushes move with the beat. Symmetry mirrors every stroke; hold still at the end of a stroke and it becomes a clean line or ellipse.',
    tries: ['Two-finger tap: undo · three-finger tap: redo', '[ ] size · E eraser · V select · 0 fit'],
  },
  {
    id: 'output', view: 'map', anchors: ['.pro-output', '.pro-bpm'],
    title: 'Projector and music',
    body: 'Plug a USB-C or HDMI adapter into the iPad and the projector shows the clean picture. Tap the tempo for tap tempo, the microphone or the player, and every visual follows the music.',
    tries: ['T puts a test grid on the projector'],
  },
  {
    id: 'link', view: 'map', anchors: ['.pro-link'],
    title: 'Desktop Link',
    body: 'Connect to Ghost Arcade on your computer over Wi-Fi to map its outputs with the Apple Pencil, with a crosshair on the wall, or to send stage lines and drawing to it live.',
    tries: ['Edit the desktop appears in Map once linked'],
  },
  {
    id: 'show', view: 'show', anchors: ['.show-start-actions', '[data-go]', '.pro-tools'],
    title: 'Run full shows safely',
    body: 'Open a .ghostshow from the desktop (AirDrop or Files), fire cues with GO or Enter, and Lock the screen so only GO, Back, Hold and Blackout work during the show.',
    tries: ['Try the sample show to see one run'],
  },
];

export type Rect = { x: number; y: number; w: number; h: number };

/**
 * Page rects into the overlay's own pixels. Under Settings → Interface size (CSS zoom) WebKit may
 * report rects zoomed while fixed positions are laid out unzoomed; `factor` is what a probe at a
 * known position measured (1 where nothing needs fixing).
 */
export function normalizeRect(r: { left: number; top: number; width: number; height: number }, factor = 1): Rect {
  const f = factor > 0 ? factor : 1;
  return { x: r.left / f, y: r.top / f, w: r.width / f, h: r.height / f };
}

/** A cut-out around `r`, padded and kept inside the screen. Null when nothing of it is on screen. */
export function cutout(r: Rect, screen: { w: number; h: number }, pad = 6): Rect | null {
  const x0 = Math.max(0, r.x - pad), y0 = Math.max(0, r.y - pad);
  const x1 = Math.min(screen.w, r.x + r.w + pad), y1 = Math.min(screen.h, r.y + r.h + pad);
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Where the card goes: beside the target where there is room (below, above, right, left, in that
 * order), else centred low on the screen. Always fully on screen with a margin.
 */
export function cardPlace(target: Rect | null, card: { w: number; h: number }, screen: { w: number; h: number }, gap = 14, margin = 12): { x: number; y: number } {
  const clampX = (x: number) => Math.max(margin, Math.min(screen.w - card.w - margin, x));
  const clampY = (y: number) => Math.max(margin, Math.min(screen.h - card.h - margin, y));
  if (!target) return { x: clampX((screen.w - card.w) / 2), y: clampY(screen.h - card.h - 48) };
  const cx = target.x + target.w / 2, cy = target.y + target.h / 2;
  if (target.y + target.h + gap + card.h + margin <= screen.h) return { x: clampX(cx - card.w / 2), y: target.y + target.h + gap };
  if (target.y - gap - card.h >= margin) return { x: clampX(cx - card.w / 2), y: target.y - gap - card.h };
  if (target.x + target.w + gap + card.w + margin <= screen.w) return { x: target.x + target.w + gap, y: clampY(cy - card.h / 2) };
  if (target.x - gap - card.w >= margin) return { x: target.x - gap - card.w, y: clampY(cy - card.h / 2) };
  // The target fills the screen (the program, Paint): the card sits over it, low and centred.
  return { x: clampX(cx - card.w / 2), y: clampY(screen.h - card.h - 48) };
}
