<script lang="ts">
  /**
   * Stage Presenter: the slide being edited. The slide plays in a frame (the
   * same page the layer runs, loaded once and sent each edit live), and a
   * layer over it does the editing as in Keynote: click to select, drag to
   * move, handles to resize with snapping guides, double-click text to type
   * on the slide, Delete, arrows, copy and paste.
   */
  import { onDestroy, onMount } from 'svelte';
  import { buildDeckPage, deckLiveUpdate } from '../../presenter/deckPage';
  import { deckFontFaces, deckFontStack, deckFontsLoaded, loadDeckFonts, DECK_FONTS } from '../../presenter/deckFonts';
  import { slideBuildCount } from '../../presenter/deckSteps';
  import { DECK_TEXT_SIZES, newDeckId, type DeckElement, type DeckRect, type PresentationDeck } from '../../presenter/deckTypes';
  import { deckStage, isMultiScreen } from '../../presenter/deckStage';
  import { canRestack, hitElement, restack, type DeckArrange } from '../../presenter/deckArrange';
  import { markField, markForKey, type DeckMark } from '../../presenter/deckRich';

  interface Props {
    deck: PresentationDeck;
    slideIndex: number;
    selectedId: string | null;
    version: number;
    /** Bump to play the slide's builds in the frame. */
    playRequest: number;
    /** Keyboard shortcuts are live (the editor is open and nothing covers it). */
    active: boolean;
    onchange: () => void;
    onplaying: (playing: boolean) => void;
    onshadererror: (message: string) => void;
  }
  let { deck = $bindable(), slideIndex, selectedId = $bindable(), version, playRequest, active, onchange, onplaying, onshadererror }: Props = $props();

  let frame = $state<HTMLIFrameElement | null>(null);
  let box = $state<HTMLDivElement | null>(null);
  // The pointer is captured by the editing layer itself. Captured by the box
  // around it, the release went to the box, the drag never ended, and the
  // element went on following the mouse.
  let overlay = $state<HTMLDivElement | null>(null);
  let W = $state(1);
  let H = $state(1);
  let availW = $state(800);
  let availH = $state(450);
  // The biggest slide that fits, at the deck's shape.
  const fitSize = $derived.by(() => {
    const aspect = deck.aspect.width / deck.aspect.height;
    let w = Math.max(100, availW - 8);
    let h = w / aspect;
    if (h > availH - 28) { h = Math.max(60, availH - 28); w = h * aspect; }
    return { w: Math.floor(w), h: Math.floor(h) };
  });
  // Zoom: 1 fits the whole slide. A wide stage (three screens) fits so small
  // that its text can't be edited, so each screen has a button that zooms
  // straight to it; Ctrl + scroll zooms too, and the canvas scrolls.
  let zoom = $state(1);
  let focus = $state<string | null>(null);
  let wrap = $state<HTMLDivElement | null>(null);
  const shown = $derived({ w: Math.round(fitSize.w * zoom), h: Math.round(fitSize.h * zoom) });
  // What 100% means: the slide at its own pixel size.
  const actual = $derived(Math.round((shown.w / deck.aspect.width) * 100));
  function setZoom(next: number, keepFocus = false) {
    zoom = Math.max(1, Math.min(12, next));
    if (!keepFocus) focus = null;
  }
  function zoomTo(rect: { x: number; y: number; w: number; h: number } | null, id: string | null) {
    if (!rect) { setZoom(1); return; }
    const z = Math.min((availW - 24) / (fitSize.w * rect.w), (availH - 40) / (fitSize.h * rect.h));
    setZoom(z, true);
    focus = id;
    // Once the canvas has its new size, the screen goes in the middle of the view.
    requestAnimationFrame(() => {
      if (!wrap) return;
      const w = fitSize.w * zoom, h = fitSize.h * zoom;
      wrap.scrollLeft = rect.x * w - (wrap.clientWidth - rect.w * w) / 2;
      wrap.scrollTop = rect.y * h - (wrap.clientHeight - rect.h * h) / 2;
    });
  }
  function onWheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    // Zoom about the pointer: the spot under it stays under it.
    const r = wrap?.getBoundingClientRect();
    const before = zoom;
    setZoom(zoom * Math.exp(-e.deltaY * 0.0015));
    if (!wrap || !r || zoom === before) return;
    const k = zoom / before;
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const left = (wrap.scrollLeft + px) * k - px, top = (wrap.scrollTop + py) * k - py;
    requestAnimationFrame(() => { if (wrap) { wrap.scrollLeft = left; wrap.scrollTop = top; } });
  }
  // A new deck shape (stage set up): back to the whole slide.
  let lastShape = '';
  $effect(() => {
    const key = `${deck.aspect.width}x${deck.aspect.height}`;
    if (key !== lastShape) { lastShape = key; zoom = 1; focus = null; }
  });
  let loaded = $state(false);
  // The frame is built once; edits reach it as messages. If the typefaces
  // were not read yet, it is built once more when they are.
  let initialPage = $state(buildDeckPage($state.snapshot(deck) as PresentationDeck, { allFonts: true }));
  if (!deckFontsLoaded()) {
    void loadDeckFonts().then(() => {
      loaded = false;
      initialPage = buildDeckPage($state.snapshot(deck) as PresentationDeck, { allFonts: true });
    });
  }

  const slide = $derived(deck.slides[Math.min(slideIndex, deck.slides.length - 1)]);
  const selected = $derived(slide?.elements.find((e) => e.id === selectedId) ?? null);
  // More than one: Shift-click or a box dragged over the slide adds to the
  // selection. The first is the one the side panel shows; all of them move,
  // line up and go together.
  let extra = $state<string[]>([]);
  const group = $derived.by(() => {
    if (!slide || !selectedId) return [] as DeckElement[];
    const ids = [selectedId, ...extra.filter((id) => id !== selectedId)];
    return ids.map((id) => slide!.elements.find((e) => e.id === id)).filter((e): e is DeckElement => !!e);
  });
  let lastSlide = -1;
  $effect(() => {
    // Another slide, or nothing selected: just the one again.
    if (slideIndex !== lastSlide) { lastSlide = slideIndex; extra = []; }
    if (!selectedId && extra.length) extra = [];
  });
  let marquee = $state<{ from: { x: number; y: number }; to: { x: number; y: number }; add: boolean } | null>(null);
  let hoverId = $state<string | null>(null);

  // ── Talking to the frame ──────────────────────────────────────────────
  function post(data: unknown) {
    frame?.contentWindow?.postMessage(data, '*');
  }
  let playing = false;
  let playTimer: ReturnType<typeof setInterval> | null = null;
  let playStart: ReturnType<typeof setTimeout> | null = null;
  function stopPlay() {
    if (playTimer) clearInterval(playTimer);
    if (playStart) clearTimeout(playStart);
    playTimer = null;
    playStart = null;
    if (playing) { playing = false; onplaying(false); }
  }
  function showStill() {
    post({ ghostDeck: { slide: slideIndex, build: 999, instant: true } });
  }
  function sendDeck() {
    post({ ghostDeckLoad: deckLiveUpdate($state.snapshot(deck) as PresentationDeck) });
    showStill();
  }
  $effect(() => {
    void version;
    if (loaded) { stopPlay(); sendDeck(); }
  });
  $effect(() => {
    void slideIndex;
    if (loaded) { stopPlay(); showStill(); }
  });
  let lastPlay = 0;
  $effect(() => {
    if (!loaded || playRequest === lastPlay) return;
    lastPlay = playRequest;
    if (!slide) return;
    stopPlay();
    playing = true;
    onplaying(true);
    const last = slideBuildCount(slide);
    const at = slideIndex;
    let build = 0;
    const builds = () => {
      playTimer = setInterval(() => {
        build++;
        if (build > last) { stopPlay(); return; }
        post({ ghostDeck: { slide: at, build, instant: false } });
      }, 1300);
    };
    // The slide arrives as it will in the show: from the one before, with its transition.
    if (at > 0 && slide.transition !== 'none') {
      post({ ghostDeck: { slide: at - 1, build: 999, instant: true } });
      playStart = setTimeout(() => {
        playStart = null;
        post({ ghostDeck: { slide: at, build: 0, instant: false } });
        builds();
      }, 600);
    } else {
      post({ ghostDeck: { slide: at, build: 0, instant: false, replay: true } });
      builds();
    }
  });
  function onFrameMessage(event: MessageEvent) {
    if (!frame || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data && typeof data === 'object' && 'ghostDeckShaderError' in data) {
      onshadererror(`The background shader did not compile: ${String(data.ghostDeckShaderError?.log ?? '').slice(0, 400)}`);
    }
  }

  // The typefaces in this window too, for typing on the slide.
  onMount(() => {
    const style = document.createElement('style');
    style.dataset.deckFonts = '1';
    style.textContent = deckFontFaces(DECK_FONTS.map((f) => f.id));
    document.head.appendChild(style);
    return () => style.remove();
  });
  onDestroy(stopPlay);

  // ── Geometry ──────────────────────────────────────────────────────────
  function pointNorm(e: PointerEvent | MouseEvent) {
    const r = box!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }
  function hit(p: { x: number; y: number }): DeckElement | null {
    return slide ? hitElement(slide.elements, p) : null;
  }

  type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
  const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  let drag: { mode: Handle; id: string; start: DeckRect; from: { x: number; y: number }; moved: boolean; others: { id: string; start: DeckRect }[] } | null = null;
  let guides = $state<{ x: number[]; y: number[] }>({ x: [], y: [] });

  // The stage's screens, drawn over a deck shown on more than one.
  const screens = $derived(isMultiScreen(deck) ? deckStage(deck).screens : []);

  function snapLines(exclude: string | Set<string>) {
    const skip = typeof exclude === 'string' ? new Set([exclude]) : exclude;
    const xs = [0, 0.08, 0.5, 0.92, 1];
    const ys = [0, 0.08, 0.5, 0.92, 1];
    // Each screen's edges, margins and middle.
    for (const s of screens) {
      const r = s.rect;
      const mx = r.w * 0.08;
      const my = r.h * 0.08;
      xs.push(r.x, r.x + mx, r.x + r.w / 2, r.x + r.w - mx, r.x + r.w);
      ys.push(r.y, r.y + my, r.y + r.h / 2, r.y + r.h - my, r.y + r.h);
    }
    for (const e of slide?.elements ?? []) {
      if (skip.has(e.id)) continue;
      xs.push(e.rect.x, e.rect.x + e.rect.w / 2, e.rect.x + e.rect.w);
      ys.push(e.rect.y, e.rect.y + e.rect.h / 2, e.rect.y + e.rect.h);
    }
    return { xs, ys };
  }
  function snap(value: number, lines: number[], threshold: number): { value: number; line: number | null } {
    let best: number | null = null;
    let dist = threshold;
    for (const l of lines) { const d = Math.abs(l - value); if (d < dist) { dist = d; best = l; } }
    return { value: best ?? value, line: best };
  }

  // A second press on the same text soon after the first types on it. Done
  // here rather than with dblclick, which the press's preventDefault stops.
  let lastPress = { id: '', at: 0 };
  function onPointerDown(e: PointerEvent) {
    if (editing) commitEdit();
    menu = null;
    if (e.button !== 0 || !box) return;
    const target = e.target as HTMLElement;
    const handle = target.dataset.handle as Handle | undefined;
    const p = pointNorm(e);
    if (!handle) {
      const under = hit(p);
      const now = performance.now();
      if (under && under.kind === 'text' && lastPress.id === under.id && now - lastPress.at < 450) {
        lastPress = { id: '', at: 0 };
        startEdit(under.id);
        e.preventDefault();
        return;
      }
      lastPress = { id: under?.id ?? '', at: now };
    }
    // Shift-click adds an element to the selection, or takes it out.
    if (!handle && e.shiftKey) {
      const top = hit(p);
      if (top) {
        if (top.id === selectedId) { selectedId = extra[0] ?? null; extra = extra.slice(1); }
        else if (extra.includes(top.id)) extra = extra.filter((id) => id !== top.id);
        else if (!selectedId) selectedId = top.id;
        else extra = [...extra, top.id];
        e.preventDefault();
        return;
      }
    }
    // A press on empty slide starts a box: what it takes in is selected.
    const inGroup = (x: DeckElement | null) => !!x && group.length > 1 && group.some((g) => g.id === x.id);
    if (!handle && !hit(p)) {
      marquee = { from: p, to: p, add: e.shiftKey };
      if (!e.shiftKey) { selectedId = null; extra = []; }
      try { overlay?.setPointerCapture(e.pointerId); } catch { /* moves still arrive over the slide */ }
      e.preventDefault();
      return;
    }
    let el: DeckElement | null = null;
    if (handle && selected) el = selected;
    else if (inGroup(hit(p))) el = hit(p);
    else {
      // The selected element keeps the press (so it can be dragged out from
      // under others), unless something smaller sits on top where it was pressed.
      const top = hit(p);
      // A locked one doesn't: clicks go through it.
      const inSelected = !!selected && !selected.locked && p.x >= selected.rect.x && p.x <= selected.rect.x + selected.rect.w && p.y >= selected.rect.y && p.y <= selected.rect.y + selected.rect.h;
      const area = (x: DeckElement) => x.rect.w * x.rect.h;
      el = inSelected && (!top || top.id === selected!.id || area(top) >= area(selected!)) ? selected : top;
      selectedId = el?.id ?? null;
      extra = [];
    }
    if (!el || el.locked) { e.preventDefault(); return; }
    const moving = (handle ?? 'move') === 'move';
    const others = moving ? group.filter((g) => g.id !== el!.id && !g.locked).map((g) => ({ id: g.id, start: { ...g.rect } })) : [];
    drag = { mode: handle ?? 'move', id: el.id, start: { ...el.rect }, from: p, moved: false, others };
    try { overlay?.setPointerCapture(e.pointerId); } catch { /* moves still arrive over the slide */ }
    e.preventDefault();
  }

  function onPointerMove(e: PointerEvent) {
    if (!box) return;
    // No button held: whatever drag was going is over, even if its release
    // never arrived (let go outside the window, or the capture was lost).
    // An element must never go on following the mouse.
    if ((drag || marquee) && e.buttons === 0) { onPointerUp(e); return; }
    const p = pointNorm(e);
    if (marquee) { marquee = { ...marquee, to: p }; return; }
    if (!drag) { hoverId = hit(p)?.id ?? null; return; }
    const el = slide?.elements.find((x) => x.id === drag!.id);
    if (!el) return;
    const dx = p.x - drag.from.x;
    const dy = p.y - drag.from.y;
    if (!drag.moved && Math.abs(dx) * W < 3 && Math.abs(dy) * H < 3) return;
    drag.moved = true;
    const s = drag.start;
    const { xs, ys } = snapLines(new Set([el.id, ...drag.others.map((o) => o.id)]));
    const tx = 6 / W, ty = 6 / H;
    const gx: number[] = [], gy: number[] = [];
    let r = { ...s };
    if (drag.mode === 'move') {
      r.x = s.x + dx; r.y = s.y + dy;
      if (!e.altKey) {
        // Snap whichever edge or centre is closest.
        const nearest = <T extends { d: number }>(list: T[]) => list.reduce<T | null>((best, c) => (!best || c.d < best.d ? c : best), null);
        const ex = [r.x, r.x + r.w / 2, r.x + r.w];
        const cand = nearest(ex.map((v, i) => ({ i, ...snap(v, xs, tx), d: 0 })).filter((c) => c.line !== null).map((c) => ({ ...c, d: Math.abs(c.value - ex[c.i]) })));
        if (cand) { r.x += cand.value - ex[cand.i]; gx.push(cand.line!); }
        const ey = [r.y, r.y + r.h / 2, r.y + r.h];
        const candY = nearest(ey.map((v, i) => ({ i, ...snap(v, ys, ty), d: 0 })).filter((c) => c.line !== null).map((c) => ({ ...c, d: Math.abs(c.value - ey[c.i]) })));
        if (candY) { r.y += candY.value - ey[candY.i]; gy.push(candY.line!); }
      }
    } else {
      const m = drag.mode;
      let x0 = s.x, y0 = s.y, x1 = s.x + s.w, y1 = s.y + s.h;
      if (m.includes('w')) x0 = s.x + dx;
      if (m.includes('e')) x1 = s.x + s.w + dx;
      if (m.includes('n')) y0 = s.y + dy;
      if (m.includes('s')) y1 = s.y + s.h + dy;
      if (!e.altKey) {
        if (m.includes('w')) { const v = snap(x0, xs, tx); x0 = v.value; if (v.line !== null) gx.push(v.line); }
        if (m.includes('e')) { const v = snap(x1, xs, tx); x1 = v.value; if (v.line !== null) gx.push(v.line); }
        if (m.includes('n')) { const v = snap(y0, ys, ty); y0 = v.value; if (v.line !== null) gy.push(v.line); }
        if (m.includes('s')) { const v = snap(y1, ys, ty); y1 = v.value; if (v.line !== null) gy.push(v.line); }
      }
      if (e.shiftKey && m.length === 2) {
        // Keep the shape: follow the wider change.
        const ratio = s.w / s.h;
        const w = x1 - x0, h = y1 - y0;
        if (Math.abs(w / s.w - 1) > Math.abs(h / s.h - 1)) { const nh = w / ratio; if (m.includes('n')) y0 = y1 - nh; else y1 = y0 + nh; }
        else { const nw = h * ratio; if (m.includes('w')) x0 = x1 - nw; else x1 = x0 + nw; }
      }
      const min = 0.02;
      r = { x: Math.min(x0, x1 - min), y: Math.min(y0, y1 - min), w: Math.max(min, x1 - x0), h: Math.max(min, y1 - y0) };
    }
    r.x = Math.max(-0.5, Math.min(1.5 - r.w, r.x));
    r.y = Math.max(-0.5, Math.min(1.5 - r.h, r.y));
    el.rect = r;
    guides = { x: gx, y: gy };
    post({ ghostDeckRect: { id: el.id, rect: r } });
    // The rest of the selection moves by as much.
    const mx = r.x - s.x, my = r.y - s.y;
    for (const o of drag.others) {
      const other = slide?.elements.find((x) => x.id === o.id);
      if (!other) continue;
      other.rect = { ...o.start, x: o.start.x + mx, y: o.start.y + my };
      post({ ghostDeckRect: { id: other.id, rect: other.rect } });
    }
  }

  function onPointerUp(e: PointerEvent) {
    if (marquee) {
      const m = marquee;
      marquee = null;
      try { overlay?.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      const x0 = Math.min(m.from.x, m.to.x), x1 = Math.max(m.from.x, m.to.x);
      const y0 = Math.min(m.from.y, m.to.y), y1 = Math.max(m.from.y, m.to.y);
      if (x1 - x0 < 0.005 && y1 - y0 < 0.005) return;
      // What the box touches.
      const taken = (slide?.elements ?? []).filter((el) => !el.locked && el.rect.x < x1 && el.rect.x + el.rect.w > x0 && el.rect.y < y1 && el.rect.y + el.rect.h > y0).map((el) => el.id);
      const ids = m.add ? [...new Set([...group.map((g) => g.id), ...taken])] : taken;
      selectedId = ids[0] ?? null;
      extra = ids.slice(1);
      return;
    }
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    guides = { x: [], y: [] };
    try { overlay?.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    if (moved) onchange();
  }

  // ── Lining up a selection ─────────────────────────────────────────────
  type Align = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
  function alignGroup(how: Align) {
    if (group.length < 2) return;
    const x0 = Math.min(...group.map((g) => g.rect.x)), x1 = Math.max(...group.map((g) => g.rect.x + g.rect.w));
    const y0 = Math.min(...group.map((g) => g.rect.y)), y1 = Math.max(...group.map((g) => g.rect.y + g.rect.h));
    for (const g of group) {
      if (g.locked) continue;
      const r = { ...g.rect };
      if (how === 'left') r.x = x0;
      if (how === 'right') r.x = x1 - r.w;
      if (how === 'center') r.x = (x0 + x1) / 2 - r.w / 2;
      if (how === 'top') r.y = y0;
      if (how === 'bottom') r.y = y1 - r.h;
      if (how === 'middle') r.y = (y0 + y1) / 2 - r.h / 2;
      g.rect = r;
    }
    onchange();
  }
  /** Equal space between them, the outer two staying where they are. */
  function spreadGroup(across: boolean) {
    if (group.length < 3) return;
    const key = across ? 'x' : 'y';
    const size = across ? 'w' : 'h';
    const list = group.slice().sort((a, b) => a.rect[key] - b.rect[key]);
    const start = list[0].rect[key];
    const end = Math.max(...list.map((g) => g.rect[key] + g.rect[size]));
    const gap = (end - start - list.reduce((n, g) => n + g.rect[size], 0)) / (list.length - 1);
    let at = start;
    for (const g of list) {
      if (!g.locked) g.rect = { ...g.rect, [key]: at };
      at += g.rect[size] + gap;
    }
    onchange();
  }

  // ── Typing on the slide ───────────────────────────────────────────────
  let editing = $state<string | null>(null);
  let editText = $state('');
  let editor = $state<HTMLTextAreaElement | null>(null);
  function startEdit(id: string) {
    const el = slide?.elements.find((x) => x.id === id);
    if (!el || el.kind !== 'text') return;
    selectedId = id;
    editing = id;
    editText = el.text;
    post({ ghostDeckHide: id });
    queueMicrotask(() => { editor?.focus(); editor?.select(); });
  }
  function commitEdit() {
    if (!editing) return;
    const el = slide?.elements.find((x) => x.id === editing);
    editing = null;
    post({ ghostDeckHide: null });
    if (el && el.kind === 'text' && el.text !== editText) { el.text = editText; onchange(); }
  }
  // Bold, italic and highlight on the chosen words while typing.
  function markEditor(e: Event, kind: DeckMark) {
    // Keep the typing open: the press must not take focus from it.
    e.preventDefault();
    e.stopPropagation();
    if (!editor) return;
    editText = markField(editor, kind);
    editor.focus();
  }
  function onTypingKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.stopPropagation(); commitEdit(); return; }
    const kind = markForKey(e);
    if (kind) markEditor(e, kind);
  }
  const marksStyle = $derived.by(() => {
    const el = editing ? slide?.elements.find((x) => x.id === editing) : null;
    if (!el) return '';
    // Above the text, or below it when it starts at the top of the slide.
    return el.rect.y > 0.08 ? `left:${el.rect.x * 100}%;top:calc(${el.rect.y * 100}% - 30px)` : `left:${el.rect.x * 100}%;top:calc(${(el.rect.y + el.rect.h) * 100}% + 4px)`;
  });
  const editStyle = $derived.by(() => {
    const el = editing ? slide?.elements.find((x) => x.id === editing) : null;
    if (!el || el.kind !== 'text') return '';
    const t = deck.theme;
    const size = (el.size ?? DECK_TEXT_SIZES[el.role]) * H / 100;
    const display = el.role === 'title' || el.role === 'quote';
    const lh = { title: 1.02, subtitle: 1.3, body: 1.45, bullets: 1.3, quote: 1.15, caption: 1.3 }[el.role];
    const weight = { title: 700, subtitle: 400, body: 400, bullets: 400, quote: 500, caption: 600 }[el.role];
    const color = el.role === 'caption' ? t.accent : el.role === 'subtitle' ? t.inkMuted : t.ink;
    return [
      `left:${el.rect.x * 100}%`, `top:${el.rect.y * 100}%`, `width:${el.rect.w * 100}%`, `height:${el.rect.h * 100}%`,
      `font-family:${deckFontStack(display ? t.displayFont : t.bodyFont)}`, `font-size:${size}px`, `line-height:${lh}`,
      `font-weight:${weight}`, `color:${color === 'transparent' ? '#fff' : color}`, `text-align:${el.align}`,
      el.role === 'caption' ? 'text-transform:uppercase;letter-spacing:.16em' : el.role === 'title' ? 'letter-spacing:-0.025em' : '',
    ].join(';');
  });

  // ── Keyboard ──────────────────────────────────────────────────────────
  let clipboard = $state.raw<DeckElement[] | null>(null);
  function typing(t: EventTarget | null) {
    const el = t as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  }
  function placeCopies(list: DeckElement[]) {
    if (!slide || !list.length) return;
    const copies = list.map((el) => {
      const copy = { ...structuredClone(el), id: newDeckId('el') };
      delete copy.moveId;
      copy.rect = { ...copy.rect, x: Math.min(0.95, copy.rect.x + 0.02), y: Math.min(0.95, copy.rect.y + 0.02) };
      return copy;
    });
    slide.elements.push(...copies);
    selectedId = copies[0].id;
    extra = copies.slice(1).map((c) => c.id);
    onchange();
  }
  const snapshotGroup = () => group.map((g) => structuredClone($state.snapshot(g) as DeckElement));
  function copySelection() { if (group.length) clipboard = snapshotGroup(); }
  function paste() { if (clipboard?.length) placeCopies(structuredClone(clipboard)); }
  function duplicate() { placeCopies(snapshotGroup()); }
  function removeSelection() {
    if (!slide) return;
    // Locked elements stay.
    const gone = new Set(group.filter((g) => !g.locked).map((g) => g.id));
    if (!gone.size) return;
    slide.elements = slide.elements.filter((x) => !gone.has(x.id));
    selectedId = null;
    extra = [];
    onchange();
  }
  function cut() { copySelection(); removeSelection(); }
  function selectAll() {
    if (!slide) return;
    const free = slide.elements.filter((x) => !x.locked);
    selectedId = free[0]?.id ?? null;
    extra = free.slice(1).map((x) => x.id);
  }
  function arrange(how: DeckArrange) {
    if (!slide || !group.length) return;
    const ids = group.map((g) => g.id);
    if (!canRestack(slide.elements, ids, how)) return;
    slide.elements = restack(slide.elements, ids, how);
    onchange();
  }
  const allLocked = $derived(group.length > 0 && group.every((g) => g.locked));
  function toggleLock() {
    if (!group.length) return;
    const lock = !allLocked;
    for (const g of group) {
      if (lock) g.locked = true;
      else delete g.locked;
    }
    onchange();
  }

  // ── Right-click menu ──────────────────────────────────────────────────
  let menu = $state<{ x: number; y: number } | null>(null);
  let menuBox = $state<HTMLDivElement | null>(null);
  function onContextMenu(e: MouseEvent) {
    e.preventDefault();
    if (editing) commitEdit();
    // A right-click outside the selection selects what is under it first.
    const p = pointNorm(e);
    const under = hit(p);
    if (under && !group.some((g) => g.id === under.id)) { selectedId = under.id; extra = []; }
    if (!under) { selectedId = null; extra = []; }
    menu = { x: e.clientX, y: e.clientY };
    // Kept inside the window once its size is known.
    requestAnimationFrame(() => {
      if (!menu || !menuBox) return;
      const r = menuBox.getBoundingClientRect();
      menu = { x: Math.min(menu.x, window.innerWidth - r.width - 6), y: Math.min(menu.y, window.innerHeight - r.height - 6) };
    });
  }
  function choose(action: () => void) {
    menu = null;
    action();
  }
  function onWindowPointerDown(e: PointerEvent) {
    if (menu && !(e.target as HTMLElement).closest?.('.deck-menu')) menu = null;
  }
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
  const keyName = (k: string) => (isMac ? `⌘${k}` : `Ctrl+${k}`);

  function onKey(e: KeyboardEvent) {
    if (menu && e.key === 'Escape') { menu = null; e.preventDefault(); return; }
    if (!active || editing || typing(e.target) || !slide) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'v' && clipboard) {
      paste();
      e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      selectAll();
      e.preventDefault();
      return;
    }
    if (!selected) return;
    // Ctrl+] forward, Ctrl+[ backward; with Shift, all the way.
    if (mod && (e.code === 'BracketRight' || e.code === 'BracketLeft')) {
      const up = e.code === 'BracketRight';
      arrange(e.shiftKey ? (up ? 'front' : 'back') : up ? 'forward' : 'backward');
      e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === 'l') {
      toggleLock();
      e.preventDefault();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      removeSelection();
      e.preventDefault();
    } else if (e.key.startsWith('Arrow')) {
      const step = e.shiftKey ? 0.025 : 0.005;
      for (const g of group) {
        if (g.locked) continue;
        const r = { ...g.rect };
        if (e.key === 'ArrowLeft') r.x -= step;
        if (e.key === 'ArrowRight') r.x += step;
        if (e.key === 'ArrowUp') r.y -= step;
        if (e.key === 'ArrowDown') r.y += step;
        g.rect = r;
      }
      onchange();
      e.preventDefault();
    } else if (mod && e.key.toLowerCase() === 'd') {
      duplicate();
      e.preventDefault();
    } else if (mod && e.key.toLowerCase() === 'c') {
      copySelection();
      e.preventDefault();
    } else if (mod && e.key.toLowerCase() === 'x') {
      cut();
      e.preventDefault();
    } else if (e.key === 'Enter' && selected.kind === 'text') {
      startEdit(selected.id);
      e.preventDefault();
    }
  }

  function label(el: DeckElement): string {
    if (el.kind === 'text') return el.role === 'bullets' ? 'Bullets' : el.role[0].toUpperCase() + el.role.slice(1);
    return el.kind === 'kpi' ? 'Number' : el.kind === 'image' ? 'Picture' : el.kind === 'live' ? 'Live' : el.kind === 'poll' ? 'Poll' : el.kind === 'shape' ? 'Shape' : el.kind === 'video' ? 'Video' : el.kind === 'table' ? 'Table' : el.kind === 'icon' ? 'Icon' : 'Chart';
  }
</script>

<svelte:window onmessage={onFrameMessage} onkeydown={onKey} onpointerdown={onWindowPointerDown} onblur={() => (menu = null)} />

<div class="canvas-col">
<div class="stage-wrap" class:zoomed={zoom > 1} bind:this={wrap} bind:clientWidth={availW} bind:clientHeight={availH} onwheel={onWheel}>
  <div class="stage" bind:this={box} bind:clientWidth={W} bind:clientHeight={H}
    style="width:{shown.w}px;height:{shown.h}px">
    <iframe bind:this={frame} title="Slide" sandbox="allow-scripts" srcdoc={initialPage} onload={() => { loaded = true; sendDeck(); }}></iframe>
    {#if screens.length}
      <!-- What the audience sees: the screens. Between them is stage nobody sees. -->
      <svg class="screens" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <mask id="deck-screens-mask">
            <rect x="0" y="0" width="1" height="1" fill="#fff" />
            {#each screens as s (s.id)}<rect x={s.rect.x} y={s.rect.y} width={s.rect.w} height={s.rect.h} fill="#000" />{/each}
          </mask>
        </defs>
        <rect x="0" y="0" width="1" height="1" fill="rgba(8,8,10,0.72)" mask="url(#deck-screens-mask)" />
      </svg>
      {#each screens as s (s.id)}
        <div class="screen-edge" style="left:{s.rect.x * 100}%;top:{s.rect.y * 100}%;width:{s.rect.w * 100}%;height:{s.rect.h * 100}%">
          <span>{s.name}</span>
        </div>
      {/each}
    {/if}
    <div class="overlay" bind:this={overlay} role="application" aria-label="Slide editor"
      onpointerdown={onPointerDown} onpointermove={onPointerMove} onpointerup={onPointerUp} onpointerleave={() => (hoverId = null)} onpointercancel={onPointerUp} onlostpointercapture={onPointerUp}
      oncontextmenu={onContextMenu}>
      {#if slide}
        {#each slide.elements as el (el.id)}
          {#if el.id === hoverId && el.id !== selectedId}
            <div class="hover" style="left:{el.rect.x * 100}%;top:{el.rect.y * 100}%;width:{el.rect.w * 100}%;height:{el.rect.h * 100}%"></div>
          {/if}
        {/each}
      {/if}
      {#each group.slice(1) as g (g.id)}
        <div class="sel other" style="left:{g.rect.x * 100}%;top:{g.rect.y * 100}%;width:{g.rect.w * 100}%;height:{g.rect.h * 100}%"></div>
      {/each}
      {#if marquee}
        <div class="marquee" style="left:{Math.min(marquee.from.x, marquee.to.x) * 100}%;top:{Math.min(marquee.from.y, marquee.to.y) * 100}%;width:{Math.abs(marquee.to.x - marquee.from.x) * 100}%;height:{Math.abs(marquee.to.y - marquee.from.y) * 100}%"></div>
      {/if}
      {#if selected && !editing}
        <div class="sel" class:locked={selected.locked} style="left:{selected.rect.x * 100}%;top:{selected.rect.y * 100}%;width:{selected.rect.w * 100}%;height:{selected.rect.h * 100}%">
          <span class="tag">{#if selected.locked && group.length === 1}<svg class="lock" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="5.5" width="8" height="5.5" rx="1" /><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" /></svg>Locked ·&nbsp;{/if}{group.length > 1 ? `${group.length} selected` : `${label(selected)}${selected.build > 0 ? ` · click ${selected.build}` : ''}`}</span>
          {#if !selected.locked}{#each HANDLES as h}<i class="h h-{h}" data-handle={h}></i>{/each}{/if}
        </div>
      {/if}
      {#each guides.x as gx}<div class="guide v" style="left:{gx * 100}%"></div>{/each}
      {#each guides.y as gy}<div class="guide hz" style="top:{gy * 100}%"></div>{/each}
      {#if editing}
        <textarea class="typing" bind:this={editor} bind:value={editText} style={editStyle} spellcheck="true"
          onpointerdown={(e) => e.stopPropagation()}
          onblur={commitEdit}
          onkeydown={onTypingKey}></textarea>
        <div class="marks" role="toolbar" aria-label="Style the chosen words" style={marksStyle}>
          <button title="Bold ({keyName('B')})" aria-label="Bold" onpointerdown={(e) => markEditor(e, 'bold')}><b>B</b></button>
          <button title="Italic ({keyName('I')})" aria-label="Italic" onpointerdown={(e) => markEditor(e, 'italic')}><i>I</i></button>
          <button title="Highlight in the accent color ({keyName('Shift+H')})" aria-label="Highlight" onpointerdown={(e) => markEditor(e, 'highlight')}><span class="hl" style="color:{deck.theme.accent}">A</span></button>
        </div>
      {/if}
    </div>
  </div>
</div>
<div class="zoom-bar" role="toolbar" aria-label="Zoom">
  {#if group.length > 1}
    <span class="line-up" role="group" aria-label="Line up">
      <button onclick={() => alignGroup('left')} title="Line up left edges" aria-label="Line up left edges"><svg viewBox="0 0 16 16"><path d="M2 1v14M4 4h8M4 10h5" /></svg></button>
      <button onclick={() => alignGroup('center')} title="Line up centers" aria-label="Line up centers"><svg viewBox="0 0 16 16"><path d="M8 1v14M3 4h10M5 10h6" /></svg></button>
      <button onclick={() => alignGroup('right')} title="Line up right edges" aria-label="Line up right edges"><svg viewBox="0 0 16 16"><path d="M14 1v14M4 4h8M7 10h5" /></svg></button>
      <button onclick={() => alignGroup('top')} title="Line up tops" aria-label="Line up tops"><svg viewBox="0 0 16 16"><path d="M1 2h14M4 4v8M10 4v5" /></svg></button>
      <button onclick={() => alignGroup('middle')} title="Line up middles" aria-label="Line up middles"><svg viewBox="0 0 16 16"><path d="M1 8h14M4 3v10M10 5v6" /></svg></button>
      <button onclick={() => alignGroup('bottom')} title="Line up bottoms" aria-label="Line up bottoms"><svg viewBox="0 0 16 16"><path d="M1 14h14M4 4v8M10 7v5" /></svg></button>
      <button onclick={() => spreadGroup(true)} disabled={group.length < 3} title="Equal space across" aria-label="Equal space across"><svg viewBox="0 0 16 16"><path d="M1 2v12M15 2v12M5 5v6M11 5v6" /></svg></button>
      <button onclick={() => spreadGroup(false)} disabled={group.length < 3} title="Equal space down" aria-label="Equal space down"><svg viewBox="0 0 16 16"><path d="M2 1h12M2 15h12M5 5h6M5 11h6" /></svg></button>
    </span>
    <span class="zoom-sep"></span>
  {/if}
  {#if screens.length}
    <button class:on={zoom === 1} onclick={() => zoomTo(null, null)}>All screens</button>
    {#each screens as sc (sc.id)}
      <button class:on={focus === sc.id} onclick={() => zoomTo(sc.rect, sc.id)}>{sc.name}</button>
    {/each}
    <span class="zoom-sep"></span>
  {/if}
  <button onclick={() => setZoom(zoom / 1.25)} disabled={zoom <= 1} aria-label="Zoom out">−</button>
  <span class="zoom-pct" title="Ctrl + scroll to zoom">{actual}%</span>
  <button onclick={() => setZoom(zoom * 1.25)} disabled={zoom >= 12} aria-label="Zoom in">+</button>
  {#if !screens.length}<button class:on={zoom === 1} onclick={() => setZoom(1)}>Fit</button>{/if}
</div>
</div>

{#if menu}
  <div class="deck-menu" bind:this={menuBox} role="menu" tabindex="-1" style="left:{menu.x}px;top:{menu.y}px" oncontextmenu={(e) => e.preventDefault()}>
    {#if group.length}
      <button role="menuitem" onclick={() => choose(cut)} disabled={allLocked}>Cut<kbd>{keyName('X')}</kbd></button>
      <button role="menuitem" onclick={() => choose(copySelection)}>Copy<kbd>{keyName('C')}</kbd></button>
      <button role="menuitem" onclick={() => choose(paste)} disabled={!clipboard?.length}>Paste<kbd>{keyName('V')}</kbd></button>
      <button role="menuitem" onclick={() => choose(duplicate)}>Duplicate<kbd>{keyName('D')}</kbd></button>
      <button role="menuitem" onclick={() => choose(removeSelection)} disabled={allLocked}>Delete<kbd>Del</kbd></button>
      <hr />
      <button role="menuitem" onclick={() => choose(() => arrange('front'))} disabled={!slide || !canRestack(slide.elements, group.map((g) => g.id), 'front')}>Bring to front<kbd>{keyName('Shift+]')}</kbd></button>
      <button role="menuitem" onclick={() => choose(() => arrange('forward'))} disabled={!slide || !canRestack(slide.elements, group.map((g) => g.id), 'forward')}>Bring forward<kbd>{keyName(']')}</kbd></button>
      <button role="menuitem" onclick={() => choose(() => arrange('backward'))} disabled={!slide || !canRestack(slide.elements, group.map((g) => g.id), 'backward')}>Send backward<kbd>{keyName('[')}</kbd></button>
      <button role="menuitem" onclick={() => choose(() => arrange('back'))} disabled={!slide || !canRestack(slide.elements, group.map((g) => g.id), 'back')}>Send to back<kbd>{keyName('Shift+[')}</kbd></button>
      <hr />
      <button role="menuitem" onclick={() => choose(toggleLock)}>{allLocked ? 'Unlock' : 'Lock'}<kbd>{keyName('L')}</kbd></button>
      {#if selected?.kind === 'text' && group.length === 1 && !selected.locked}
        <button role="menuitem" onclick={() => choose(() => startEdit(selected!.id))}>Edit text<kbd>Enter</kbd></button>
      {/if}
    {:else}
      <button role="menuitem" onclick={() => choose(paste)} disabled={!clipboard?.length}>Paste<kbd>{keyName('V')}</kbd></button>
      <button role="menuitem" onclick={() => choose(selectAll)} disabled={!slide?.elements.some((x) => !x.locked)}>Select all<kbd>{keyName('A')}</kbd></button>
    {/if}
  </div>
{/if}

<style>
  .canvas-col { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
  .stage-wrap { flex: 1; min-height: 0; display: flex; overflow: hidden; }
  .stage-wrap.zoomed { overflow: auto; }
  .stage {
    position: relative;
    flex: 0 0 auto;
    /* Centered while it fits; scrolls from its edge once it is bigger. */
    margin: auto;
    background-color: #1c1c1c;
    background-image: linear-gradient(45deg, #232323 25%, transparent 25%, transparent 75%, #232323 75%), linear-gradient(45deg, #232323 25%, transparent 25%, transparent 75%, #232323 75%);
    background-size: 20px 20px;
    background-position: 0 0, 10px 10px;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5);
  }
  .stage iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
  .overlay { position: absolute; inset: 0; cursor: default; touch-action: none; }
  .screens { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .screen-edge { position: absolute; box-sizing: border-box; border: 1px dashed rgba(255, 255, 255, 0.35); pointer-events: none; }
  .screen-edge span { position: absolute; left: 0; bottom: 100%; padding: 0 0 3px; font-size: 11px; line-height: 14px; color: rgba(255, 255, 255, 0.6); white-space: nowrap; }
  .hover { position: absolute; outline: 1px solid rgba(82, 120, 255, 0.55); pointer-events: none; }
  .sel { position: absolute; outline: 1.5px solid var(--ga-icon, #5278ff); cursor: move; }
  .tag { position: absolute; left: -1px; top: -20px; padding: 1px 6px; font-size: 11px; line-height: 17px; color: #fff; white-space: nowrap; background: var(--ga-icon, #5278ff); border-radius: 3px 3px 0 0; pointer-events: none; }
  .h { position: absolute; width: 9px; height: 9px; background: #fff; border: 1.5px solid var(--ga-icon, #5278ff); border-radius: 2px; }
  .h-nw { left: -5px; top: -5px; cursor: nwse-resize; }
  .h-n { left: calc(50% - 5px); top: -5px; cursor: ns-resize; }
  .h-ne { right: -5px; top: -5px; cursor: nesw-resize; }
  .h-e { right: -5px; top: calc(50% - 5px); cursor: ew-resize; }
  .h-se { right: -5px; bottom: -5px; cursor: nwse-resize; }
  .h-s { left: calc(50% - 5px); bottom: -5px; cursor: ns-resize; }
  .h-sw { left: -5px; bottom: -5px; cursor: nesw-resize; }
  .h-w { left: -5px; top: calc(50% - 5px); cursor: ew-resize; }
  .guide { position: absolute; background: #ff4fa3; pointer-events: none; }
  .zoom-bar { flex: 0 0 auto; display: flex; align-items: center; justify-content: center; gap: 4px; padding: 6px 8px 0; font-size: 12px; }
  .zoom-bar button { padding: 2px 9px; font: inherit; color: var(--ga-ink-1, #ada9a2); background: transparent; border: 1px solid transparent; border-radius: 4px; cursor: pointer; }
  .zoom-bar button:hover:not(:disabled) { color: var(--ga-ink-0, #f2ede4); }
  .zoom-bar button.on { color: var(--ga-ink-0, #f2ede4); border-color: var(--ga-icon, #5278ff); }
  .zoom-bar button:disabled { opacity: 0.4; cursor: default; }
  .zoom-pct { min-width: 44px; text-align: center; color: var(--ga-ink-2, #89857e); font-variant-numeric: tabular-nums; }
  .sel.other { outline-style: dashed; cursor: move; }
  .sel.locked { cursor: default; outline-color: var(--ga-ink-2, #89857e); }
  .sel.locked .tag { background: var(--ga-ink-2, #89857e); }
  .lock { width: 10px; height: 10px; margin: 0 4px -1px 0; fill: none; stroke: currentColor; stroke-width: 1.3; }
  .deck-menu {
    position: fixed;
    z-index: 9000;
    min-width: 220px;
    padding: 4px;
    background: var(--ga-card, #13161c);
    border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12));
    border-radius: var(--ga-r-soft, 7px);
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  }
  .deck-menu button {
    display: flex;
    width: 100%;
    align-items: center;
    justify-content: space-between;
    gap: 18px;
    padding: 5px 10px;
    font: inherit;
    font-size: 12.5px;
    text-align: left;
    color: var(--ga-ink-0, #eef0f4);
    background: transparent;
    border: none;
    border-radius: var(--ga-r-hard, 3px);
    cursor: pointer;
  }
  .deck-menu button:hover:not(:disabled) { background: var(--ga-raise, #1d212a); }
  .deck-menu button:disabled { opacity: 0.4; cursor: default; }
  .deck-menu kbd { font: inherit; font-size: 11px; color: var(--ga-ink-2, #89857e); }
  .deck-menu hr { margin: 4px 6px; border: 0; border-top: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); }
  .marquee { position: absolute; border: 1px solid var(--ga-icon, #5278ff); background: rgba(82, 120, 255, 0.08); pointer-events: none; }
  .line-up { display: inline-flex; gap: 2px; }
  .line-up button { padding: 3px 5px; line-height: 0; }
  .line-up svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; }
  .zoom-sep { width: 1px; height: 14px; margin: 0 6px; background: var(--ga-line-2, rgba(245, 236, 222, 0.13)); }
  .guide.v { top: 0; bottom: 0; width: 1px; }
  .guide.hz { left: 0; right: 0; height: 1px; }
  .marks { position: absolute; display: flex; gap: 2px; padding: 2px; background: var(--ga-card, #13161c); border: 1px solid var(--ga-line-2, rgba(255, 255, 255, 0.12)); border-radius: 5px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4); }
  .marks button { width: 24px; height: 22px; padding: 0; font: 13px/1 Georgia, serif; color: var(--ga-ink-0, #eef0f4); background: transparent; border: none; border-radius: 3px; cursor: pointer; }
  .marks button:hover { background: var(--ga-raise, #1d212a); }
  .marks .hl { font-weight: 700; font-family: inherit; }
  .typing {
    position: absolute;
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    resize: none;
    overflow: hidden;
    background: rgba(82, 120, 255, 0.08);
    border: none;
    outline: 1.5px dashed var(--ga-icon, #5278ff);
    caret-color: var(--ga-icon, #5278ff);
    white-space: pre-wrap;
  }
</style>
