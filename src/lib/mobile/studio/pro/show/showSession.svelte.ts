/**
 * The desktop show open in Ghost Arcade Pro: the opening flow (file → check → open), the runner and
 * its clock loop, and the lock. One instance for the app, so a show keeps running while the person
 * looks at Map or Play.
 *
 * The session never edits the set itself: each frame it hands the studio the surfaces to show
 * (`apply`), and the studio's blackout follows the show's.
 */
import { IPAD_TIER_LIMITS, ipadReportText, type IpadReportItem, type IpadTier } from '../../../../ipadShow/ipadShowSchema';
import { MOBILE_SHADERS } from '../../../standaloneShaderList';
import { clipUnavailable, maxSurfaces, type Show, type Surface } from '../../model';
import { importShow, type ImportedShow, type ImportSummary } from './showImport';
import type { NativeAudioHandle } from '../../../nativeAudio';
import { tapSoundtrack } from './soundtrackTap';
import { soundtrackAt, applyFrame, sameSurfaces, stateClip, upcomingSegments, ShowRunner, type RunnerEvent } from './showRunner';
import { cancelImport, importWaiting, listShows, readShow, removeShow, showMediaUrl, waitingShow, type LoadedShow, type StoredShow, type WaitingShow } from './showFiles';

/** The folder a show id is kept in (ShowPackage.swift folderName). */
export const showFolder = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 120).replace(/^\.+|\.+$/g, '');

export type Opening =
  | { step: 'file'; file: WaitingShow }
  | { step: 'check'; file: WaitingShow; done: number; total: number }
  | { step: 'ready'; file: WaitingShow; loaded: LoadedShow; set: Show; imported: ImportedShow; summary: ImportSummary }
  | { step: 'error'; file: WaitingShow | null; message: string };

export type StudioHooks = {
  surfaces: () => Surface[];
  apply: (surfaces: Surface[]) => void;
  blackout: () => boolean;
  setBlackout: (on: boolean) => void;
  openSet: (set: Show) => Promise<boolean>;
  flash: (message: string) => void;
  /** Keep a clip's video at a media time; returns its length, or null. */
  syncMedia?: (clipId: string, seconds: number, playing: boolean) => number | null;
  /** What the visuals hear: the show's soundtrack (a tapped handle), or null for Audio response's own source. */
  listen?: (handle: NativeAudioHandle | null) => void;
  /** A clip's live shader parameters (a use's values and envelopes); null clears them. */
  clipParams?: (clipId: string, params: Record<string, number | boolean | number[]> | null) => void;
  /** Load these clips now, unseen, because the show starts them soon. */
  preload?: (clipIds: string[]) => void;
};

export class ShowSession {
  imported = $state<ImportedShow | null>(null);
  opening = $state<Opening | null>(null);
  stored = $state<StoredShow[]>([]);
  locked = $state(false);
  /** Bumped as the show runs, so the screen re-reads the runner. */
  beat = $state(0);
  tier: IpadTier = 'balanced';
  runner: ShowRunner | null = null;
  private hooks: StudioHooks | null = null;
  private raf = 0;
  /** The program's audio files (I7), playing from the package in step with the show clock. */
  private soundtrack: HTMLAudioElement[] = [];
  /** Video lengths by media id, as the engine reports them (for 'hold' and 'stop' segment ends). */
  private lengths = new Map<string, number>();
  private lastUi = 0;
  /** Shows that were on this iPad before the current check: cancelling never deletes those. */
  private before = new Set<string>();

  attach(hooks: StudioHooks) { this.hooks = hooks; }

  /** Context for the importer on this iPad. */
  private context(folder: string) {
    return { tier: this.tier, shaders: MOBILE_SHADERS, runnable: (s: { id: string }) => !clipUnavailable({ id: 'x', name: '', kind: 'shader', shaderId: s.id }),
      mediaUrl: (path: string) => showMediaUrl(folder, path), maxSurfaces: Math.min(maxSurfaces(), IPAD_TIER_LIMITS[this.tier].surfaces) };
  }

  async refresh() { this.stored = await listShows(); }

  /** A show file arrived or was picked: show the first step. */
  async offerWaiting() {
    const file = await waitingShow();
    if (file) this.opening = { step: 'file', file };
    return !!file;
  }

  /** Check: copy and verify the file, then build the report. Nothing in the set changes yet. */
  async check() {
    const o = this.opening;
    if (!o || o.step !== 'file') return;
    const file = o.file;
    await this.refresh().catch(() => undefined);
    this.before = new Set(this.stored.map((s) => s.folder));
    this.opening = { step: 'check', file, done: 0, total: file.bytes };
    try {
      const loaded = await importWaiting((done, total) => { if (this.opening?.step === 'check') this.opening = { ...this.opening, done, total }; });
      const made = importShow(loaded, this.context(loaded.folder));
      this.opening = { step: 'ready', file, loaded, ...made };
      void this.refresh();
    } catch (e) {
      this.opening = { step: 'error', file, message: e instanceof Error ? e.message : 'This show could not be opened.' };
    }
  }

  async cancelOpening() {
    const o = this.opening;
    this.opening = null;
    if (o?.step === 'check') await cancelImport();
    // A show checked but not opened leaves nothing behind, unless it was already on this iPad.
    if (o?.step === 'ready' && this.imported?.id !== o.imported.id && !this.before.has(o.loaded.folder)) {
      await removeShow(o.loaded.folder).catch(() => undefined);
      void this.refresh();
    }
  }

  /** Open show: the set becomes the show's map, and the Show workspace runs it. */
  async confirmOpening() {
    const o = this.opening;
    if (o?.step !== 'ready' || !this.hooks) return false;
    if (!(await this.hooks.openSet(o.set))) return false;
    this.load(o.imported);
    this.opening = null;
    return true;
  }

  /** A show already on this iPad, opened again with this version of the app. */
  async reopen(folder: string) {
    try {
      const loaded = await readShow(folder);
      const made = importShow(loaded, this.context(folder));
      this.before = new Set([folder]);
      this.opening = { step: 'ready', file: { name: loaded.manifest.name, file: `${loaded.manifest.name}.ghostshow`, bytes: loaded.manifest.totalBytes }, loaded, ...made };
    } catch (e) {
      this.opening = { step: 'error', file: null, message: e instanceof Error ? e.message : 'This show could not be opened.' };
    }
  }

  /** The set's show after a relaunch: read it again without touching the set. */
  async resume(set: Show) {
    if (!set.showId || this.imported?.id === set.showId) return;
    try {
      const folder = showFolder(set.showId);
      const loaded = await readShow(folder);
      this.load(importShow(loaded, this.context(folder)).imported);
    } catch { /* The show was deleted: the set stays a plain set. */ }
  }

  async remove(folder: string) {
    await removeShow(folder);
    if (this.imported && showFolder(this.imported.id) === folder) this.close();
    await this.refresh();
  }

  private load(imported: ImportedShow) {
    this.stop();
    this.dropSoundtrack();
    const folder = showFolder(imported.id);
    this.soundtrack = (imported.show.programs[0]?.audio ?? []).map((a) => {
      const el = new Audio(showMediaUrl(folder, a.file));
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      return el;
    });
    this.imported = imported;
    this.runner = new ShowRunner(imported.show);
    this.locked = false;
    this.render(performance.now() / 1000);
  }

  close() { this.stop(); this.dropSoundtrack(); this.hooks?.preload?.([]); this.preloaded = ''; for (const id of this.sentParams.keys()) this.hooks?.clipParams?.(id, null); this.sentParams.clear(); this.imported = null; this.runner = null; this.locked = false; }

  // ── Running ──────────────────────────────────────────────────────────────
  private handle(events: RunnerEvent[]) {
    for (const e of events) {
      if (e.type === 'blackout' && this.hooks && this.hooks.blackout() !== e.on) this.hooks.setBlackout(e.on);
      if (e.type === 'end' && e.action === 'blackout' && this.hooks && !this.hooks.blackout()) this.hooks.setBlackout(true);
      if (e.type === 'section' && e.kind === 'liveStart') this.hooks?.flash(`${e.name} is live: the surfaces play the deck from Play. GO moves on.`);
    }
  }
  private dropSoundtrack() {
    if (this.tap) { this.hooks?.listen?.(null); this.tap.release(); }
    this.tap = null;
    this.tapping = false;
    for (const el of this.soundtrack) { el.pause(); el.removeAttribute('src'); el.load(); }
    this.soundtrack = [];
  }
  /** The soundtrack routed to the visuals (Audio response hears it), once WebAudio may run. */
  private tap: NativeAudioHandle | null = null;
  private tapping = false;
  /** Called from GO and Play (a tap or a key): the moment WebKit lets the audio graph start. */
  private tapAudio() {
    if (this.tap || this.tapping || !this.soundtrack.length || !this.hooks?.listen) return;
    this.tapping = true;
    const els = this.soundtrack;
    void tapSoundtrack(els).then((handle) => {
      this.tapping = false;
      if (!handle) return;
      if (els !== this.soundtrack) { handle.release(); return; }
      this.tap = handle;
      this.hooks?.listen?.(handle);
    }, () => { this.tapping = false; });
  }
  /**
   * The soundtrack and the show clock (I7): the first audio file that is playing is the clock (the
   * runner eases toward it); every file seeks on a jump or a vamp, and pauses on a hold or a stop.
   */
  private syncSoundtrack() {
    const r = this.runner;
    if (!r || !this.soundtrack.length) return;
    const running = r.playing && !r.holding;
    const lengths = this.soundtrack.map((el) => (Number.isFinite(el.duration) ? el.duration : null));
    let clocked = false;
    for (const { index, time, volume } of soundtrackAt(r.program, r.t, lengths)) {
      const el = this.soundtrack[index];
      if (!el) continue;
      el.volume = volume;
      if (time === null || !running) { if (!el.paused) el.pause(); if (time !== null && Math.abs(el.currentTime - time) > 0.05) el.currentTime = time; continue; }
      if (Math.abs(time - el.currentTime) > 0.5) el.currentTime = time;
      if (el.paused) { void el.play().catch(() => undefined); continue; }
      if (!clocked && el.readyState >= 3) { clocked = true; r.followClock(r.t + (el.currentTime - time)); }
    }
  }
  /** Hand the engine what the show shows now. */
  private render(now: number) {
    const r = this.runner, i = this.imported, h = this.hooks;
    if (!r || !i || !h) return;
    this.syncSoundtrack();
    const current = h.surfaces();
    const frame = r.frame(now, (media) => this.lengths.get(media) ?? null);
    const next = applyFrame(current, frame, i.surfaceAt, i.clipOf);
    if (!sameSurfaces(current, next)) h.apply(next);
    // Every use is its own clip: videos follow their segment's media time (holds free-running), and
    // shader parameters follow the use's own values and envelopes.
    const synced = new Set<string>();
    for (const now of frame.values()) for (const f of [now, now.from]) {
      const c = f?.state.content;
      const media = c && 'media' in c ? c.media : null;
      const clipId = media ? stateClip(i.clipOf, f!.state, f!.use) : undefined;
      if (!f || !c || !media || !clipId || synced.has(clipId)) continue;
      synced.add(clipId);
      this.sendParams(clipId, 'params' in c ? c.params : undefined);
      if (f.mediaTime === null || !h.syncMedia) continue;
      const length = h.syncMedia(clipId, f.mediaTime, r.playing || r.holding);
      if (length !== null) this.lengths.set(media, length);
    }
    this.preload(synced);
  }
  /** Live parameters last handed to the engine, per clip (JSON). */
  private sentParams = new Map<string, string>();
  private sendParams(clipId: string, params: Record<string, number | boolean | number[]> | undefined) {
    if (!this.hooks?.clipParams) return;
    const json = JSON.stringify(params ?? {});
    if (this.sentParams.get(clipId) === json) return;
    this.sentParams.set(clipId, json);
    this.hooks.clipParams(clipId, params && Object.keys(params).length ? params : null);
  }
  /**
   * Preload: clips the timeline starts in the next 3 s are loaded now and wait, paused on their
   * first frame (videos), so the cut is clean. A clip already on screen is left alone.
   */
  private preload(onScreen: Set<string>) {
    const r = this.runner, i = this.imported, h = this.hooks;
    if (!r || !i || !h?.preload) return;
    const ids: string[] = [];
    for (const g of r.program ? upcomingSegments(r.program, r.t) : []) {
      const clipId = stateClip(i.clipOf, g.state, g.use);
      if (!clipId || ids.includes(clipId) || onScreen.has(clipId)) continue;
      ids.push(clipId);
      if (r.playing || r.holding) h.syncMedia?.(clipId, g.mediaIn, false);
    }
    if (ids.join() !== this.preloaded) { this.preloaded = ids.join(); h.preload(ids); }
  }
  private preloaded = '';
  private loop = () => {
    const r = this.runner;
    if (!r) return;
    const now = performance.now() / 1000;
    this.handle(r.tick(now));
    this.render(now);
    if (now - this.lastUi > 1 / 15 || !r.playing) { this.lastUi = now; this.beat++; }
    this.raf = r.playing || r.holding || r.following ? requestAnimationFrame(this.loop) : 0;
  };
  private kick() { if (!this.raf) this.raf = requestAnimationFrame(this.loop); this.beat++; }
  private stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }

  go() { const r = this.runner; if (!r) return; this.tapAudio(); this.handle(r.go(performance.now() / 1000)); this.render(performance.now() / 1000); this.kick(); }
  back() { const r = this.runner; if (!r) return; this.handle(r.back(performance.now() / 1000)); this.render(performance.now() / 1000); this.kick(); }
  playPause() {
    const r = this.runner;
    if (!r || this.locked) return;
    if (r.playing) r.pause(); else { this.tapAudio(); this.handle(r.play(performance.now() / 1000)); }
    this.kick();
  }
  stopShow() { const r = this.runner; if (!r || this.locked) return; r.stop(); this.render(performance.now() / 1000); this.beat++; }
  seek(t: number) { const r = this.runner; if (!r || this.locked) return; r.seek(t); this.render(performance.now() / 1000); this.beat++; }
  recall(preset: string) { const r = this.runner; if (!r || this.locked) return; r.recall(preset); this.render(performance.now() / 1000); this.beat++; }
  fireCue(index: number) { const r = this.runner; if (!r || this.locked) return; this.handle(r.fireCue(index, performance.now() / 1000)); this.render(performance.now() / 1000); this.kick(); }

  /** Report lines grouped as the screen shows them. */
  static reportText(item: IpadReportItem) { return ipadReportText(item); }
}

export const showSession = new ShowSession();
