<script lang="ts">
  import { selectedLayer, selectedLayerIds, project, layers, recordDiscreteAction } from '../stores/layers';
  import { settings } from '../stores/settings';
  import { get } from 'svelte/store';
  import type { Point2D, MeshWarpGrid, WarpCorners } from '../types';
  import { onMount, onDestroy } from 'svelte';
  import {
    advanceDragTravel,
    beginDragTravel,
    beginSnapSession,
    collectSnapOutlines,
    dragTravelNormalized,
    dragTravelPx,
    snapExcludedLayerIds,
    snapPoint,
    type DragTravel,
    type SnapHit,
    type SnapOutline,
    type SnapSession,
    type SnapView,
    screenSnapRects,
  } from '../utils/mappingSnap';
  import { quadInverse, quadPoint } from '../utils/layerQuad';
  import { mappingMeshGroup, mappingPointSelection, meshGroupHas, selectMappingPoint, toggleMeshPointInGroup } from '../stores/mappingPointSelection';
  import { meshPointsMovedBy } from '../utils/mappingNudge';
  import { insertMeshPointAt, meshGridPosition, slideMeshColumn, slideMeshRow } from '../utils/meshEdit';
  import { cloneMeshGrid } from '../utils/meshWarp';
  import { releaseFormControlFocus } from '../utils/formFocus';
  import { insetEdgeHandle } from '../utils/warpHandleLayout';
  import {
    MESH_CURVE_SEGMENTS,
    meshEdgePoint,
    meshTangentLinked,
    meshTangentSides as tangentSides,
    meshTangentsAfterDrag,
    meshTangentsAfterStraighten,
    resolveMeshTangents,
    type MeshTangentSide,
  } from '../utils/meshWarp';

  export let containerWidth: number = 800;
  export let containerHeight: number = 600;

  // Zoom level for correct coordinate transformation
  export let zoom: number = 1;

  // The native presenter owns visuals in native-primary mode. DOM handles
  // remain mounted and interactive as transparent hit targets.
  export let interactionOnly: boolean = false;

  let dragging: { row: number; col: number } | null = null;
  let containerEl: HTMLDivElement;

  // The point (and on a Bezier mesh, the tangent handle) the arrow keys
  // move: the one pressed last. App.svelte's arrow-key handler moves it;
  // see utils/mappingNudge.ts. Only a point that exists on this layer's
  // grid counts.
  $: meshRef = $mappingPointSelection?.kind === 'mesh' && $mappingPointSelection.layerId === $selectedLayer?.id
    && meshGrid?.points[$mappingPointSelection.row]?.[$mappingPointSelection.col]
    ? $mappingPointSelection
    : null;
  $: selectedPoint = meshRef ? { row: meshRef.row, col: meshRef.col } : null;
  $: selectedTangent = meshRef?.tangent && meshGrid?.bezier ? meshRef.tangent : null;
  // Shift-clicked points that move with the pressed one (see mappingMeshGroup).
  $: meshGroup = meshRef ? $mappingMeshGroup : [];

  /** Select a point; pressing the selected point again keeps its handle. */
  function selectPoint(row: number, col: number, tangent: MeshTangentSide | null = null) {
    const layerId = $selectedLayer?.id;
    if (!layerId) return;
    const same = selectedPoint?.row === row && selectedPoint?.col === col;
    const side = tangent ?? (same ? selectedTangent : null);
    selectMappingPoint(side ? { kind: 'mesh', layerId, row, col, tangent: side } : { kind: 'mesh', layerId, row, col });
  }

  // A drag moves the point from where it was at the press by the pointer's
  // travel (Shift: a tenth as far), so grabbing a point never moves it.
  // Boundary points snap to the other layers' outlines and the canvas edges.
  let dragStart: Point2D | null = null;
  let dragTravel: DragTravel | null = null;
  let snapSession: SnapSession | null = null;
  let snapOutlines: SnapOutline[] = [];
  let activeSnapHit: SnapHit | null = null;
  // A group drag: every grouped point moves by the pressed point's travel,
  // from where the points were at the press.
  let groupDrag: { points: Point2D[][]; cells: { row: number; col: number }[] } | null = null;

  // Bezier mesh: the tangent handle being dragged.
  let tangentDrag: { row: number; col: number; side: MeshTangentSide } | null = null;

  /** Store a new tangent for one handle (linked by default, Alt unlinks;
   *  see meshTangentsAfterDrag). */
  function writeTangent(row: number, col: number, side: MeshTangentSide, tangent: Point2D, unlink: boolean) {
    const layer = $selectedLayer;
    const grid = layer?.meshGrid;
    if (!layer || !grid) return;
    project.setMeshPointTangents(layer.id, row, col, meshTangentsAfterDrag(grid, row, col, side, tangent, unlink));
  }

  /** Double-click: put one handle back on the straight edge. */
  function resetTangent(row: number, col: number, side: MeshTangentSide) {
    const layer = $selectedLayer;
    const grid = layer?.meshGrid;
    if (!layer || !grid || layer.locked) return;
    project.setMeshPointTangents(layer.id, row, col, meshTangentsAfterStraighten(grid, row, col, side));
    recordDiscreteAction();
  }

  function handleTangentMouseDown(row: number, col: number, side: MeshTangentSide, e: MouseEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    e.stopPropagation();
    releaseFormControlFocus();
    cancelDrag(false);
    tangentDrag = { row, col, side };
    selectPoint(row, col, side);
    beginTangentDrag(row, col, side, e.clientX, e.clientY);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }

  function handleTangentTouchStart(row: number, col: number, side: MeshTangentSide, e: TouchEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    cancelDrag(false);
    tangentDrag = { row, col, side };
    selectPoint(row, col, side);
    const touch = e.touches[0];
    if (touch) beginTangentDrag(row, col, side, touch.clientX, touch.clientY);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd);
  }

  /** A tangent drag starts at the handle's end, wherever it is drawn. */
  function beginTangentDrag(row: number, col: number, side: MeshTangentSide, clientX: number, clientY: number) {
    const layer = $selectedLayer;
    const grid = layer?.meshGrid;
    const point = grid?.points[row]?.[col];
    if (!layer || !grid || !point) return;
    const t = resolveMeshTangents(grid, row, col)[side];
    dragStart = quadPoint(layer.corners, point.x + t.x, point.y + t.y);
    dragTravel = beginDragTravel(clientX, clientY);
  }

  function dragTangentTo(clientX: number, clientY: number, fine: boolean, unlink: boolean) {
    if (!tangentDrag || !$selectedLayer?.meshGrid || !dragStart) return;
    const { row, col, side } = tangentDrag;
    const point = $selectedLayer.meshGrid.points[row]?.[col];
    if (!point) return;
    const end = add(dragStart, travelTo(clientX, clientY, fine).offset);
    const local = quadInverse($selectedLayer.corners, end);
    if (!local) return;
    writeTangent(row, col, side, { x: local.x - point.x, y: local.y - point.y }, unlink);
  }

  const add = (p: Point2D, d: Point2D): Point2D => ({ x: p.x + d.x, y: p.y + d.y });

  function snapView(): SnapView {
    return { width: containerWidth, height: containerHeight, zoom };
  }

  /** Pointer travel since the press, as a canvas offset (y up). */
  function travelTo(clientX: number, clientY: number, fine: boolean): { offset: Point2D; px: number } {
    dragTravel = advanceDragTravel(dragTravel ?? beginDragTravel(clientX, clientY), clientX, clientY, fine);
    return { offset: dragTravelNormalized(dragTravel, snapView(), true), px: dragTravelPx(dragTravel) };
  }

  /** Start dragging a mesh point: from where it is, snapping it to other
   *  layers and the canvas edges when it is on the mesh's outline. */
  function beginPointDrag(row: number, col: number, clientX: number, clientY: number) {
    const layer = $selectedLayer;
    const point = layer?.meshGrid?.points[row]?.[col];
    if (!layer || !point) return;
    dragStart = quadPoint(layer.corners, point.x, point.y);
    dragTravel = beginDragTravel(clientX, clientY);
    activeSnapHit = null;
    const group = get(mappingMeshGroup);
    groupDrag = group.length > 1 && meshGroupHas(group, { row, col }) && layer.meshGrid
      ? { points: layer.meshGrid.points.map((r) => r.slice()), cells: group.slice() }
      : null;
    if (!isBoundaryPoint(row, col)) {
      snapOutlines = [];
      snapSession = null;
      return;
    }
    const grid = get(settings).ui.gridSettings;
    const magnet = grid?.snapToLayers !== false;
    const all = get(layers);
    snapOutlines = collectSnapOutlines(all, snapExcludedLayerIds(all, layer.id, get(selectedLayerIds)));
    snapSession = beginSnapSession([dragStart], snapOutlines, {
      layers: magnet,
      canvasEdges: magnet,
      screens: magnet ? screenSnapRects(get(settings).output?.slices) : [],
      grid: grid?.enabled && grid.snapToGrid ? { columns: grid.columns, rows: grid.rows } : null,
    }, snapView());
  }

  // Option-drag on a point slides its row (drag up or down) or its column
  // (drag across) along the surface: the line moves, the picture does not.
  let slide: { row: number; col: number; grid: MeshWarpGrid; axis: 'row' | 'col' | null } | null = null;

  function slideTo(target: Point2D, travelPx: number) {
    if (!slide || !$selectedLayer) return;
    const local = quadInverse($selectedLayer.corners, target);
    const at = local ? meshGridPosition(slide.grid, local) : null;
    if (!at) return;
    if (!slide.axis) {
      if (travelPx < 4) return;
      slide.axis = Math.abs(at.gy - slide.row) >= Math.abs(at.gx - slide.col) ? 'row' : 'col';
    }
    const next = slide.axis === 'row' ? slideMeshRow(slide.grid, slide.row, at.gy) : slideMeshColumn(slide.grid, slide.col, at.gx);
    if (next) project.setMeshGrid($selectedLayer.id, next);
  }

  function dragPointTo(clientX: number, clientY: number, fine: boolean, bypass: boolean) {
    if (!dragging || !$selectedLayer || !dragStart) return;
    const travel = travelTo(clientX, clientY, fine);
    let target = add(dragStart, travel.offset);
    if (slide) { slideTo(target, travel.px); return; }
    if (snapSession) {
      const snapped = snapPoint(snapSession, target, travel.px, bypass, fine);
      target = snapped.point;
      activeSnapHit = snapped.hit;
    }
    if (groupDrag && $selectedLayer.meshGrid) {
      const offset = { x: target.x - dragStart.x, y: target.y - dragStart.y };
      const points = meshPointsMovedBy(groupDrag.points, $selectedLayer.corners, groupDrag.cells, offset);
      if (points) project.setMeshPoints($selectedLayer.id, points);
      return;
    }
    const local = quadInverse($selectedLayer.corners, target);
    if (local) project.setMeshPoint($selectedLayer.id, dragging.row, dragging.col, local);
  }

  // Check if a mesh grid point is on the boundary (edge or corner of grid)
  function isBoundaryPoint(row: number, col: number): boolean {
    if (!meshGrid) return false;
    return row === 0 || row === meshGrid.rows - 1 || col === 0 || col === meshGrid.cols - 1;
  }

  // Transform a mesh point (0-1 local coords) to screen position via corner warp
  // This maps the mesh grid onto the warped quad defined by corners
  function meshPointToPixel(meshPoint: Point2D, corners: WarpCorners): { x: number; y: number } {
    // Bilinear interpolation within the corner-warped quad
    const u = meshPoint.x;  // 0-1 horizontal position in mesh
    const v = meshPoint.y;  // 0-1 vertical position in mesh

    // Interpolate along top edge (topLeft to topRight)
    const topX = corners.topLeft.x + (corners.topRight.x - corners.topLeft.x) * u;
    const topY = corners.topLeft.y + (corners.topRight.y - corners.topLeft.y) * u;

    // Interpolate along bottom edge (bottomLeft to bottomRight)
    const bottomX = corners.bottomLeft.x + (corners.bottomRight.x - corners.bottomLeft.x) * u;
    const bottomY = corners.bottomLeft.y + (corners.bottomRight.y - corners.bottomLeft.y) * u;

    // Interpolate vertically between top and bottom
    const finalX = bottomX + (topX - bottomX) * v;
    const finalY = bottomY + (topY - bottomY) * v;

    // Convert to pixel coordinates
    return {
      x: finalX * containerWidth,
      y: (1 - finalY) * containerHeight,
    };
  }

  function handleMouseDown(row: number, col: number, e: MouseEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    e.stopPropagation();
    releaseFormControlFocus();
    cancelDrag(false);
    dragging = { row, col };
    // Shift-click adds the point to the group (or takes it out); the group
    // then drags and nudges as one.
    if (e.shiftKey && $selectedLayer) toggleMeshPointInGroup($selectedLayer.id, row, col);
    else selectPoint(row, col);
    beginPointDrag(row, col, e.clientX, e.clientY);
    if (e.altKey && $selectedLayer?.meshGrid) {
      slide = { row, col, grid: cloneMeshGrid($selectedLayer.meshGrid), axis: null };
      snapSession = null;
      groupDrag = null;
    }
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }

  // Option-click on the mesh (not on a handle) adds a row and a column
  // through that spot, so a point appears there; the picture does not move.
  function handleAddPointClick(e: MouseEvent) {
    if (!e.altKey || e.button !== 0 || interactionOnlyBlocked(e)) return;
    const layer = $selectedLayer;
    if (!layer?.meshGrid || layer.locked || !containerEl) return;
    const rect = containerEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const canvas = { x: (e.clientX - rect.left) / rect.width, y: 1 - (e.clientY - rect.top) / rect.height };
    const local = quadInverse(layer.corners, canvas);
    const next = local ? insertMeshPointAt(layer.meshGrid, local) : null;
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    project.setMeshGrid(layer.id, next);
    recordDiscreteAction();
  }
  /** A press on a handle, a panel or a menu is not a click on the mesh. */
  function interactionOnlyBlocked(e: MouseEvent): boolean {
    const target = e.target as Element | null;
    if (!target || !containerEl) return true;
    if (target.closest('.handle, .tangent-handle, button, input, select, textarea, [role=menu], [role=dialog]')) return true;
    // Only presses over the mapping canvas area count.
    const rect = containerEl.getBoundingClientRect();
    return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
  }

  onMount(() => {
    window.addEventListener('mousedown', handleAddPointClick, true);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
  });

  onDestroy(() => {
    window.removeEventListener('mousedown', handleAddPointClick, true);
    cancelDrag(false);
    window.removeEventListener('blur', handleWindowBlur);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  });

  function removeMouseDragListeners() {
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
  }

  function removeTouchDragListeners() {
    window.removeEventListener('touchmove', handleTouchMove);
    window.removeEventListener('touchend', handleTouchEnd);
  }

  // Stale-drag guard: a drag interrupted by window blur, tab hide, or
  // component teardown must release its global listeners or the next
  // session inherits phantom mousemove handlers.
  function cancelDrag(record = true) {
    if (record && (dragging || tangentDrag)) recordDiscreteAction();
    slide = null;
    dragging = null;
    tangentDrag = null;
    dragStart = null;
    dragTravel = null;
    groupDrag = null;
    snapSession = null;
    snapOutlines = [];
    activeSnapHit = null;
    removeMouseDragListeners();
    removeTouchDragListeners();
  }

  function handleVisibilityChange() {
    if (document.hidden) cancelDrag();
  }

  function handleWindowBlur() {
    cancelDrag();
  }

  function handleMouseMove(e: MouseEvent) {
    if (!$selectedLayer || !containerEl) return;
    if (tangentDrag) {
      dragTangentTo(e.clientX, e.clientY, e.shiftKey, e.altKey);
      return;
    }
    // Shift: fine drag. Cmd/Ctrl: no snapping.
    dragPointTo(e.clientX, e.clientY, e.shiftKey, e.metaKey || e.ctrlKey);
  }

  function handleMouseUp() {
    cancelDrag();
  }

  function handleTouchStart(row: number, col: number, e: TouchEvent) {
    if ($selectedLayer?.locked) return;
    e.preventDefault();
    cancelDrag(false);
    dragging = { row, col };
    selectPoint(row, col);
    const touch = e.touches[0];
    if (touch) beginPointDrag(row, col, touch.clientX, touch.clientY);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd);
  }

  function handleTouchMove(e: TouchEvent) {
    if ((!dragging && !tangentDrag) || !$selectedLayer || !containerEl) return;
    e.preventDefault();
    const touch = e.touches[0];
    if (!touch) return;
    if (tangentDrag) {
      dragTangentTo(touch.clientX, touch.clientY, false, false);
      return;
    }
    dragPointTo(touch.clientX, touch.clientY, false, false);
  }

  function handleTouchEnd() {
    cancelDrag();
  }

  // Get mesh grid and corners from selected layer
  $: meshGrid = $selectedLayer?.meshGrid;
  $: corners = $selectedLayer?.corners;

  // Generate grid lines - transform mesh points through corner warp. Each
  // cell edge is a polyline: two points when straight, and sampled along
  // its cubic in Bezier mode, the same curve the compositor renders.
  function edgePolyline(grid: MeshWarpGrid, corners: WarpCorners, r0: number, c0: number, r1: number, c1: number): string {
    const steps = grid.bezier ? MESH_CURVE_SEGMENTS : 1;
    const points: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const pixel = meshPointToPixel(meshEdgePoint(grid, r0, c0, r1, c1, i / steps), corners);
      points.push(`${pixel.x},${pixel.y}`);
    }
    return points.join(' ');
  }

  function getGridLines(grid: MeshWarpGrid, corners: WarpCorners): string[] {
    const lines: string[] = [];

    // Horizontal lines
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols - 1; c++) {
        lines.push(edgePolyline(grid, corners, r, c, r, c + 1));
      }
    }

    // Vertical lines
    for (let c = 0; c < grid.cols; c++) {
      for (let r = 0; r < grid.rows - 1; r++) {
        lines.push(edgePolyline(grid, corners, r, c, r + 1, c));
      }
    }

    return lines;
  }

  // Tangent handles of the selected point, in pixels, while in Bezier mode.
  function getTangentHandles(
    grid: MeshWarpGrid,
    corners: WarpCorners,
    point: { row: number; col: number } | null,
  ): Array<{ side: MeshTangentSide; x: number; y: number; linked: boolean }> {
    if (!grid.bezier || !point || !grid.points[point.row]?.[point.col]) return [];
    const origin = grid.points[point.row][point.col];
    const tangents = resolveMeshTangents(grid, point.row, point.col);
    return tangentSides(grid, point.row, point.col).map((side) => {
      const pixel = meshPointToPixel({ x: origin.x + tangents[side].x, y: origin.y + tangents[side].y }, corners);
      return { side, x: pixel.x, y: pixel.y, linked: meshTangentLinked(grid, point.row, point.col, side) };
    });
  }

  // containerWidth/Height are named here so Svelte tracks them: they are read
  // inside meshPointToPixel's closure, invisible to dependency tracking, so
  // the mesh stayed at stale pixel positions after any canvas resize.
  $: gridLines = meshGrid && corners && containerWidth > 0 && containerHeight > 0
    ? getGridLines(meshGrid, corners)
    : [];

  // Get screen positions for all mesh handles (transformed through corner warp)
  function getHandlePositions(grid: MeshWarpGrid, corners: WarpCorners): Array<Array<{ x: number; y: number }>> {
    return grid.points.map(row => row.map(point => meshPointToPixel(point, corners)));
  }

  $: handlePositions = meshGrid && corners && containerWidth > 0 && containerHeight > 0
    ? getHandlePositions(meshGrid, corners)
    : null;

  // Handles follow the point being dragged, or the selected one.
  $: tangentPoint = tangentDrag ?? dragging ?? selectedPoint;
  $: tangentHandles = meshGrid && corners && containerWidth > 0 && containerHeight > 0
    ? getTangentHandles(meshGrid, corners, tangentPoint)
    : [];
  $: tangentOrigin = tangentPoint && handlePositions ? handlePositions[tangentPoint.row]?.[tangentPoint.col] ?? null : null;
</script>

<div data-help-page="projection-mapping"
  class="mesh-warp-handles"
  class:interaction-only={interactionOnly}
  bind:this={containerEl}
  style="width: {containerWidth}px; height: {containerHeight}px;"
>
  {#if $selectedLayer && meshGrid && handlePositions}
    <!-- Grid lines -->
    <svg class="lines-overlay" width={containerWidth} height={containerHeight}>
      {#each gridLines as line}
        <polyline
          points={line}
          fill="none"
          stroke="#ff00aa"
          stroke-width="1"
          stroke-opacity="0.6"
        />
      {/each}

      <!-- Tangent arms of the selected point (Bezier mode) -->
      {#if tangentOrigin}
        {#each tangentHandles as handle (handle.side)}
          <line
            x1={tangentOrigin.x}
            y1={tangentOrigin.y}
            x2={handle.x}
            y2={handle.y}
            stroke="var(--ga-blue-300)"
            stroke-width="1"
            stroke-opacity="0.8"
            stroke-dasharray={handle.linked ? undefined : '3,3'}
          />
        {/each}
      {/if}

      <!-- Other layers' outlines while dragging a boundary point: what it can snap to -->
      {#if dragging}
        {#each snapOutlines as outline (outline.layerId)}
          <polygon
            points={outline.path.map((p) => `${p.x * containerWidth},${(1 - p.y) * containerHeight}`).join(' ')}
            fill="none"
            stroke="var(--ga-blue-a28)"
            stroke-width="1"
            stroke-dasharray="4,4"
          />
        {/each}
      {/if}

      <!-- Snap indicator -->
      {#if activeSnapHit}
        {@const snapPxX = activeSnapHit.point.x * containerWidth}
        {@const snapPxY = (1 - activeSnapHit.point.y) * containerHeight}
        {#if activeSnapHit.kind === 'corner'}
          <circle cx={snapPxX} cy={snapPxY} r="8" fill="none" stroke="#00ff88" stroke-width="2.5" class="snap-indicator" />
          <circle cx={snapPxX} cy={snapPxY} r="3" fill="#00ff88" />
        {:else if activeSnapHit.kind === 'edge'}
          <circle cx={snapPxX} cy={snapPxY} r="6" fill="none" stroke="#00ff88" stroke-width="2" class="snap-indicator" />
          <line x1={snapPxX - 8} y1={snapPxY} x2={snapPxX + 8} y2={snapPxY} stroke="#00ff88" stroke-width="1.5" />
          <line x1={snapPxX} y1={snapPxY - 8} x2={snapPxX} y2={snapPxY + 8} stroke="#00ff88" stroke-width="1.5" />
        {:else}
          {#if activeSnapHit.lineX !== undefined}
            <line x1={activeSnapHit.lineX * containerWidth} y1="0" x2={activeSnapHit.lineX * containerWidth} y2={containerHeight} stroke="#00ff88" stroke-width="1" stroke-dasharray="6,4" opacity="0.8" />
          {/if}
          {#if activeSnapHit.lineY !== undefined}
            <line x1="0" y1={(1 - activeSnapHit.lineY) * containerHeight} x2={containerWidth} y2={(1 - activeSnapHit.lineY) * containerHeight} stroke="#00ff88" stroke-width="1" stroke-dasharray="6,4" opacity="0.8" />
          {/if}
        {/if}
      {/if}
    </svg>

    <!-- Grid point handles - positions are transformed through corner warp.
         On the canvas edge they are drawn whole inside it (half would be
         under a side panel); the points keep their true positions. -->
    {#each handlePositions as row, rowIndex}
      {#each row as pos, colIndex}
        {@const isCorner = (rowIndex === 0 || rowIndex === meshGrid.rows - 1) && (colIndex === 0 || colIndex === meshGrid.cols - 1)}
        {@const isEdge = rowIndex === 0 || rowIndex === meshGrid.rows - 1 || colIndex === 0 || colIndex === meshGrid.cols - 1}
        <div
          class="handle"
          class:corner={isCorner}
          class:edge={isEdge && !isCorner}
          class:inner={!isEdge}
          class:dragging={dragging?.row === rowIndex && dragging?.col === colIndex}
          class:selected={((selectedPoint?.row === rowIndex && selectedPoint?.col === colIndex) || meshGroupHas(meshGroup, { row: rowIndex, col: colIndex })) && !dragging}
          class:locked={$selectedLayer.locked}
          style="left: {insetEdgeHandle(pos.x, containerWidth, isCorner ? 8 : isEdge ? 6 : 5)}px; top: {insetEdgeHandle(pos.y, containerHeight, isCorner ? 8 : isEdge ? 6 : 5)}px;"
          onmousedown={(e) => handleMouseDown(rowIndex, colIndex, e)}
          ontouchstart={(e) => handleTouchStart(rowIndex, colIndex, e)}
          role="button"
          tabindex="0"
          aria-label="Mesh point {rowIndex},{colIndex}{selectedPoint?.row === rowIndex && selectedPoint?.col === colIndex ? ' (selected)' : ''}"
        >
        </div>
      {/each}
    {/each}

    <!-- Tangent handles: drag to bend (Alt-drag unlinks the pair),
         double-click to straighten -->
    {#if tangentPoint}
      {#each tangentHandles as handle (handle.side)}
        <div
          class="tangent-handle"
          class:unlinked={!handle.linked}
          class:dragging={tangentDrag?.side === handle.side}
          class:selected={selectedTangent === handle.side && !tangentDrag}
          class:locked={$selectedLayer.locked}
          style="left: {insetEdgeHandle(handle.x, containerWidth, 5)}px; top: {insetEdgeHandle(handle.y, containerHeight, 5)}px;"
          onmousedown={(e) => handleTangentMouseDown(tangentPoint.row, tangentPoint.col, handle.side, e)}
          ontouchstart={(e) => handleTangentTouchStart(tangentPoint.row, tangentPoint.col, handle.side, e)}
          ondblclick={(e) => { e.preventDefault(); e.stopPropagation(); resetTangent(tangentPoint.row, tangentPoint.col, handle.side); }}
          role="button"
          tabindex="-1"
          title="Drag to bend. Alt-drag to move this handle on its own. Double-click to straighten."
          aria-label="Tangent {handle.side} of mesh point {tangentPoint.row},{tangentPoint.col}{handle.linked ? '' : ' (unlinked)'}"
        ></div>
      {/each}
    {/if}
  {/if}
</div>

<style>
  .mesh-warp-handles {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    z-index: 51;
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
    z-index: 51;
    cursor: grab;
  }

  .mesh-warp-handles.interaction-only .handle {
    transition: none;
  }

  /* Corner handles - largest */
  .handle.corner {
    width: 16px;
    height: 16px;
    margin-left: -8px;
    margin-top: -8px;
    background: #ff00aa;
    border: 2px solid #fff;
    border-radius: 50%;
  }

  /* Edge handles - medium */
  .handle.edge {
    width: 12px;
    height: 12px;
    margin-left: -6px;
    margin-top: -6px;
    background: #ff66cc;
    border: 2px solid #fff;
    border-radius: 50%;
  }

  /* Inner handles - smallest */
  .handle.inner {
    width: 10px;
    height: 10px;
    margin-left: -5px;
    margin-top: -5px;
    background: #ffaadd;
    border: 1px solid #fff;
    border-radius: 50%;
  }

  .handle:hover {
    transform: scale(1.3);
  }

  .handle.dragging {
    cursor: grabbing;
    transform: scale(1.5);
    background: #ffff00;
  }

  .handle.selected {
    background: #00ff88;
    transform: scale(1.4);
    box-shadow: 0 0 10px #00ff88, 0 0 20px rgba(0, 255, 136, 0.5);
  }

  .handle.locked {
    background: #666;
    cursor: not-allowed;
  }

  /* Bezier tangent handles: small diamonds, hollow once unlinked */
  .tangent-handle {
    position: absolute;
    width: 9px;
    height: 9px;
    margin-left: -5px;
    margin-top: -5px;
    background: var(--ga-blue-300);
    border: 1px solid #fff;
    transform: rotate(45deg);
    pointer-events: auto;
    cursor: grab;
    z-index: 52;
  }

  .mesh-warp-handles:not(.interaction-only) .tangent-handle {
    transition: transform 0.1s ease;
  }

  .tangent-handle.unlinked {
    background: transparent;
    border: 2px solid var(--ga-blue-300);
  }

  .tangent-handle:hover,
  .tangent-handle.dragging {
    transform: rotate(45deg) scale(1.4);
  }

  .tangent-handle.dragging {
    cursor: grabbing;
  }

  .tangent-handle.selected {
    box-shadow: 0 0 8px var(--ga-blue-300);
    transform: rotate(45deg) scale(1.3);
  }

  .tangent-handle.locked {
    background: #666;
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
</style>
