<script lang="ts">
  import { selectedLayer, project } from '../stores/layers';
  import { get } from 'svelte/store';
  import { beginGesture, endGesture, runAsOneStep } from '../stores/historyHooks';
  import { isTypingTarget } from '../utils/studioModalKeys';
  import { penModeForKey } from '../utils/customShapePenKeys';
  import type { Point2D, BezierPoint } from '../types';
  import { onDestroy } from 'svelte';
  import { layerOutlineMeshGrid } from '../utils/meshWarp';
  import { canvasToLayerUv, layerUsesPerspective, layerUvToCanvas } from '../utils/layerQuad';
  import { advanceDragTravel, beginDragTravel, dragTravelNormalized, type DragTravel } from '../utils/mappingSnap';
  import { clearMappingPointSelection, mappingPointSelection, selectMappingPoint } from '../stores/mappingPointSelection';

  // Container dimensions (set by parent)
  export let containerWidth: number = 800;
  export let containerHeight: number = 600;
  export let zoom: number = 1;

  type DragTarget = 'vertex' | 'cpIn' | 'cpOut' | null;
  type PenMode = 'edit' | 'add' | 'remove';

  let dragging: DragTarget = null;
  let dragVertexIndex: number = -1;
  // A drag moves the vertex (or curve handle) from where it was at the
  // press by the pointer's travel, Shift a tenth as far. Vertices never
  // snap: they go exactly where they are dragged.
  let dragStartPoint: BezierPoint | null = null;
  let dragStartCanvas: Point2D | null = null;
  let dragTravel: DragTravel | null = null;
  let mousePos: { x: number; y: number } = { x: 0, y: 0 };
  let hoverEdgeIndex: number = -1;
  // The vertex (or its curve handle) the arrow keys move: the one pressed
  // last. App.svelte's arrow-key handler moves it; see utils/mappingNudge.ts.
  $: shapeRef = $mappingPointSelection?.kind === 'shape-vertex' && $mappingPointSelection.layerId === $selectedLayer?.id
    ? $mappingPointSelection
    : null;
  $: selectedVertexIndex = shapeRef ? shapeRef.index : -1;
  $: selectedHandle = shapeRef?.handle ?? null;

  function selectVertex(index: number, handle?: 'cpIn' | 'cpOut') {
    const layerId = $selectedLayer?.id;
    if (!layerId || index < 0) { clearMappingPointSelection(); return; }
    selectMappingPoint(handle ? { kind: 'shape-vertex', layerId, index, handle } : { kind: 'shape-vertex', layerId, index });
  }
  let penMode: PenMode = 'edit';

  const EDGE_HIT_THRESHOLD = 10; // pixels
  const DRAG_BEND_THRESHOLD = 4; // pixels — drag farther than this to convert click into a curve

  // Pen-tool drag state for click-and-drag-to-bend (Illustrator style).
  // Tracks an in-progress "add point" gesture. Point isn't added to the
  // store until mouseup so we know whether to add it as a sharp corner
  // (no drag) or as a smooth bezier point with handles (significant drag).
  type PenDraft = {
    /** Anchor position in normalized UV space — fixed at mousedown. */
    anchor: Point2D;
    /** Current pixel position while dragging. */
    dragPx: { x: number; y: number };
    /** True once drag distance exceeds DRAG_BEND_THRESHOLD. */
    isCurve: boolean;
    /** When true: we're inserting on an existing edge (add mode); else appending in draw mode. */
    insertOnEdge: boolean;
    /** For insertOnEdge: which edge index. */
    edgeIndex: number;
  } | null;
  let penDraft: PenDraft = null;
  let containerEl: HTMLDivElement | null = null;

  // Layer corners for bilinear warp
  $: corners = $selectedLayer?.corners ?? {
    topLeft: { x: 0, y: 1 }, topRight: { x: 1, y: 1 },
    bottomLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 0 },
  };

  // Forward bilinear: UV (0-1) → warped normalized position → pixel.
  // Reactive (not a plain function) so vertexPixels, svgPath and the handle
  // markup re-run when the editor canvas resizes or the corners move;
  // otherwise the handles stay at the old pixel size after e.g. opening the
  // Stage Designer, and a drag makes the shape jump.
  // The outline stays where it was drawn: a mesh warps the content inside a
  // Custom Shape, not the shape, so the handles go through the corners only
  // (layerOutlineMeshGrid gives no mesh here).
  $: renderMesh = $selectedLayer ? layerOutlineMeshGrid($selectedLayer) : null;
  /* A Perspective layer's corners pin it with the homography the core draws. */
  $: perspective = layerUsesPerspective($selectedLayer);

  let toPixel: (point: Point2D) => { x: number; y: number };
  $: toPixel = (point: Point2D): { x: number; y: number } => {
    const c = layerUvToCanvas(corners, renderMesh, point, perspective);
    return { x: c.x * containerWidth, y: (1 - c.y) * containerHeight };
  };

  // Pixel → layer UV: back through the corner pin, then the mesh.
  function toNormalized(px: number, py: number): Point2D {
    const canvas = { x: px / containerWidth, y: 1 - py / containerHeight };
    return canvasToLayerUv(corners, renderMesh, canvas, perspective) ?? canvas;
  }

  // Distance from point to line segment
  function distToSegment(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): { dist: number; t: number } {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return { dist: Math.hypot(p.x - a.x, p.y - a.y), t: 0 };
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    const projX = a.x + t * dx, projY = a.y + t * dy;
    return { dist: Math.hypot(p.x - projX, p.y - projY), t };
  }

  // Cubic bezier point at t
  function cubicBezier(p0: {x:number,y:number}, cp1: {x:number,y:number}, cp2: {x:number,y:number}, p3: {x:number,y:number}, t: number): {x:number,y:number} {
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    return {
      x: mt2 * mt * p0.x + 3 * mt2 * t * cp1.x + 3 * mt * t2 * cp2.x + t2 * t * p3.x,
      y: mt2 * mt * p0.y + 3 * mt2 * t * cp1.y + 3 * mt * t2 * cp2.y + t2 * t * p3.y,
    };
  }

  // Min distance from point to a bezier/line segment (sampled)
  function distToBezierSegment(mouse: {x:number,y:number}, i: number): { dist: number; t: number } {
    const nextI = (i + 1) % customPoints.length;
    const a = customPoints[i];
    const b = customPoints[nextI];
    const aPx = vertexPixels[i];
    const bPx = vertexPixels[nextI];
    const hasCurve = a.cpOut || b.cpIn;
    if (!hasCurve) {
      return distToSegment(mouse, aPx, bPx);
    }
    // Sample bezier curve
    const cp1 = a.cpOut ? toPixel(a.cpOut) : aPx;
    const cp2 = b.cpIn ? toPixel(b.cpIn) : bPx;
    let minDist = Infinity;
    let bestT = 0;
    const steps = 20;
    for (let s = 0; s <= steps; s++) {
      const st = s / steps;
      const pt = cubicBezier(aPx, cp1, cp2, bPx, st);
      const d = Math.hypot(mouse.x - pt.x, mouse.y - pt.y);
      if (d < minDist) { minDist = d; bestT = st; }
    }
    return { dist: minDist, t: bestT };
  }

  // Get centroid of polygon
  function getCentroid(points: Point2D[]): Point2D {
    if (points.length === 0) return { x: 0.5, y: 0.5 };
    const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: sum.x / points.length, y: sum.y / points.length };
  }

  $: layerShape = $selectedLayer?.layerShape;
  $: isCustom = layerShape?.type === 'custom';
  $: customPoints = ((isCustom ? layerShape?.params.customPoints : []) ?? []) as BezierPoint[];
  $: isClosed = isCustom && (layerShape?.params.customClosed ?? false);

  // Pixel positions of vertices
  $: vertexPixels = customPoints.map(toPixel);

  // Build SVG path for bezier curves
  $: svgPath = (() => {
    if (customPoints.length < 2) return '';
    let d = '';
    const first = vertexPixels[0];
    d += `M ${first.x},${first.y}`;
    const count = isClosed ? customPoints.length : customPoints.length - 1;
    for (let i = 0; i < count; i++) {
      const nextI = (i + 1) % customPoints.length;
      const a = customPoints[i];
      const b = customPoints[nextI];
      const bPx = vertexPixels[nextI];
      const hasCurve = a.cpOut || b.cpIn;
      if (renderMesh) {
        // The mesh bends every edge, straight ones too: trace it in layer
        // UV and map each step, as the outline the output draws.
        const c1 = a.cpOut ?? a;
        const c2 = b.cpIn ?? b;
        const steps = hasCurve ? 24 : 12;
        for (let s = 1; s <= steps; s++) {
          const p = s === steps ? bPx : toPixel(cubicBezier(a, c1, c2, b, s / steps));
          d += ` L ${p.x},${p.y}`;
        }
      } else if (hasCurve) {
        const cp1 = a.cpOut ? toPixel(a.cpOut) : vertexPixels[i];
        const cp2 = b.cpIn ? toPixel(b.cpIn) : bPx;
        d += ` C ${cp1.x},${cp1.y} ${cp2.x},${cp2.y} ${bPx.x},${bPx.y}`;
      } else {
        d += ` L ${bPx.x},${bPx.y}`;
      }
    }
    if (isClosed) d += ' Z';
    return d;
  })();

  // Pen-tool mousedown on the canvas.
  //
  // Illustrator-style behavior — defer point creation until mouseup so we can
  // tell a click (sharp corner) from a click-drag (smooth point with handles
  // in the drag direction). Anchor is fixed at mousedown; cpOut tracks the
  // mouse during drag, cpIn is mirrored.
  function handleCanvasMouseDown(e: MouseEvent) {
    if (!$selectedLayer || $selectedLayer.locked || !isCustom) return;
    if (e.button !== 0) return;
    // Don't intercept clicks that originate on a vertex / control-handle.
    const target = e.target as Element;
    if (target.closest('.vertex-handle, .cp-handle')) return;

    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const px = (e.clientX - rect.left) / zoom;
    const py = (e.clientY - rect.top) / zoom;
    const norm = toNormalized(px, py);

    if (!isClosed) {
      // Drawing: anchor the future point at the mousedown location.
      penDraft = {
        anchor: norm,
        dragPx: { x: px, y: py },
        isCurve: false,
        insertOnEdge: false,
        edgeIndex: -1,
      };
      window.addEventListener('mousemove', handlePenDraftMove);
      window.addEventListener('mouseup', handlePenDraftUp);
    } else if (penMode === 'add' && hoverEdgeIndex >= 0 && customPoints.length >= 3) {
      // Add mode: same gesture, but the anchor is computed from the hovered edge.
      const nextIdx = (hoverEdgeIndex + 1) % customPoints.length;
      const a = customPoints[hoverEdgeIndex];
      const b = customPoints[nextIdx];
      const hasCurve = a.cpOut || b.cpIn;
      let anchor: Point2D;
      if (hasCurve) {
        const { t } = distToBezierSegment({ x: px, y: py }, hoverEdgeIndex);
        const aPx = vertexPixels[hoverEdgeIndex];
        const bPx = vertexPixels[nextIdx];
        const cp1 = a.cpOut ? toPixel(a.cpOut) : aPx;
        const cp2 = b.cpIn ? toPixel(b.cpIn) : bPx;
        const ptPx = cubicBezier(aPx, cp1, cp2, bPx, t);
        anchor = toNormalized(ptPx.x, ptPx.y);
      } else {
        const { t } = distToSegment({ x: px, y: py }, vertexPixels[hoverEdgeIndex], vertexPixels[nextIdx]);
        anchor = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      }
      penDraft = {
        anchor,
        dragPx: { x: px, y: py },
        isCurve: false,
        insertOnEdge: true,
        edgeIndex: hoverEdgeIndex,
      };
      window.addEventListener('mousemove', handlePenDraftMove);
      window.addEventListener('mouseup', handlePenDraftUp);
    } else if (penMode === 'edit') {
      // Edit mode click on empty canvas: deselect
      clearMappingPointSelection();
    }
  }

  function handlePenDraftMove(e: MouseEvent) {
    if (!penDraft || !containerEl) return;
    const rect = containerEl.getBoundingClientRect();
    const px = (e.clientX - rect.left) / zoom;
    const py = (e.clientY - rect.top) / zoom;
    penDraft.dragPx = { x: px, y: py };
    const anchorPx = toPixel(penDraft.anchor);
    const distPx = Math.hypot(px - anchorPx.x, py - anchorPx.y);
    penDraft.isCurve = distPx > DRAG_BEND_THRESHOLD;
    penDraft = penDraft; // trigger reactivity for the preview overlay
  }

  function handlePenDraftUp(e: MouseEvent) {
    window.removeEventListener('mousemove', handlePenDraftMove);
    window.removeEventListener('mouseup', handlePenDraftUp);
    if (!penDraft || !$selectedLayer) {
      penDraft = null;
      return;
    }

    const draft = penDraft;
    penDraft = null;

    const layerId = $selectedLayer.id;

    // One placed or inserted point is one undo step, its curve handles
    // included (they used to land as a second step).
    runAsOneStep(() => {
      if (draft.insertOnEdge) {
        // The selected vertex keeps its selection past the new one.
        if (selectedVertexIndex > draft.edgeIndex) selectVertex(selectedVertexIndex + 1, selectedHandle ?? undefined);
        project.insertCustomShapePoint(layerId, draft.edgeIndex, draft.anchor);
        if (draft.isCurve) setDraftHandles(layerId, draft.edgeIndex + 1, draft);
      } else {
        project.addCustomShapePoint(layerId, draft.anchor);
        // The new point is the last one in the store now.
        if (draft.isCurve) setDraftHandles(layerId, layerPointCount(layerId) - 1, draft);
      }
    });
  }

  function layerPointCount(layerId: string): number {
    const layer = get(project).layers.find(l => l.id === layerId);
    return layer?.layerShape?.params.customPoints?.length ?? 0;
  }

  /** Smooth point: cpOut where the drag ended, cpIn mirrored. */
  function setDraftHandles(layerId: string, index: number, draft: NonNullable<PenDraft>) {
    if (index < 0) return;
    const cpOutNorm = toNormalized(draft.dragPx.x, draft.dragPx.y);
    const cpInNorm: Point2D = {
      x: 2 * draft.anchor.x - cpOutNorm.x,
      y: 2 * draft.anchor.y - cpOutNorm.y,
    };
    project.updateCustomShapeHandle(layerId, index, 'cpOut', cpOutNorm);
    project.updateCustomShapeHandle(layerId, index, 'cpIn', cpInNorm);
  }

  // Handle right-click: close shape in draw mode
  function handleContextMenu(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!$selectedLayer || $selectedLayer.locked || !isCustom) return;

    if (!isClosed) {
      if (customPoints.length >= 3) {
        project.closeCustomShape($selectedLayer.id);
      }
    }
  }

  // Vertex mousedown: select + drag, or remove in pen mode.
  //
  // Special case for draw mode: clicking the FIRST vertex when at least 3
  // points exist closes the shape — matching the mask UX. Without this
  // path users have to right-click to close, which is non-obvious when
  // the green first-vertex marker visibly highlights the close target.
  function handleVertexMouseDown(index: number, e: MouseEvent) {
    if (!$selectedLayer || $selectedLayer.locked || !isCustom) return;

    if (!isClosed) {
      if (index === 0 && customPoints.length >= 3) {
        e.preventDefault();
        e.stopPropagation();
        project.closeCustomShape($selectedLayer.id);
      }
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    if (penMode === 'remove') {
      // Remove mode: click to delete point
      if (customPoints.length > 3) {
        if (selectedVertexIndex === index) {
          selectVertex(index > 0 ? index - 1 : customPoints.length - 2);
        } else if (selectedVertexIndex > index) {
          selectVertex(selectedVertexIndex - 1);
        }
        project.removeCustomShapePoint($selectedLayer.id, index);
      }
      return;
    }

    selectVertex(index);
    dragging = 'vertex';
    dragVertexIndex = index;
    beginPointDrag(index, 'vertex', e.clientX, e.clientY);
    listenPointDrag();
  }

  /** A vertex or curve-handle drag is one undo step from press to release. */
  function listenPointDrag() {
    beginGesture();
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp);
  }

  function beginPointDrag(index: number, target: Exclude<DragTarget, null>, clientX: number, clientY: number) {
    const pt = customPoints[index];
    const at = !pt ? null : target === 'vertex' ? pt : pt[target];
    if (!pt || !at) return;
    dragStartPoint = {
      x: pt.x, y: pt.y,
      cpIn: pt.cpIn ? { ...pt.cpIn } : undefined,
      cpOut: pt.cpOut ? { ...pt.cpOut } : undefined,
    };
    dragStartCanvas = layerUvToCanvas(corners, renderMesh, at, perspective);
    dragTravel = beginDragTravel(clientX, clientY);
  }

  // Control handle mousedown
  function handleCPMouseDown(index: number, handleType: 'cpIn' | 'cpOut', e: MouseEvent) {
    if (!$selectedLayer || $selectedLayer.locked || !isCustom || !isClosed) return;
    e.preventDefault();
    e.stopPropagation();
    selectVertex(index, handleType);
    dragging = handleType;
    dragVertexIndex = index;
    beginPointDrag(index, handleType, e.clientX, e.clientY);
    listenPointDrag();
  }

  function handleMouseMove(e: MouseEvent) {
    if (!dragging || !$selectedLayer || dragVertexIndex < 0 || !dragStartPoint || !dragStartCanvas || !dragTravel) return;

    dragTravel = advanceDragTravel(dragTravel, e.clientX, e.clientY, e.shiftKey);
    const travel = dragTravelNormalized(dragTravel, { width: containerWidth, height: containerHeight, zoom }, true);
    const norm = canvasToLayerUv(corners, renderMesh, {
      x: dragStartCanvas.x + travel.x,
      y: dragStartCanvas.y + travel.y,
    }, perspective);
    if (!norm) return;
    const start = dragStartPoint;

    if (dragging === 'vertex') {
      // Move vertex + its handles together
      const dx = norm.x - start.x;
      const dy = norm.y - start.y;
      const updated: BezierPoint = { ...customPoints[dragVertexIndex], x: norm.x, y: norm.y };
      if (start.cpIn) updated.cpIn = { x: start.cpIn.x + dx, y: start.cpIn.y + dy };
      if (start.cpOut) updated.cpOut = { x: start.cpOut.x + dx, y: start.cpOut.y + dy };
      project.updateCustomShapePoint($selectedLayer.id, dragVertexIndex, updated);
    } else if (dragging === 'cpIn' || dragging === 'cpOut') {
      project.updateCustomShapeHandle($selectedLayer.id, dragVertexIndex, dragging, norm);
      // Mirror the other handle (symmetric) unless Alt is held
      if (!e.altKey) {
        const mirrorType = dragging === 'cpIn' ? 'cpOut' : 'cpIn';
        const mirror: Point2D = {
          x: 2 * start.x - norm.x,
          y: 2 * start.y - norm.y,
        };
        project.updateCustomShapeHandle($selectedLayer.id, dragVertexIndex, mirrorType, mirror);
      }
    }
  }

  function handleMouseUp() {
    const wasListening = dragging !== null || dragStartPoint !== null;
    dragging = null;
    dragVertexIndex = -1;
    dragStartPoint = null;
    dragStartCanvas = null;
    dragTravel = null;
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
    window.removeEventListener('blur', handleMouseUp);
    if (wasListening) endGesture(true);
  }

  // Track mouse for preview line + edge hover
  function handleOverlayMouseMove(e: MouseEvent) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const px = (e.clientX - rect.left) / zoom;
    const py = (e.clientY - rect.top) / zoom;
    mousePos = { x: px, y: py };

    // Detect edge hover for add mode
    if (isClosed && customPoints.length >= 3 && penMode === 'add') {
      let closestEdge = -1;
      let closestDist = Infinity;
      for (let i = 0; i < customPoints.length; i++) {
        const { dist } = distToBezierSegment({ x: px, y: py }, i);
        if (dist < closestDist) {
          closestDist = dist;
          closestEdge = i;
        }
      }
      hoverEdgeIndex = closestDist < EDGE_HIT_THRESHOLD ? closestEdge : -1;
    } else {
      hoverEdgeIndex = -1;
    }
  }

  // Double-click on vertex: toggle corner/curve
  function handleVertexDblClick(index: number, e: MouseEvent) {
    if (!$selectedLayer || $selectedLayer.locked || !isCustom || !isClosed) return;
    e.preventDefault();
    e.stopPropagation();
    project.toggleCustomShapePointCurve($selectedLayer.id, index);
  }

  // Back to the Select tool when another layer is selected, and only then:
  // $selectedLayer changes on every project edit, and keying on it alone
  // reset the tool and the selected vertex after each one.
  let penModeLayerId: string | null = null;
  $: if (($selectedLayer?.id ?? null) !== penModeLayerId) {
    penModeLayerId = $selectedLayer?.id ?? null;
    penMode = 'edit';
  }

  // Pen tool shortcuts, as the toolbar tooltips say: V select & move,
  // + add point, - remove point. Only while a closed shape's toolbar shows.
  function handleKeyDown(e: KeyboardEvent) {
    if (!isClosed || !$selectedLayer || $selectedLayer.locked) return;
    if (e.defaultPrevented || isTypingTarget(e.target)) return;
    const next = penModeForKey(e);
    if (!next) return;
    penMode = next;
    e.preventDefault();
  }

  // Cleanup on destroy: end a drag or a pen draft still in progress.
  onDestroy(() => {
    handleMouseUp();
    window.removeEventListener('mousemove', handlePenDraftMove);
    window.removeEventListener('mouseup', handlePenDraftUp);
  });

  // Hover insert point for add mode
  $: hoverInsertPoint = (() => {
    if (hoverEdgeIndex < 0 || !isClosed || customPoints.length < 3 || penMode !== 'add') return null;
    const i = hoverEdgeIndex;
    const nextI = (i + 1) % customPoints.length;
    const a = customPoints[i];
    const b = customPoints[nextI];
    const hasCurve = a.cpOut || b.cpIn;
    if (hasCurve) {
      const { t } = distToBezierSegment(mousePos, i);
      const aPx = vertexPixels[i];
      const bPx = vertexPixels[nextI];
      const cp1 = a.cpOut ? toPixel(a.cpOut) : aPx;
      const cp2 = b.cpIn ? toPixel(b.cpIn) : bPx;
      return cubicBezier(aPx, cp1, cp2, bPx, t);
    } else {
      const { t } = distToSegment(mousePos, vertexPixels[i], vertexPixels[nextI]);
      const aPx = vertexPixels[i];
      const bPx = vertexPixels[nextI];
      return { x: aPx.x + t * (bPx.x - aPx.x), y: aPx.y + t * (bPx.y - aPx.y) };
    }
  })();
</script>

<svelte:window on:keydown={handleKeyDown} />

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div data-help-page="projection-mapping"
  bind:this={containerEl}
  class="custom-shape-handles"
  class:draw-mode={isCustom && !isClosed}
  class:remove-mode={isClosed && penMode === 'remove'}
  class:add-mode={isClosed && penMode === 'add'}
  style="width: {containerWidth}px; height: {containerHeight}px;"
  on:mousemove={handleOverlayMouseMove}
  on:mousedown={handleCanvasMouseDown}
  on:contextmenu={handleContextMenu}
>
  {#if $selectedLayer && isCustom}
    <svg class="shape-overlay" width={containerWidth} height={containerHeight}>
      {#if customPoints.length >= 2}
        <path
          d={svgPath}
          fill="none"
          stroke={isClosed ? '#ff9800' : '#ffffff'}
          stroke-width="2"
        />
      {/if}

      <!-- Pen-tool drag preview: while dragging from a fresh anchor, show
           where the new point + handles will land AND draw the bezier curve
           segment from the previous vertex through the in-progress handles. -->
      {#if penDraft}
        {@const anchorPx = toPixel(penDraft.anchor)}
        {@const cpOutPx = penDraft.dragPx}
        {@const cpInPx = { x: 2 * anchorPx.x - cpOutPx.x, y: 2 * anchorPx.y - cpOutPx.y }}
        {@const prevPx = penDraft.insertOnEdge
          ? vertexPixels[penDraft.edgeIndex]
          : (customPoints.length > 0 ? vertexPixels[customPoints.length - 1] : null)}
        {@const prevPt = penDraft.insertOnEdge
          ? customPoints[penDraft.edgeIndex]
          : (customPoints.length > 0 ? customPoints[customPoints.length - 1] : null)}
        {@const prevCpOutPx = prevPt && prevPt.cpOut ? toPixel(prevPt.cpOut) : prevPx}

        <!-- Live bezier curve from the previous vertex to the in-progress anchor -->
        {#if prevPx && prevCpOutPx}
          <path
            d={`M ${prevPx.x},${prevPx.y} C ${prevCpOutPx.x},${prevCpOutPx.y} ${cpInPx.x},${cpInPx.y} ${anchorPx.x},${anchorPx.y}`}
            fill="none"
            stroke="#ff9800"
            stroke-width="2"
            stroke-dasharray={penDraft.isCurve ? 'none' : '4,4'}
            opacity="0.95"
          />
        {/if}

        {#if penDraft.isCurve}
          <!-- Handle bar: cpIn — anchor — cpOut -->
          <line
            x1={cpInPx.x} y1={cpInPx.y}
            x2={cpOutPx.x} y2={cpOutPx.y}
            stroke="var(--ga-blue-200)" stroke-width="1" opacity="0.85"
          />
          <circle cx={cpInPx.x} cy={cpInPx.y} r="4" fill="var(--ga-blue-200)" opacity="0.9" />
          <circle cx={cpOutPx.x} cy={cpOutPx.y} r="4" fill="var(--ga-blue-200)" opacity="0.9" />
        {/if}

        <!-- Anchor dot, on top of everything else -->
        <circle
          cx={anchorPx.x} cy={anchorPx.y} r="6"
          fill="#ff9800" stroke="#ffffff" stroke-width="2"
        />
      {/if}

      <!-- Preview line from last vertex to mouse (draw mode only) -->
      {#if !isClosed && customPoints.length > 0 && !penDraft}
        {@const lastPx = vertexPixels[customPoints.length - 1]}
        <line
          x1={lastPx.x} y1={lastPx.y}
          x2={mousePos.x} y2={mousePos.y}
          stroke="#ffffff" stroke-width="1" stroke-dasharray="5,5" opacity="0.6"
        />
        {#if customPoints.length >= 3}
          {@const firstPx = vertexPixels[0]}
          <line
            x1={firstPx.x} y1={firstPx.y}
            x2={mousePos.x} y2={mousePos.y}
            stroke="#ff9800" stroke-width="1" stroke-dasharray="3,3" opacity="0.4"
          />
        {/if}
      {/if}

      <!-- Bezier control handle lines and dots (only in edit mode when closed) -->
      {#if isClosed && penMode === 'edit'}
        {#each customPoints as pt, i}
          {#if pt.cpOut}
            {@const anchorPx = vertexPixels[i]}
            {@const cpOutPx = toPixel(pt.cpOut)}
            <line
              x1={anchorPx.x} y1={anchorPx.y}
              x2={cpOutPx.x} y2={cpOutPx.y}
              stroke="var(--ga-blue-300)" stroke-width="1" opacity="0.7"
            />
          {/if}
          {#if pt.cpIn}
            {@const anchorPx = vertexPixels[i]}
            {@const cpInPx = toPixel(pt.cpIn)}
            <line
              x1={anchorPx.x} y1={anchorPx.y}
              x2={cpInPx.x} y2={cpInPx.y}
              stroke="var(--ga-blue-300)" stroke-width="1" opacity="0.7"
            />
          {/if}
        {/each}
      {/if}

      <!-- Hover edge insert indicator (add mode) -->
      {#if hoverInsertPoint && isClosed && penMode === 'add'}
        <circle
          cx={hoverInsertPoint.x} cy={hoverInsertPoint.y} r="5"
          fill="none" stroke="#00ff88" stroke-width="2"
        />
        <line x1={hoverInsertPoint.x - 4} y1={hoverInsertPoint.y} x2={hoverInsertPoint.x + 4} y2={hoverInsertPoint.y} stroke="#00ff88" stroke-width="2" />
        <line x1={hoverInsertPoint.x} y1={hoverInsertPoint.y - 4} x2={hoverInsertPoint.x} y2={hoverInsertPoint.y + 4} stroke="#00ff88" stroke-width="2" />
      {/if}

      <!-- Centroid crosshair -->
      {#if isClosed && customPoints.length >= 3}
        {@const center = toPixel(getCentroid(customPoints))}
        <line x1={center.x - 6} y1={center.y} x2={center.x + 6} y2={center.y} stroke="#ff9800" stroke-width="1" opacity="0.5" />
        <line x1={center.x} y1={center.y - 6} x2={center.x} y2={center.y + 6} stroke="#ff9800" stroke-width="1" opacity="0.5" />
      {/if}
    </svg>

    <!-- Bezier control point handles (edit mode) -->
    {#if isClosed && penMode === 'edit'}
      {#each customPoints as pt, i}
        {#if pt.cpOut}
          {@const cpOutPx = toPixel(pt.cpOut)}
          <!-- svelte-ignore a11y-no-static-element-interactions -->
          <div
            class="cp-handle"
            class:selected={selectedVertexIndex === i && selectedHandle === 'cpOut'}
            style="left: {cpOutPx.x}px; top: {cpOutPx.y}px;"
            on:mousedown={(e) => handleCPMouseDown(i, 'cpOut', e)}
            role="button" tabindex="-1"
            aria-label="Control handle out {i}"
          />
        {/if}
        {#if pt.cpIn}
          {@const cpInPx = toPixel(pt.cpIn)}
          <!-- svelte-ignore a11y-no-static-element-interactions -->
          <div
            class="cp-handle"
            class:selected={selectedVertexIndex === i && selectedHandle === 'cpIn'}
            style="left: {cpInPx.x}px; top: {cpInPx.y}px;"
            on:mousedown={(e) => handleCPMouseDown(i, 'cpIn', e)}
            role="button" tabindex="-1"
            aria-label="Control handle in {i}"
          />
        {/if}
      {/each}
    {/if}

    <!-- Vertex handles -->
    {#each vertexPixels as pos, i}
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div
        class="vertex-handle"
        class:dragging={dragging === 'vertex' && dragVertexIndex === i}
        class:selected={selectedVertexIndex === i && isClosed}
        class:first-vertex={i === 0 && !isClosed}
        class:has-curve={(customPoints[i]?.cpIn || customPoints[i]?.cpOut) && isClosed}
        style="left: {pos.x}px; top: {pos.y}px;"
        on:mousedown={(e) => handleVertexMouseDown(i, e)}
        on:dblclick={(e) => handleVertexDblClick(i, e)}
        role="button"
        tabindex="-1"
        aria-label="Shape vertex {i}{selectedVertexIndex === i ? ' (selected)' : ''}"
      />
    {/each}

    <!-- Pen tool toolbar (shown when shape is closed) -->
    {#if isClosed}
      <div class="pen-toolbar">
        <button
          class="pen-btn" class:active={penMode === 'edit'}
          on:click|stopPropagation={() => penMode = 'edit'}
          title="Select & Move (V)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/>
          </svg>
        </button>
        <button
          class="pen-btn" class:active={penMode === 'add'}
          on:click|stopPropagation={() => penMode = 'add'}
          title="Add Point (+)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M4 20L8 4l4 10 6-2"/>
            <line x1="16" y1="6" x2="16" y2="14"/>
            <line x1="12" y1="10" x2="20" y2="10"/>
          </svg>
        </button>
        <button
          class="pen-btn" class:active={penMode === 'remove'}
          on:click|stopPropagation={() => penMode = 'remove'}
          title="Remove Point (-)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M4 20L8 4l4 10 6-2"/>
            <line x1="12" y1="10" x2="20" y2="10"/>
          </svg>
        </button>
        <div class="pen-divider"></div>
        <span class="pen-hint">
          {#if penMode === 'edit'}
            Drag to move. Dbl-click for curves.
          {:else if penMode === 'add'}
            Click edge to add point.
          {:else}
            Click point to remove.
          {/if}
        </span>
      </div>
    {/if}

    <!-- Draw mode instructions -->
    {#if !isClosed}
      <div class="draw-instructions">
        {#if customPoints.length === 0}
          Click to place vertices
        {:else if customPoints.length < 3}
          Click to add points ({3 - customPoints.length} more to close)
        {:else}
          Click first point or right-click to close
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .custom-shape-handles {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    /* Above the layer's warp grips (50) and mesh handles (51-52): a shape
       vertex next to the move / rotate / scale grip or a mesh point is
       still the vertex, and while placing, adding or removing points the
       pen owns the canvas. */
    z-index: 55;
  }

  .custom-shape-handles.draw-mode {
    pointer-events: auto;
    cursor: crosshair;
  }

  .custom-shape-handles.add-mode {
    pointer-events: auto;
    cursor: crosshair;
  }

  .custom-shape-handles.remove-mode {
    pointer-events: auto;
    cursor: not-allowed;
  }

  .shape-overlay {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    overflow: visible;
  }

  .vertex-handle {
    position: absolute;
    width: 12px;
    height: 12px;
    margin-left: -6px;
    margin-top: -6px;
    border-radius: 50%;
    background: #ff9800;
    border: 2px solid #fff;
    cursor: grab;
    pointer-events: auto;
    z-index: 20;
    transition: transform 0.1s, box-shadow 0.1s;
  }

  .vertex-handle:hover {
    transform: scale(1.3);
    box-shadow: 0 0 8px rgba(255, 152, 0, 0.8);
  }

  .vertex-handle.selected {
    background: var(--ga-blue-300);
    border-color: #fff;
    box-shadow: 0 0 10px color-mix(in srgb, var(--ga-blue-300) 90%, transparent);
    transform: scale(1.3);
  }

  .vertex-handle.has-curve {
    border-radius: 2px;
  }

  .vertex-handle.dragging {
    cursor: grabbing;
    transform: scale(1.4);
    box-shadow: 0 0 12px rgba(255, 152, 0, 1);
  }

  .vertex-handle.first-vertex {
    background: #00ff88;
    border-color: #fff;
    box-shadow: 0 0 6px rgba(0, 255, 136, 0.6);
  }

  .cp-handle {
    position: absolute;
    width: 8px;
    height: 8px;
    margin-left: -4px;
    margin-top: -4px;
    border-radius: 50%;
    background: var(--ga-blue-300);
    border: 1.5px solid #fff;
    cursor: grab;
    pointer-events: auto;
    z-index: 21;
  }

  .cp-handle.selected {
    background: #00ff88;
    transform: scale(1.4);
    box-shadow: 0 0 8px rgba(0, 255, 136, 0.8);
  }

  .cp-handle:hover {
    transform: scale(1.4);
    box-shadow: 0 0 6px color-mix(in srgb, var(--ga-blue-300) 80%, transparent);
  }

  /* Pen toolbar */
  .pen-toolbar {
    position: absolute;
    top: 8px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 2px;
    background: rgba(0, 0, 0, 0.85);
    border: 1px solid rgba(255, 255, 255, 0.15);
    border-radius: 6px;
    padding: 3px 8px;
    pointer-events: auto;
    z-index: 25;
  }

  .pen-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary, #aaa);
    cursor: pointer;
    padding: 0;
  }

  .pen-btn:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }

  .pen-btn.active {
    background: rgba(255, 152, 0, 0.25);
    border-color: #ff9800;
    color: #ff9800;
  }

  .pen-divider {
    width: 1px;
    height: 18px;
    background: rgba(255, 255, 255, 0.15);
    margin: 0 4px;
  }

  .pen-hint {
    font-size: 11px;
    color: var(--text-muted, #888);
    white-space: nowrap;
    user-select: none;
  }

  .draw-instructions {
    position: absolute;
    bottom: 12px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(0, 0, 0, 0.7);
    color: #fff;
    padding: 6px 14px;
    border-radius: 6px;
    font-size: 13px;
    pointer-events: none;
    white-space: nowrap;
  }
</style>
