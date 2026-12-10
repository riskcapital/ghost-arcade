<script lang="ts">
  import { selectedLayer, project, layers, selectedLayerIds, recordDiscreteAction } from '../stores/layers';
  import { settings } from '../stores/settings';
  import { get } from 'svelte/store';
  import { onDestroy } from 'svelte';
  import type { WarpCorners, Point2D, Layer } from '../types';
  import {
    advanceDragTravel,
    beginDragTravel,
    beginSnapSession,
    collectSnapOutlines,
    dragTravelNormalized,
    dragTravelPx,
    layerSnapOutline,
    snapExcludedLayerIds,
    type DragTravel,
    type SnapConfig,
    type SnapHit,
    type SnapOutline,
    type SnapSession,
    type SnapView,
    screenSnapRects,
  } from '../utils/mappingSnap';
  import { EDGE_CORNERS, dragEdge, dragPoint, rigidDragDelta, translateCorners, type PixelGrid, type WarpEdge } from '../utils/warpDrag';
  import { fineTuneNudgedPoint, warpDragStepPixels, type FineTuneArrow } from '../utils/warpNudge';
  import { scheduleHistorySnapshot } from '../stores/historyHooks';
  import { clearMappingPointSelection, mappingCornerGroup, mappingPointSelection, selectMappingPoint, toggleCornerInGroup } from '../stores/mappingPointSelection';
  import { linkSharedCorners } from '../stores/mappingTools';
  import { sharedCornerRefs, type CornerRef } from '../utils/mappingSeams';
  import { releaseFormControlFocus } from '../utils/formFocus';
  import { insetEdgeHandle } from '../utils/warpHandleLayout';
  import {
    scaleWarpCornersFromSelectionEdge,
    type SelectionBounds,
    type SelectionEdge,
  } from '../utils/selectionEdgeScale';
  import { cornersCentroid, rotateCornersOnScreen, scaleCornersAround } from '../utils/warpTransform';
  import { createFrameCoalescer } from '../utils/frameCoalescer';

  // Container dimensions (set by parent)
  export let containerWidth: number = 800;
  export let containerHeight: number = 600;

  // Zoom level for correct coordinate transformation
  export let zoom: number = 1;

  // When true, hide corner handles (used in mesh mode to avoid overlap with mesh corner handles)
  export let hideCorners: boolean = false;

  // When true, shape warp editing is active — offset move handle to avoid blocking center focus handle
  export let shapeWarpActive: boolean = false;

  // Native-primary mode draws the visible controls in the Metal presenter.
  // Keep these DOM elements as invisible hit targets so the established
  // interaction, snapping, history, keyboard, and multi-select logic remains
  // the single input authority.
  export let interactionOnly: boolean = false;

  let dragging: 'corner' | 'edge' | 'move' | 'rotate' | 'scale' | null = null;
  let dragTarget: keyof WarpCorners | 'top' | 'bottom' | 'left' | 'right' | 'center' | 'rotate' | 'scale' | null = null;
  let containerEl: HTMLDivElement;
  let dragStartPos: { x: number; y: number } | null = null;
  let initialCorners: WarpCorners | null = null;
  // The corner or edge the arrow keys move (the one pressed last). The
  // canvas's arrow-key handler in App.svelte moves it; see
  // utils/mappingNudge.ts.
  $: pointRef = $mappingPointSelection && $mappingPointSelection.layerId === $selectedLayer?.id && !nonRectShape
    ? $mappingPointSelection
    : null;
  $: selectedCorner = pointRef?.kind === 'corner' && !hideCorners ? pointRef.corner : null;
  $: selectedEdge = pointRef?.kind === 'edge' && !selectionBoundsPx ? pointRef.edge : null;

  // Scale drag state
  let scaleStartY: number = 0;
  let scaleInitialCorners: WarpCorners | null = null;

  // Drag state: where the dragged points were at the press, how far the
  // pointer has moved since (Shift: a tenth as far), and what they snap to.
  let dragTravel: DragTravel | null = null;
  let dragStartCorner: Point2D | null = null;
  let moveSnapPoints: Point2D[] = [];
  let snapSession: SnapSession | null = null;
  // Other layers' outlines, drawn while dragging, and the snap being shown.
  let snapOutlines: SnapOutline[] = [];
  let activeSnapHit: SnapHit | null = null;

  // Multi-select: store initial corners for selected layers during batch transforms.
  let batchInitialCorners: Map<string, WarpCorners> = new Map();
  let batchScaleCenter: Point2D | null = null;
  let batchEdgeBounds: SelectionBounds | null = null;

  // Get all selected layers that should be batch-transformed (excluding locked)
  function getBatchLayers(includePrimary = false): Layer[] {
    const ids = get(selectedLayerIds);
    const allLayers = get(layers);
    if (ids.length <= 1) return [];
    return allLayers.filter(l => ids.includes(l.id) && !l.locked && (includePrimary || l.id !== $selectedLayer?.id));
  }

  // Multi-layer transforms. Each returns the new corners of every
  // batch layer, written to the project in ONE update (setCornersBatch):
  // four setCorner calls per layer per pointer move ran the whole store
  // cascade dozens of times per frame on a big selection.

  /** Every batch layer moved by the same delta. */
  function batchDelta(dx: number, dy: number): Map<string, WarpCorners> {
    const out = new Map<string, WarpCorners>();
    for (const [layerId, initial] of batchInitialCorners) {
      out.set(layerId, translateCorners(initial, { x: dx, y: dy }));
    }
    return out;
  }

  /** Every batch layer scaled round the shared selection centre, which
   *  keeps the spacing between layers. */
  function batchScale(scaleFactor: number, sharedCenter: Point2D): Map<string, WarpCorners> {
    const out = new Map<string, WarpCorners>();
    for (const [layerId, initial] of batchInitialCorners) {
      out.set(layerId, scaleCornersAround(initial, sharedCenter, scaleFactor));
    }
    return out;
  }

  // Stretch every selected layer from a shared selection edge — dragging the
  // top edge of a multi-selection scales all layers vertically from the
  // selection's bottom edge, preserving relative placement.
  function batchEdgeScale(edge: SelectionEdge, deltaX: number, deltaY: number): Map<string, WarpCorners> {
    const out = new Map<string, WarpCorners>();
    if (!batchEdgeBounds) return out;
    for (const [layerId, initial] of batchInitialCorners) {
      out.set(layerId, scaleWarpCornersFromSelectionEdge(initial, batchEdgeBounds, edge, deltaX, deltaY));
    }
    return out;
  }

  /** Every batch layer turned round one shared pivot (the selection
   *  centre), so the selection turns as one piece. */
  function batchRotate(screenAngle: number, pivot: Point2D): Map<string, WarpCorners> {
    const out = new Map<string, WarpCorners>();
    const frame = { width: containerWidth, height: containerHeight };
    for (const [layerId, initial] of batchInitialCorners) {
      out.set(layerId, rotateCornersOnScreen(initial, pivot, screenAngle, frame));
    }
    return out;
  }

  // Capture initial corners for all batch layers (+ children of group layers)
  function getCornersBounds(cornerSets: Iterable<WarpCorners>): { minX: number; maxX: number; minY: number; maxY: number } | null {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of cornerSets) {
      for (const p of [c.topLeft, c.topRight, c.bottomLeft, c.bottomRight]) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
    }
    return Number.isFinite(minX) ? { minX, maxX, minY, maxY } : null;
  }

  function captureBatchInitial(includePrimary = false) {
    batchInitialCorners.clear();
    for (const layer of getBatchLayers(includePrimary)) {
      batchInitialCorners.set(layer.id, structuredClone(layer.corners));
    }
    // If the selected layer is a group, also capture children so they move
    // with it. Transforms that work on the whole set (edge, scale, rotate)
    // take the group's own corners too, so the group and its children
    // change together whatever the number of children.
    if ($selectedLayer?.type === 'group') {
      const allLayers = get(layers);
      let children = 0;
      for (const child of allLayers) {
        if (child.parentGroupId === $selectedLayer.id && child.corners && !child.locked) {
          batchInitialCorners.set(child.id, structuredClone(child.corners));
          children += 1;
        }
      }
      if (includePrimary && children > 0 && $selectedLayer.corners) {
        batchInitialCorners.set($selectedLayer.id, structuredClone($selectedLayer.corners));
      }
    }
    const bounds = getCornersBounds(batchInitialCorners.values());
    batchScaleCenter = bounds
      ? { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }
      : null;
  }

  // ─── Snapping (see utils/mappingSnap.ts) ───────────────────────────
  // The Snap switch covers other layers and the canvas edges; grid lines
  // join in while the grid is shown with grid snap on.
  function snapConfig(): SnapConfig {
    const grid = get(settings).ui.gridSettings;
    const magnet = grid?.snapToLayers !== false;
    return {
      layers: magnet,
      canvasEdges: magnet,
      screens: magnet ? screenSnapRects(get(settings).output?.slices) : [],
      grid: grid?.enabled && grid.snapToGrid ? { columns: grid.columns, rows: grid.rows } : null,
    };
  }

  function snapView(): SnapView {
    return { width: containerWidth, height: containerHeight, zoom };
  }

  /** Mouse drags land on the project's pixels (warpDragGranularity). */
  function pixelGrid(): PixelGrid {
    const proj = get(project);
    return { width: proj.width, height: proj.height, stepPx: warpDragStepPixels(get(settings).ui.warpDragGranularity) };
  }

  /** Start snapping the points this drag moves. */
  function startSnap(points: Point2D[] | null, alsoExcluded: Iterable<string> = []) {
    const all = get(layers);
    const excluded = snapExcludedLayerIds(all, $selectedLayer?.id, get(selectedLayerIds));
    for (const id of alsoExcluded) excluded.add(id);
    snapOutlines = collectSnapOutlines(all, excluded);
    snapSession = points && points.length > 0 ? beginSnapSession(points, snapOutlines, snapConfig(), snapView()) : null;
    activeSnapHit = null;
  }

  function startTravel(clientX: number, clientY: number) {
    dragTravel = beginDragTravel(clientX, clientY);
  }

  /** Pointer travel since the press, as a canvas offset (y up). */
  function travelTo(clientX: number, clientY: number, fine: boolean): { offset: Point2D; px: number } {
    dragTravel = advanceDragTravel(dragTravel ?? beginDragTravel(clientX, clientY), clientX, clientY, fine);
    return { offset: dragTravelNormalized(dragTravel, snapView(), true), px: dragTravelPx(dragTravel) };
  }

  /** Cmd (Mac) or Ctrl (Windows) held: move freely, no snapping. */
  function snapBypassed(e: MouseEvent | TouchEvent): boolean {
    return e.metaKey || e.ctrlKey;
  }

  /** The points a whole-layer move snaps with: the outline as drawn. */
  function moveSnapPointsFor(layer: Layer): Point2D[] {
    const outline = layerSnapOutline(layer);
    if (outline) return outline.corners;
    if (layer.type === 'group') {
      const c = layer.corners;
      return [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft];
    }
    return [];
  }

  // Convert normalized (0-1) to pixel coordinates
  function toPixel(point: Point2D): { x: number; y: number } {
    return {
      x: point.x * containerWidth,
      y: (1 - point.y) * containerHeight, // Flip Y for screen coords
    };
  }

  // Get center of the quad
  function getCenter(corners: WarpCorners): Point2D {
    return {
      x: (corners.topLeft.x + corners.topRight.x + corners.bottomLeft.x + corners.bottomRight.x) / 4,
      y: (corners.topLeft.y + corners.topRight.y + corners.bottomLeft.y + corners.bottomRight.y) / 4,
    };
  }

  // Get midpoint of an edge
  function getEdgeMidpoint(corners: WarpCorners, edge: 'top' | 'bottom' | 'left' | 'right'): Point2D {
    switch (edge) {
      case 'top':
        return { x: (corners.topLeft.x + corners.topRight.x) / 2, y: (corners.topLeft.y + corners.topRight.y) / 2 };
      case 'bottom':
        return { x: (corners.bottomLeft.x + corners.bottomRight.x) / 2, y: (corners.bottomLeft.y + corners.bottomRight.y) / 2 };
      case 'left':
        return { x: (corners.topLeft.x + corners.bottomLeft.x) / 2, y: (corners.topLeft.y + corners.bottomLeft.y) / 2 };
      case 'right':
        return { x: (corners.topRight.x + corners.bottomRight.x) / 2, y: (corners.topRight.y + corners.bottomRight.y) / 2 };
    }
  }

  // Handle corner drag
  function handleCornerMouseDown(corner: keyof WarpCorners, e: MouseEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    e.stopPropagation();
    releaseFormControlFocus();
    dragging = 'corner';
    dragTarget = corner;
    if ($selectedLayer) {
      // Shift-click adds the corner to the group (or takes it out); the
      // group then drags and nudges as one.
      if (e.shiftKey) toggleCornerInGroup($selectedLayer.id, corner);
      else selectMappingPoint({ kind: 'corner', layerId: $selectedLayer.id, corner });
    }
    beginCornerDrag(corner, e.clientX, e.clientY);
    listenMouseDrag();
  }

  /** A corner drag starts from where the corner is, not from the pointer:
   *  a corner on the canvas edge is drawn inset, and grabbing it used to
   *  pull the corner up to 10 px onto the pointer. */
  function beginCornerDrag(corner: keyof WarpCorners, clientX: number, clientY: number) {
    const start = $selectedLayer?.corners[corner];
    dragStartCorner = start ? { x: start.x, y: start.y } : null;
    captureCornerGroup(corner);
    startTravel(clientX, clientY);
    startSnap(dragStartCorner ? [dragStartCorner] : null, seamPartners.map((p) => p.ref.layerId));
  }

  // A corner drag also moves the rest of the corner group (by the same
  // amount) and, with linked corners on, every other surface's corner
  // sitting on a moved corner (onto where that corner lands).
  let groupStart: Array<{ corner: keyof WarpCorners; start: Point2D }> = [];
  let seamPartners: Array<{ corner: keyof WarpCorners; ref: CornerRef }> = [];

  function captureCornerGroup(corner: keyof WarpCorners) {
    groupStart = [];
    seamPartners = [];
    const layer = $selectedLayer;
    if (!layer) return;
    const group = get(mappingCornerGroup);
    if (group.includes(corner)) {
      for (const other of group) {
        if (other !== corner) groupStart.push({ corner: other, start: { ...layer.corners[other] } });
      }
    }
    if (!get(linkSharedCorners)) return;
    const proj = get(project);
    const moving = new Set(get(selectedLayerIds));
    moving.add(layer.id);
    for (const c of [corner, ...groupStart.map((g) => g.corner)]) {
      for (const ref of sharedCornerRefs(get(layers), layer.id, c, proj.width, proj.height, moving)) {
        seamPartners.push({ corner: c, ref });
      }
    }
  }

  function clearCornerGroupDrag() {
    groupStart = [];
    seamPartners = [];
  }

  /** The selected layer's corner at `point`, its group moved with it, and
   *  the shared corners following, written as one update. */
  function setDraggedCorner(layer: Layer, corner: keyof WarpCorners, point: Point2D, start: Point2D) {
    if (groupStart.length === 0 && seamPartners.length === 0) {
      project.setCorner(layer.id, corner, point);
      return;
    }
    const dx = point.x - start.x;
    const dy = point.y - start.y;
    const own: WarpCorners = { ...layer.corners, [corner]: point };
    for (const g of groupStart) own[g.corner] = { x: g.start.x + dx, y: g.start.y + dy };
    const updates = new Map<string, WarpCorners>([[layer.id, own]]);
    const all = get(layers);
    for (const { corner: c, ref } of seamPartners) {
      const target = all.find((l) => l.id === ref.layerId);
      if (!target) continue;
      const next = updates.get(ref.layerId) ?? { ...target.corners };
      next[ref.corner] = { ...own[c] };
      updates.set(ref.layerId, next);
    }
    project.setCornersBatch(updates);
  }

  function beginMoveDrag(clientX: number, clientY: number) {
    initialCorners = $selectedLayer ? structuredClone($selectedLayer.corners) : null;
    captureBatchInitial();
    moveSnapPoints = $selectedLayer ? moveSnapPointsFor($selectedLayer) : [];
    startTravel(clientX, clientY);
    startSnap(moveSnapPoints);
  }

  // Handle edge drag (moves both corners on that edge)
  function handleEdgeMouseDown(edge: 'top' | 'bottom' | 'left' | 'right', e: MouseEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    e.stopPropagation();
    releaseFormControlFocus();
    dragging = 'edge';
    dragTarget = edge;
    if ($selectedLayer && !selectionBoundsPx) selectMappingPoint({ kind: 'edge', layerId: $selectedLayer.id, edge });
    else clearMappingPointSelection();

    initialCorners = $selectedLayer ? structuredClone($selectedLayer.corners) : null;
    captureBatchInitial(true);
    batchEdgeBounds = batchInitialCorners.size > 1
      ? getCornersBounds(batchInitialCorners.values())
      : null;
    startTravel(e.clientX, e.clientY);
    // The edge's two corners snap; a mesh or shaped layer is not drawn by
    // its corners, so its edge drags stay free.
    const [a, b] = EDGE_CORNERS[edge];
    const snapsCorners = !!initialCorners && !batchEdgeBounds && !hideCorners && !nonRectShape;
    startSnap(snapsCorners && initialCorners ? [initialCorners[a], initialCorners[b]] : null);

    listenMouseDrag();
  }

  // Handle move (center handle)
  function handleMoveMouseDown(e: MouseEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    e.stopPropagation();
    releaseFormControlFocus();
    dragging = 'move';
    dragTarget = 'center';
    clearMappingPointSelection();
    beginMoveDrag(e.clientX, e.clientY);

    listenMouseDrag();
  }

  // Handle rotation
  function handleRotateMouseDown(e: MouseEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = 'rotate';
    dragTarget = 'rotate';
    clearMappingPointSelection();

    const rect = containerEl.getBoundingClientRect();
    // Account for zoom when storing initial position
    dragStartPos = { x: (e.clientX - rect.left) / zoom, y: (e.clientY - rect.top) / zoom };
    initialCorners = $selectedLayer ? structuredClone($selectedLayer.corners) : null;
    // A multi-selection (or a group with its children) turns round its
    // shared centre, so the primary layer is part of the set.
    captureBatchInitial(true);

    listenMouseDrag();
  }

  // Handle uniform scale
  function handleScaleMouseDown(e: MouseEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = 'scale';
    dragTarget = 'scale';
    clearMappingPointSelection();

    const rect = containerEl.getBoundingClientRect();
    scaleStartY = (e.clientY - rect.top) / zoom;
    scaleInitialCorners = $selectedLayer ? structuredClone($selectedLayer.corners) : null;
    initialCorners = scaleInitialCorners;
    captureBatchInitial(true);

    listenMouseDrag();
  }

  /** Corner, edge and move drags: start position plus pointer travel,
   *  snapped as one piece (utils/warpDrag.ts). */
  function dragTo(clientX: number, clientY: number, fine: boolean, bypass: boolean) {
    if (!dragging || !$selectedLayer) return;
    const travel = travelTo(clientX, clientY, fine);
    if (dragging === 'corner' && dragTarget && dragStartCorner) {
      const { point, hit } = dragPoint(snapSession, dragStartCorner, travel.offset, travel.px, bypass, pixelGrid(), fine);
      activeSnapHit = hit;
      setDraggedCorner($selectedLayer, dragTarget as keyof WarpCorners, point, dragStartCorner);
    } else if (dragging === 'edge' && dragTarget && initialCorners) {
      const edge = dragTarget as WarpEdge;
      if (batchEdgeBounds && batchInitialCorners.size > 1) {
        project.setCornersBatch(batchEdgeScale(edge, travel.offset.x, travel.offset.y));
        return;
      }
      const { corners, hit } = dragEdge(snapSession, initialCorners, edge, travel.offset, travel.px, bypass, pixelGrid(), fine);
      activeSnapHit = hit;
      project.setCorners($selectedLayer.id, corners);
    } else if (dragging === 'move' && initialCorners) {
      // The layer moves as one piece; so does the rest of a multi-selection.
      const { delta, hit } = rigidDragDelta(snapSession, moveSnapPoints, travel.offset, travel.px, bypass, pixelGrid(), fine);
      activeSnapHit = hit;
      const updates = batchDelta(delta.x, delta.y);
      updates.set($selectedLayer.id, translateCorners(initialCorners, delta));
      project.setCornersBatch(updates);
    }
  }

  // Pointer moves are applied once per frame with the latest position.
  type PointerSample = { clientX: number; clientY: number; fine: boolean; bypass: boolean };
  const pointerFrame = createFrameCoalescer((p: PointerSample) => applyPointerMove(p));

  function handleMouseMove(e: MouseEvent) {
    if (!dragging) return;
    pointerFrame.schedule({ clientX: e.clientX, clientY: e.clientY, fine: e.shiftKey, bypass: snapBypassed(e) });
  }

  function applyPointerMove(p: PointerSample) {
    if (!dragging || !$selectedLayer || !containerEl) return;

    if (dragging === 'corner' || dragging === 'edge' || dragging === 'move') {
      dragTo(p.clientX, p.clientY, p.fine, p.bypass);
      return;
    }

    const rect = containerEl.getBoundingClientRect();
    // Account for zoom transform when converting mouse position
    const x = (p.clientX - rect.left) / zoom;
    const y = (p.clientY - rect.top) / zoom;

    if (dragging === 'rotate' && dragStartPos && initialCorners) {
      // A multi-selection (or a group) turns round its shared centre; a
      // single layer round its own.
      const shared = batchInitialCorners.size > 1 && batchScaleCenter;
      const pivot = shared ? batchScaleCenter! : cornersCentroid(initialCorners);
      const pivotPixel = toPixel(pivot);

      // Screen angle (y down): positive is clockwise, as the pointer turns.
      const startAngle = Math.atan2(dragStartPos.y - pivotPixel.y, dragStartPos.x - pivotPixel.x);
      const currentAngle = Math.atan2(y - pivotPixel.y, x - pivotPixel.x);
      const deltaAngle = currentAngle - startAngle;

      if (shared) {
        project.setCornersBatch(batchRotate(deltaAngle, pivot));
      } else {
        project.setCorners(
          $selectedLayer.id,
          rotateCornersOnScreen(initialCorners, pivot, deltaAngle, { width: containerWidth, height: containerHeight }),
        );
      }
    } else if (dragging === 'scale' && scaleInitialCorners) {
      // Uniform scale: drag up to enlarge, down to shrink
      const deltaY = scaleStartY - y; // positive = up = bigger
      const sensitivity = 0.005;
      const scaleFactor = Math.max(0.05, Math.min(10, 1 + deltaY * sensitivity));
      if (batchInitialCorners.size > 1 && batchScaleCenter) {
        project.setCornersBatch(batchScale(scaleFactor, batchScaleCenter));
        return;
      }
      project.setCorners(
        $selectedLayer.id,
        scaleCornersAround(scaleInitialCorners, cornersCentroid(scaleInitialCorners), scaleFactor),
      );
    }
  }

  function clearDragSnap() {
    dragTravel = null;
    dragStartCorner = null;
    moveSnapPoints = [];
    snapSession = null;
    snapOutlines = [];
    activeSnapHit = null;
  }

  function listenMouseDrag() {
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    // Focus leaving the window mid-drag (Cmd-Tab, a dialog) never sends
    // the mouseup: end the drag there instead of leaving it attached.
    window.addEventListener('blur', handleMouseUp);
  }

  function handleMouseUp() {
    // The last move waiting for its frame lands before the undo step.
    pointerFrame.flush();
    if (dragging) recordDiscreteAction();
    dragging = null;
    dragTarget = null;
    dragStartPos = null;
    initialCorners = null;
    scaleStartY = 0;
    scaleInitialCorners = null;
    batchScaleCenter = null;
    batchEdgeBounds = null;
    clearDragSnap();
    clearCornerGroupDrag();
    batchInitialCorners.clear();
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
    window.removeEventListener('blur', handleMouseUp);
  }

  // Touch events
  /** Per-corner timestamp of the previous tap. Used to detect a
   *  double-tap that enters fine-tune mode. 350ms is the threshold —
   *  longer than the typical iOS double-tap (~250ms) so users on
   *  slower devices still register. */
  const lastTapAt = new Map<keyof WarpCorners, number>();
  const DOUBLE_TAP_MS = 350;

  /** When set, the on-canvas arrow nudgers are visible and key-press
   *  / button-tap events move this corner by 1 project pixel. The
   *  pad only renders on touch-primary devices (mobile / tablet) —
   *  desktop users have keyboard arrow keys for the same job, so
   *  showing the pad there is just chrome. */
  let fineTuneCorner: keyof WarpCorners | null = null;
  const isTouchPrimary = typeof window !== 'undefined' &&
    (('ontouchstart' in window) || (navigator.maxTouchPoints ?? 0) > 0) &&
    // Heuristic: phones / tablets report coarse pointer; laptops with
    // touchscreens report fine. Suppresses the pad on Surface devices
    // / touchscreen monitors where the user has a mouse + keyboard.
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  function handleCornerTouchStart(corner: keyof WarpCorners, e: TouchEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    // Detect double-tap on the same corner → enter fine-tune mode.
    // Don't start a drag in that case; the user wants the nudgers.
    const now = performance.now();
    const prev = lastTapAt.get(corner) ?? 0;
    if (now - prev < DOUBLE_TAP_MS) {
      fineTuneCorner = corner;
      if ($selectedLayer) selectMappingPoint({ kind: 'corner', layerId: $selectedLayer.id, corner });
      lastTapAt.delete(corner);
      return;
    }
    lastTapAt.set(corner, now);
    dragging = 'corner';
    dragTarget = corner;
    if ($selectedLayer) selectMappingPoint({ kind: 'corner', layerId: $selectedLayer.id, corner });
    const touch = e.touches[0];
    beginCornerDrag(corner, touch.clientX, touch.clientY);
    listenTouchDrag();
  }

  /** Move the fine-tune corner by exactly one project-pixel step in
   *  the given direction. Honors warpDragGranularity so a user who
   *  sets the snap to 5px gets 5px nudges from the arrows too. */
  function nudgeFineTune(arrow: FineTuneArrow) {
    if (!fineTuneCorner || !$selectedLayer || $selectedLayer.locked) return;
    const proj = get(project);
    const cur = $selectedLayer.corners[fineTuneCorner];
    const next = fineTuneNudgedPoint(cur, arrow, proj.width, proj.height, get(settings).ui.warpDragGranularity);
    project.setCorner($selectedLayer.id, fineTuneCorner, next);
    scheduleHistorySnapshot();
  }

  // The pad belongs to the selected corner; Escape or a click on the
  // canvas lets go of both.
  $: if (fineTuneCorner && selectedCorner !== fineTuneCorner) fineTuneCorner = null;

  function exitFineTune() { fineTuneCorner = null; }

  function handleMoveTouchStart(e: TouchEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    dragging = 'move';
    dragTarget = 'center';
    clearMappingPointSelection();
    const touch = e.touches[0];
    beginMoveDrag(touch.clientX, touch.clientY);

    listenTouchDrag();
  }

  function listenTouchDrag() {
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd);
    window.addEventListener('touchcancel', handleTouchEnd);
    window.addEventListener('blur', handleTouchEnd);
  }

  function handleTouchMove(e: TouchEvent) {
    if (!dragging || !$selectedLayer || !containerEl) return;
    e.preventDefault();
    const touch = e.touches[0];
    if (!touch) return;
    pointerFrame.schedule({ clientX: touch.clientX, clientY: touch.clientY, fine: false, bypass: false });
  }

  function handleTouchEnd() {
    pointerFrame.flush();
    if (dragging) recordDiscreteAction();
    dragging = null;
    dragTarget = null;
    dragStartPos = null;
    initialCorners = null;
    clearDragSnap();
    clearCornerGroupDrag();
    batchScaleCenter = null;
    batchInitialCorners.clear();
    window.removeEventListener('touchmove', handleTouchMove);
    window.removeEventListener('touchend', handleTouchEnd);
    window.removeEventListener('touchcancel', handleTouchEnd);
    window.removeEventListener('blur', handleTouchEnd);
  }

  // Unmounted mid-drag (the layer was deselected, the tab changed): end
  // the drag so no window listener outlives the component.
  onDestroy(() => {
    handleMouseUp();
    handleTouchEnd();
  });

  // Corner handle positions.
  //
  // containerWidth/Height are named in each expression on purpose: toPixel()
  // reads them from its closure, which Svelte's dependency tracking cannot
  // see, so these blocks only recomputed when `corners` changed. Any pure
  // resize of the editor canvas — opening/closing the keyframe panel, resizing
  // the window — left the handles and outline at their previous pixel
  // positions until a click on the layer happened to change `corners`.
  $: corners = $selectedLayer?.corners;
  $: handlePositions = corners && containerWidth > 0 && containerHeight > 0
    ? {
        topLeft: toPixel(corners.topLeft),
        topRight: toPixel(corners.topRight),
        bottomLeft: toPixel(corners.bottomLeft),
        bottomRight: toPixel(corners.bottomRight),
      }
    : null;

  // Edge midpoint positions
  $: edgePositions = corners && handlePositions && containerWidth > 0 && containerHeight > 0
    ? {
        top: toPixel(getEdgeMidpoint(corners, 'top')),
        bottom: toPixel(getEdgeMidpoint(corners, 'bottom')),
        left: toPixel(getEdgeMidpoint(corners, 'left')),
        right: toPixel(getEdgeMidpoint(corners, 'right')),
      }
    : null;

  // A layer drawn small (a small slice, or zoomed out) would be buried under
  // its own handles: below this many pixels on its shortest side, the move
  // handle goes outside it, the edge bars give way and the corners shrink.
  const COMPACT_SIDE_PX = 120;
  $: shortestSidePx = handlePositions
    ? Math.min(
        Math.hypot(handlePositions.topRight.x - handlePositions.topLeft.x, handlePositions.topRight.y - handlePositions.topLeft.y),
        Math.hypot(handlePositions.bottomRight.x - handlePositions.bottomLeft.x, handlePositions.bottomRight.y - handlePositions.bottomLeft.y),
        Math.hypot(handlePositions.bottomLeft.x - handlePositions.topLeft.x, handlePositions.bottomLeft.y - handlePositions.topLeft.y),
        Math.hypot(handlePositions.bottomRight.x - handlePositions.topRight.x, handlePositions.bottomRight.y - handlePositions.topRight.y),
      )
    : Infinity;
  $: compact = !selectionBoundsPx && shortestSidePx < COMPACT_SIDE_PX;

  // Center position for move handle
  $: centerPosition = corners && containerWidth > 0 && containerHeight > 0
    ? toPixel(getCenter(corners))
    : null;

  // Rotation handle position (above top edge)
  $: rotatePosition = edgePositions
    ? { x: edgePositions.top.x, y: edgePositions.top.y - 40 }
    : null;

  // Scale handle position (below bottom edge)
  $: scalePosition = edgePositions
    ? { x: edgePositions.bottom.x, y: edgePositions.bottom.y + 40 }
    : null;

  $: selectedTransformLayers = (() => {
    const ids = $selectedLayerIds;
    if (!ids || ids.length <= 1) return [];
    return $layers.filter(l => ids.includes(l.id) && !l.locked && l.corners);
  })();
  $: selectionBounds = selectedTransformLayers.length > 1
    ? getCornersBounds(selectedTransformLayers.map(l => l.corners))
    : null;
  $: selectionBoundsPx = selectionBounds
    ? {
        left: selectionBounds.minX * containerWidth,
        right: selectionBounds.maxX * containerWidth,
        top: (1 - selectionBounds.maxY) * containerHeight,
        bottom: (1 - selectionBounds.minY) * containerHeight,
      }
    : null;
  $: groupScalePosition = selectionBoundsPx
    ? { x: selectionBoundsPx.right + 26, y: selectionBoundsPx.bottom + 26 }
    : null;
  $: visibleScalePosition = groupScalePosition ?? scalePosition;
  // Multi-select: edge handles sit on the shared selection bounds so a
  // drag stretches the whole selection from that edge.
  $: selectionEdgePositions = selectionBoundsPx
    ? {
        top: {
          x: (selectionBoundsPx.left + selectionBoundsPx.right) / 2,
          y: selectionBoundsPx.top,
        },
        bottom: {
          x: (selectionBoundsPx.left + selectionBoundsPx.right) / 2,
          y: selectionBoundsPx.bottom,
        },
        left: {
          x: selectionBoundsPx.left,
          y: (selectionBoundsPx.top + selectionBoundsPx.bottom) / 2,
        },
        right: {
          x: selectionBoundsPx.right,
          y: (selectionBoundsPx.top + selectionBoundsPx.bottom) / 2,
        },
      }
    : null;
  $: visibleEdgePositions = selectionEdgePositions ?? edgePositions;

  // Draw the dashed bounding rectangle connecting the four corner
  // warp handles. We HIDE this rectangle whenever the layer has a
  // non-rectangular shape mask enabled — the user's complaint was
  // that custom/polygon/circle/etc. shapes were visually surrounded
  // by a misleading "rectangle outline" even though the content is
  // clipped to the shape. The corner handles themselves still
  // render (they're the warp inputs), just the connecting rectangle
  // is suppressed so the shape's own outline is the only visible
  // boundary.
  $: shapeHidesBoundingRect = !!(
    $selectedLayer?.layerShape?.enabled &&
    $selectedLayer.layerShape.type &&
    $selectedLayer.layerShape.type !== 'rectangle'
  );
  // Suppress the bbox corner + edge handles when the layer's shape is
  // not a rectangle — non-rect shapes get their polygon-vertex
  // handles from CustomShapeHandles (custom) or LayerShape's shape-
  // warp controls (circle/triangle), and showing the bbox handles on
  // top creates two competing edit systems the user has to choose
  // between. Move/Rotate/Scale stay visible so users can still
  // reposition the whole layer as a unit.
  $: nonRectShape = shapeHidesBoundingRect;
  $: lines = (handlePositions && !shapeHidesBoundingRect)
    ? [
        { from: handlePositions.topLeft, to: handlePositions.topRight },
        { from: handlePositions.topRight, to: handlePositions.bottomRight },
        { from: handlePositions.bottomRight, to: handlePositions.bottomLeft },
        { from: handlePositions.bottomLeft, to: handlePositions.topLeft },
      ]
    : [];
</script>

<div data-help-page="projection-mapping"
  class="warp-handles"
  class:interaction-only={interactionOnly}
  bind:this={containerEl}
  style="width: {containerWidth}px; height: {containerHeight}px;"
>
  {#if $selectedLayer && handlePositions && edgePositions && centerPosition}
    <!-- Edge lines -->
    <svg class="lines-overlay" width={containerWidth} height={containerHeight}>
      {#each lines as line}
        <line
          x1={line.from.x}
          y1={line.from.y}
          x2={line.to.x}
          y2={line.to.y}
          stroke="#BB86FC"
          stroke-width="2"
          stroke-dasharray="5,5"
        />
      {/each}

      <!-- Line to rotation handle -->
      {#if rotatePosition}
        <line
          x1={edgePositions.top.x}
          y1={edgePositions.top.y}
          x2={rotatePosition.x}
          y2={rotatePosition.y}
          stroke="#BB86FC"
          stroke-width="1"
          stroke-dasharray="3,3"
        />
      {/if}

      <!-- Other layers' outlines while dragging: what the drag can snap to -->
      {#if dragging}
        {#each snapOutlines as outline (outline.layerId)}
          <polygon
            points={outline.path.map((p) => { const px = toPixel(p); return `${px.x},${px.y}`; }).join(' ')}
            fill="none"
            stroke="var(--ga-blue-a28)"
            stroke-width="1"
            stroke-dasharray="4,4"
          />
        {/each}
      {/if}

      <!-- Snap indicator -->
      {#if activeSnapHit}
        {@const snapPx = toPixel(activeSnapHit.point)}
        {#if activeSnapHit.kind === 'corner'}
          <circle cx={snapPx.x} cy={snapPx.y} r="8" fill="none" stroke="#00ff88" stroke-width="2.5" class="snap-indicator" />
          <circle cx={snapPx.x} cy={snapPx.y} r="3" fill="#00ff88" />
        {:else if activeSnapHit.kind === 'edge'}
          <circle cx={snapPx.x} cy={snapPx.y} r="6" fill="none" stroke="#00ff88" stroke-width="2" class="snap-indicator" />
          <line x1={snapPx.x - 8} y1={snapPx.y} x2={snapPx.x + 8} y2={snapPx.y} stroke="#00ff88" stroke-width="1.5" />
          <line x1={snapPx.x} y1={snapPx.y - 8} x2={snapPx.x} y2={snapPx.y + 8} stroke="#00ff88" stroke-width="1.5" />
        {:else}
          {#if activeSnapHit.lineX !== undefined}
            <line x1={activeSnapHit.lineX * containerWidth} y1="0" x2={activeSnapHit.lineX * containerWidth} y2={containerHeight} stroke="#00ff88" stroke-width="1" stroke-dasharray="6,4" opacity="0.8" />
          {/if}
          {#if activeSnapHit.lineY !== undefined}
            <line x1="0" y1={(1 - activeSnapHit.lineY) * containerHeight} x2={containerWidth} y2={(1 - activeSnapHit.lineY) * containerHeight} stroke="#00ff88" stroke-width="1" stroke-dasharray="6,4" opacity="0.8" />
          {/if}
        {/if}
      {/if}

      <!-- Line to scale handle -->
      {#if selectionBoundsPx}
        <rect
          x={selectionBoundsPx.left}
          y={selectionBoundsPx.top}
          width={selectionBoundsPx.right - selectionBoundsPx.left}
          height={selectionBoundsPx.bottom - selectionBoundsPx.top}
          fill="color-mix(in srgb, var(--ga-coral, #ff6f5e) 4%, transparent)"
          stroke="var(--ga-coral, #ff6f5e)"
          stroke-width="2"
          stroke-dasharray="7,4"
        />
      {/if}
      {#if visibleScalePosition}
        <line
          x1={selectionBoundsPx ? selectionBoundsPx.right : edgePositions.bottom.x}
          y1={selectionBoundsPx ? selectionBoundsPx.bottom : edgePositions.bottom.y}
          x2={visibleScalePosition.x}
          y2={visibleScalePosition.y}
          stroke="var(--ga-blue-300)"
          stroke-width="1"
          stroke-dasharray="3,3"
        />
      {/if}
    </svg>

    <!-- Handles on the canvas edge are drawn whole inside it (half would
         be under a side panel); their points and outlines keep their true
         positions. See utils/warpHandleLayout.ts. -->
    <!-- Corner handles — hidden in mesh mode (overlap with mesh-grid
         corner handles) AND when the layer carries a non-rectangle
         shape (the polygon's own vertex handles in CustomShapeHandles
         become the primary warps). -->
    {#if !hideCorners && !nonRectShape}
      {#each Object.entries(handlePositions) as [corner, pos]}
        <div
          class="handle corner-handle"
          class:compact
          class:dragging={dragging === 'corner' && dragTarget === corner}
          class:selected={(selectedCorner === corner || $mappingCornerGroup.includes(corner as keyof WarpCorners)) && dragging !== 'corner'}
          class:locked={$selectedLayer.locked}
          style="left: {insetEdgeHandle(pos.x, containerWidth, 10)}px; top: {insetEdgeHandle(pos.y, containerHeight, 10)}px;"
          onmousedown={(e) => handleCornerMouseDown(corner as keyof WarpCorners, e)}
          ontouchstart={(e) => handleCornerTouchStart(corner as keyof WarpCorners, e)}
          role="button"
          tabindex="0"
          aria-label="Warp corner {corner}"
        >
          <span class="handle-label">{corner.replace(/([A-Z])/g, ' $1').trim()}{selectedCorner === corner ? ' (selected)' : ''}</span>
        </div>
      {/each}
    {/if}

    <!-- Edge handles (bars) — also suppressed for non-rect shapes
         (same reasoning as the corner handles above). -->
    {#each (nonRectShape || compact || !visibleEdgePositions ? [] : Object.entries(visibleEdgePositions)) as [edge, pos]}
      <div
        class="handle edge-handle edge-{edge}"
        class:dragging={dragging === 'edge' && dragTarget === edge}
        class:selected={selectedEdge === edge && dragging !== 'edge'}
        class:locked={$selectedLayer.locked}
        style="left: {insetEdgeHandle(pos.x, containerWidth, edge === 'left' || edge === 'right' ? 6 : 20)}px; top: {insetEdgeHandle(pos.y, containerHeight, edge === 'left' || edge === 'right' ? 20 : 6)}px;"
        onmousedown={(e) => handleEdgeMouseDown(edge as 'top' | 'bottom' | 'left' | 'right', e)}
        role="button"
        tabindex="0"
        aria-label={selectionBoundsPx ? `Stretch selected layers from ${edge} edge` : `Move ${edge} edge`}
      >
      </div>
    {/each}

    <!-- Center move handle — offset above top-left in mesh/shape-warp mode so it doesn't block center handles -->
    {@const offsetMove = (hideCorners || shapeWarpActive || compact) && handlePositions}
    {@const moveX = offsetMove ? handlePositions.topLeft.x - 30 : centerPosition.x}
    {@const moveY = offsetMove ? handlePositions.topLeft.y - 30 : centerPosition.y}
    <div
      class="handle move-handle"
      class:mesh-offset={hideCorners || shapeWarpActive || compact}
      class:dragging={dragging === 'move'}
      class:locked={$selectedLayer.locked}
      style="left: {moveX}px; top: {moveY}px;"
      onmousedown={handleMoveMouseDown}
      ontouchstart={handleMoveTouchStart}
      role="button"
      tabindex="0"
      aria-label="Move layer"
    >
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M12 2L12 22M2 12L22 12M12 2L8 6M12 2L16 6M12 22L8 18M12 22L16 18M2 12L6 8M2 12L6 16M22 12L18 8M22 12L18 16" />
      </svg>
    </div>

    <!-- Rotation handle -->
    {#if rotatePosition}
      <div
        class="handle rotate-handle"
        class:dragging={dragging === 'rotate'}
        class:locked={$selectedLayer.locked}
        style="left: {rotatePosition.x}px; top: {rotatePosition.y}px;"
        onmousedown={handleRotateMouseDown}
        role="button"
        tabindex="0"
        aria-label="Rotate layer"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 12a9 9 0 11-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
        </svg>
      </div>
    {/if}

    <!-- Scale handle -->
    {#if visibleScalePosition}
      <div
        class="handle scale-handle"
        class:group-scale={!!selectionBoundsPx}
        class:dragging={dragging === 'scale'}
        class:locked={$selectedLayer.locked}
        style="left: {visibleScalePosition.x}px; top: {visibleScalePosition.y}px;"
        onmousedown={handleScaleMouseDown}
        role="button"
        tabindex="0"
        aria-label={selectionBoundsPx ? 'Scale selected layers' : 'Scale layer'}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>
        </svg>
      </div>
    {/if}

    <!-- Fine-tune nudger pad — appears after a double-tap on a
         corner handle (mobile / touch primary, also clickable on
         desktop). Each arrow tap moves the selected corner by one
         project-pixel step. The pad floats just below-right of the
         center handle so it doesn't cover the corners being adjusted.
         Tap × to dismiss. -->
    {#if fineTuneCorner && centerPosition && isTouchPrimary}
      <div
        class="fine-tune-pad"
        style="left: {centerPosition.x + 60}px; top: {centerPosition.y - 60}px;"
        onmousedown={(e) => e.stopPropagation()}
        ontouchstart={(e) => e.stopPropagation()}
        role="group"
        aria-label="Fine-tune {fineTuneCorner}"
      >
        <div class="ft-label">{fineTuneCorner.replace(/([A-Z])/g, ' $1').trim()}</div>
        <button class="ft-btn ft-up"    onclick={() => nudgeFineTune('up')}    aria-label="Up">▲</button>
        <button class="ft-btn ft-left"  onclick={() => nudgeFineTune('left')}  aria-label="Left">◀</button>
        <button class="ft-btn ft-exit"  onclick={exitFineTune}                aria-label="Exit fine-tune">×</button>
        <button class="ft-btn ft-right" onclick={() => nudgeFineTune('right')} aria-label="Right">▶</button>
        <button class="ft-btn ft-down"  onclick={() => nudgeFineTune('down')}  aria-label="Down">▼</button>
      </div>
    {/if}

  {/if}
</div>

<style>
  .warp-handles {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    z-index: 50;
  }

  .lines-overlay {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    overflow: visible;
  }

  .handle {
    position: absolute;
    pointer-events: auto;
    transition: transform 0.1s ease, background 0.1s ease;
    z-index: 50;
  }

  /* In native mode, the opaque canvas-sized Metal presenter naturally hides
     this DOM chrome inside the project canvas. Overflow stays visible in the
     surrounding workspace, so handles retain their true off-canvas position
     instead of being clamped or disappearing. */
  .warp-handles.interaction-only .handle {
    transition: none;
  }

  /* Corner handles (circles) */
  .corner-handle {
    width: 20px;
    height: 20px;
    margin-left: -10px;
    margin-top: -10px;
    background: #BB86FC;
    border: 2px solid #fff;
    border-radius: 50%;
    cursor: grab;
  }

  .corner-handle.compact {
    width: 12px;
    height: 12px;
    margin-left: -6px;
    margin-top: -6px;
    border-width: 1.5px;
  }

  .corner-handle:hover {
    transform: scale(1.2);
    background: #CF6EFF;
  }

  .corner-handle.dragging {
    cursor: grabbing;
    transform: scale(1.3);
    background: #ffff00;
  }

  .corner-handle.selected {
    background: #00ff88;
    transform: scale(1.2);
    box-shadow: 0 0 10px #00ff88, 0 0 20px rgba(0, 255, 136, 0.5);
  }

  .corner-handle.locked {
    background: #666;
    cursor: not-allowed;
  }

  .handle-label {
    position: absolute;
    bottom: 100%;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(0, 0, 0, 0.8);
    color: #fff;
    font-size: 11px;
    padding: 2px 6px;
    border-radius: 3px;
    white-space: nowrap;
    opacity: 0;
    transition: opacity 0.2s;
    pointer-events: none;
    margin-bottom: 4px;
  }

  .corner-handle:hover .handle-label {
    opacity: 1;
  }

  /* Edge handles (rectangles) */
  .edge-handle {
    background: var(--ga-blue-300);
    border: 2px solid #fff;
    border-radius: 3px;
    cursor: move;
  }

  .edge-handle.edge-top,
  .edge-handle.edge-bottom {
    width: 40px;
    height: 12px;
    margin-left: -20px;
    margin-top: -6px;
  }

  .edge-handle.edge-left,
  .edge-handle.edge-right {
    width: 12px;
    height: 40px;
    margin-left: -6px;
    margin-top: -20px;
  }

  .edge-handle:hover {
    background: var(--ga-blue-300);
    transform: scale(1.1);
  }

  .edge-handle.dragging {
    background: #ffff00;
    transform: scale(1.15);
  }

  .edge-handle.selected {
    background: #00ff88;
    transform: scale(1.15);
    box-shadow: 0 0 10px #00ff88, 0 0 20px rgba(0, 255, 136, 0.5);
  }

  .edge-handle.locked {
    background: #666;
    cursor: not-allowed;
  }

  /* Move handle (center, cross icon) */
  .move-handle {
    width: 36px;
    height: 36px;
    margin-left: -18px;
    margin-top: -18px;
    background: rgba(0, 0, 0, 0.7);
    border: 2px solid #BB86FC;
    border-radius: 50%;
    cursor: grab;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #BB86FC;
  }

  .move-handle.mesh-offset {
    width: 28px;
    height: 28px;
    margin-left: -14px;
    margin-top: -14px;
    opacity: 0.8;
  }

  .move-handle:hover {
    background: var(--ga-blue-a16);
    transform: scale(1.1);
    opacity: 1;
  }

  .move-handle.dragging {
    cursor: grabbing;
    background: rgba(255, 255, 0, 0.3);
    border-color: #ffff00;
    color: #ffff00;
    transform: scale(1.15);
  }

  .move-handle.locked {
    border-color: #666;
    color: #666;
    cursor: not-allowed;
  }

  /* Rotation handle */
  .rotate-handle {
    width: 28px;
    height: 28px;
    margin-left: -14px;
    margin-top: -14px;
    background: rgba(0, 0, 0, 0.7);
    border: 2px solid #ff00aa;
    border-radius: 50%;
    cursor: grab;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #ff00aa;
  }

  .rotate-handle:hover {
    background: rgba(255, 0, 170, 0.2);
    transform: scale(1.1);
  }

  .rotate-handle.dragging {
    cursor: grabbing;
    background: rgba(255, 255, 0, 0.3);
    border-color: #ffff00;
    color: #ffff00;
    transform: scale(1.15);
  }

  .rotate-handle.locked {
    border-color: #666;
    color: #666;
    cursor: not-allowed;
  }

  /* Scale handle */
  .scale-handle {
    width: 28px;
    height: 28px;
    margin-left: -14px;
    margin-top: -14px;
    background: rgba(0, 0, 0, 0.7);
    border: 2px solid var(--ga-blue-300);
    border-radius: 50%;
    cursor: ns-resize;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ga-blue-300);
  }

  .scale-handle:hover {
    background: var(--ga-blue-a16);
    transform: scale(1.1);
  }

  .scale-handle.dragging {
    cursor: ns-resize;
    background: rgba(255, 255, 0, 0.3);
    border-color: #ffff00;
    color: #ffff00;
    transform: scale(1.15);
  }

  .scale-handle.locked {
    border-color: #666;
    color: #666;
    cursor: not-allowed;
  }

  /* Cross-layer snap indicator pulse */
  :global(.snap-indicator) {
    animation: snap-pulse 0.4s ease-in-out infinite alternate;
  }

  @keyframes snap-pulse {
    from { opacity: 0.5; }
    to { opacity: 1; }
  }

  /* ── Fine-tune nudger pad ── */
  /* 3x3 grid of arrow buttons (up / left / × / right / down with the
     diagonals empty) that floats over the canvas when fine-tune mode
     is active. Each tap moves the selected corner by exactly one
     project-pixel step. Sized for touch (44px hit targets per Apple's
     guidelines) but works fine with mouse too. */
  .fine-tune-pad {
    position: absolute;
    display: grid;
    grid-template-columns: 44px 44px 44px;
    grid-template-rows: auto 44px 44px 44px;
    gap: 4px;
    padding: 8px;
    background: rgba(10, 10, 14, 0.92);
    border: 1px solid var(--ga-blue-300);
    border-radius: 8px;
    box-shadow: 0 4px 24px var(--ga-blue-a28);
    z-index: 30;
    backdrop-filter: blur(8px);
  }
  .ft-label {
    grid-column: 1 / -1;
    grid-row: 1;
    text-align: center;
    font-size: 11px;
    letter-spacing: 1px;
    color: var(--ga-blue-300);
    text-transform: uppercase;
    font-weight: 600;
  }
  .ft-btn {
    width: 44px;
    height: 44px;
    background: var(--bg-tertiary, #14141a);
    border: 1px solid #2a2a30;
    border-radius: 6px;
    color: var(--text-primary, #ddd);
    font-size: 14px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    touch-action: manipulation;  /* suppress 300ms tap delay on iOS */
  }
  .ft-btn:hover, .ft-btn:active {
    background: var(--ga-blue-a16);
    border-color: var(--ga-blue-300);
    color: #fff;
  }
  .ft-up    { grid-column: 2; grid-row: 2; }
  .ft-left  { grid-column: 1; grid-row: 3; }
  .ft-exit  { grid-column: 2; grid-row: 3; color: #ff8888; border-color: #3a2a2a; }
  .ft-exit:hover { background: rgba(255, 68, 68, 0.15); border-color: #ff8888; }
  .ft-right { grid-column: 3; grid-row: 3; }
  .ft-down  { grid-column: 2; grid-row: 4; }
</style>
