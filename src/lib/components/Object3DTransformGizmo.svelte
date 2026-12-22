<script lang="ts">
  import { hasShaderContent } from '$lib/types';
  import { onDestroy, onMount } from 'svelte';
  import { project, selectedLayer, recordDiscreteAction } from '../stores/layers';
  import { beginGesture, endGesture, hasPendingHistorySnapshot } from '../stores/historyHooks';
  import { clampSvgPan, clampSvgScale, gizmoShortcutFor, svgPanDelta } from '../svg/svgTransform';
  import { keyframeTimeline } from '../stores/keyframeTimeline';
  import { SPLAT_AUTOMATABLE_PARAM_MAP } from '../splat/splatParamSchema';
  import { MODEL3D_AUTOMATABLE_PARAM_MAP } from '../model3d/model3dParamSchema';
  import { SVG_AUTOMATABLE_PARAM_MAP } from '../svg/svgParamSchema';
  import { svgGizmoArtworkSpot, svgGizmoCornerSpot, svgGizmoPrefs } from '../svg/svgGizmoPrefs';
  import { layerUsesPerspective } from '../utils/layerQuad';
  import { STAGE_SHADER_ID, placeUpdate, stageInstances, type StageInstance, type StagePlace } from '../forge/apparitionStage';
  import {
    aimStageLightInCameraSpace,
    applyLightGizmoPatch,
    stageLightAsGizmoTransform,
    stageLightSwatch,
    stageLightingModeOf,
    stageLightsOf,
    type StageLight,
  } from '../forge/stageLighting';
  import { stageCameraBasis, stageWorldCamera } from '../apparition/stageProjection';
  import {
    DEFAULT_STAGE_CAMERA_RESET,
    clampStagePlacePatch,
    moveStageCameraInCameraSpace,
    resolveStageLightSelection,
    resolveStageSelection,
    rotateStageCamera,
    rotateStagePlaceInCameraSpace,
    selectStageCamera,
    selectStageInstance,
    selectStageLight,
    stageCameraSnapshot,
    stageGizmoKind,
    stageLightSelection,
    stageSelection,
    zoomStageCameraLens,
    type StageCameraSnapshot,
  } from '../apparition/stageSelection';
  import { getShaderDef } from '../renderer/gpuShaderCatalog';
  import type { Model3DContent, SplatContent, SVGContent } from '../types';

  export let containerWidth = 1920;
  export let containerHeight = 1080;
  export let zoom = 1;

  type GizmoMode = 'move' | 'rotate' | 'scale' | 'orbit';
  type GizmoAxis = 'free' | 'x' | 'y' | 'z';
  type DragState = {
    pointerId: number;
    axis: GizmoAxis;
    startX: number;
    startY: number;
    centerClientX: number;
    centerClientY: number;
    startAngle: number;
    positionX: number;
    positionY: number;
    positionZ: number;
    rotationX: number;
    rotationY: number;
    rotationZ: number;
    scaleUniform: number;
    orbitX: number;
    orbitY: number;
    stageStartLight?: StageLight;
    stageStartCam?: StageCameraSnapshot;
    stageCamBasis?: { right: [number, number, number]; up: [number, number, number]; forward: [number, number, number] };
  };

  let mode: GizmoMode = 'move';
  let axis: GizmoAxis = 'free';
  let hoverAxis: GizmoAxis | null = null;
  let drag: DragState | null = null;
  let openStageMenu: 'object' | 'light' | null = null;
  /** Set once a drag has changed something, so a click that never moved
   *  leaves no undo step. */
  let dragMoved = false;

  $: layer = $selectedLayer;
  $: isStage = !!layer && hasShaderContent(layer.type) && layer.gpuLayerContent?.shaderId === STAGE_SHADER_ID;
  $: stageParams = isStage ? ((layer!.gpuLayerContent?.params ?? {}) as Record<string, unknown>) : null;
  $: stageList = isStage && stageParams ? stageInstances(stageParams) : [];
  $: stageLightsList = isStage && stageParams && stageLightingModeOf(stageParams) !== 'specters'
    ? stageLightsOf(stageParams)
    : [];
  $: activeGizmoKind = isStage && layer
    ? $stageGizmoKind[layer.id] === 'camera'
      ? 'camera'
      : $stageGizmoKind[layer.id] === 'light' && stageLightsList.length > 0
        ? 'light'
        : 'object'
    : 'object';
  $: stageActive = isStage && layer ? resolveStageSelection(stageList, $stageSelection[layer.id]) : null;
  $: stagePickedLight = isStage && layer ? resolveStageLightSelection(stageLightsList, $stageLightSelection[layer.id]) : null;
  $: stageActiveLight = isStage && layer && activeGizmoKind === 'light' ? stagePickedLight : null;
  $: isStageLight = isStage && !!stageActiveLight;
  $: isStageCamera = isStage && activeGizmoKind === 'camera';
  $: if (!isStage) openStageMenu = null;
  // Splat "Enable orbit controls": an Orbit mode that turns the camera
  // around the splat (drag) and moves it in and out (wheel).
  // Apparition Stage intentionally excludes Orbit so the gizmo only ever
  // transforms the selected Specter or Light, never the whole Stage camera.
  $: canOrbit = layer?.type === 'splat' && layer.splatContent?.cameraOrbitEnabled !== false;
  $: if (mode === 'orbit' && !canOrbit) mode = 'move';
  $: isSvg = layer?.type === 'svg';
  // An SVG layer reads through the same fields: pan is its position, Scale
  // its size and Rotate X/Y/Z its rotation (degrees).
  $: content = layer?.type === 'splat'
    ? layer.splatContent
    : layer?.type === 'model3d'
      ? layer.model3dContent
      : layer?.type === 'svg' && layer.svgContent
        ? svgAsTransform(layer.svgContent)
        : isStageCamera && stageParams
          ? stageCamAsTransform(stageParams)
          : stageActiveLight
            ? stageLightAsGizmoTransform(stageActiveLight)
            : stageActive
              ? stageAsTransform(stageActive.place)
              : inkParams
                ? inkAsTransform(inkParams)
                : null;
  // A Glass & Liquid ink layer pouring over a model or logo: the gizmo
  // places that (its Move X / Height / Move Z, Tilt / Turn / Roll, Size).
  $: inkParams = layer && hasShaderContent(layer.type)
    && layer.gpuLayerContent?.shaderId === 'forge-matter'
    && layer.gpuLayerContent.params?.preset === 'viscous-ink'
    && layer.gpuLayerContent.params?.pourOver
    ? (layer.gpuLayerContent.params as Record<string, unknown>)
    : null;
  $: isInk = !!inkParams;
  // Gizmo units a metre: its drags are tuned for 3D layer units.
  const INK_UNITS = 4;
  const inkNum = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

  function inkAsTransform(p: Record<string, unknown>) {
    return {
      positionX: inkNum(p.modelX, 0) * INK_UNITS,
      positionY: inkNum(p.modelHeight, 0) * INK_UNITS,
      positionZ: inkNum(p.modelZ, 0) * INK_UNITS,
      rotationX: inkNum(p.modelTilt, 0),
      rotationY: inkNum(p.modelTurn, 0),
      rotationZ: inkNum(p.modelRoll, 0),
      scaleUniform: inkNum(p.modelSize, 1),
    };
  }

  function stageAsTransform(place: StagePlace) {
    return {
      positionX: place.position[0],
      positionY: place.position[1],
      positionZ: place.position[2],
      rotationX: place.pitch ?? 0,
      rotationY: place.turn ?? 0,
      rotationZ: place.roll ?? 0,
      scaleUniform: place.scale ?? 1,
    };
  }

  function stageCamAsTransform(p: Record<string, unknown>) {
    const c = stageCameraSnapshot(p);
    return {
      positionX: c.targetX,
      positionY: c.targetY,
      positionZ: c.distance,
      rotationX: c.height,
      rotationY: (c.orbit * 180) / Math.PI,
      rotationZ: c.roll,
      scaleUniform: c.lens / 35,
    };
  }

  function stageLabel(inst: StageInstance): string {
    return inst.label || getShaderDef(inst.system)?.label || inst.system;
  }

  function svgAsTransform(svg: SVGContent) {
    return {
      positionX: svg.panX ?? 0,
      positionY: svg.panY ?? 0,
      positionZ: 0,
      rotationX: svg.rotateX ?? 0,
      rotationY: svg.rotateY ?? 0,
      rotationZ: svg.rotateZ ?? 0,
      scaleUniform: svg.contentScale ?? 1,
    };
  }

  const wrapDegrees = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
  $: positionScale = Math.max(12, Math.min(containerWidth, containerHeight) * 0.075);
  // An SVG layer's gizmo sits on the artwork (following it as it moves) or
  // in the canvas corner, per the user's choice; splat and model gizmos keep
  // the corner.
  $: gizmoSpot = isSvg && layer && $svgGizmoPrefs.anchor === 'artwork'
    ? svgGizmoArtworkSpot(layer.corners, layer.svgContent?.panX ?? 0, layer.svgContent?.panY ?? 0, containerWidth, containerHeight, layerUsesPerspective(layer))
    : svgGizmoCornerSpot(containerWidth, containerHeight);
  $: centerX = gizmoSpot.x;
  $: centerY = gizmoSpot.y;
  $: displayScale = Math.max(0.8, Math.min(1.25, zoom || 1));

  // Hands a changed field to the keyframe timeline. autoRecord() itself is a
  // no-op unless the track is armed, so it's safe to call unconditionally on
  // every transform change — same pattern SplatPanel's doUpdate() uses.
  function recordAutomatable(key: string, value: unknown) {
    if (!layer || typeof value !== 'number') return;
    if (layer.type === 'splat') {
      const descriptor = SPLAT_AUTOMATABLE_PARAM_MAP.get(key as keyof SplatContent & string);
      if (descriptor) keyframeTimeline.autoRecord(layer.id, `splat:${key}`, value, descriptor.label, 'number');
    } else if (layer.type === 'model3d') {
      const descriptor = MODEL3D_AUTOMATABLE_PARAM_MAP.get(key);
      if (descriptor) keyframeTimeline.autoRecord(layer.id, `model3d:${key}`, value, descriptor.label, 'number');
    } else if (layer.type === 'svg') {
      const descriptor = SVG_AUTOMATABLE_PARAM_MAP.get(key);
      if (descriptor) keyframeTimeline.autoRecord(layer.id, `svg:${key}`, value, descriptor.label, 'number');
    }
  }

  function updateTransform(updates: Partial<SplatContent> & Partial<Model3DContent>) {
    if (!layer) return;
    if (layer.type === 'svg') {
      const svg: Partial<SVGContent> = {};
      if (updates.positionX !== undefined) svg.panX = clampSvgPan(updates.positionX);
      if (updates.positionY !== undefined) svg.panY = clampSvgPan(updates.positionY);
      if (updates.rotationX !== undefined) svg.rotateX = wrapDegrees(updates.rotationX);
      if (updates.rotationY !== undefined) svg.rotateY = wrapDegrees(updates.rotationY);
      if (updates.rotationZ !== undefined) svg.rotateZ = wrapDegrees(updates.rotationZ);
      if (updates.scaleUniform !== undefined) svg.contentScale = clampSvgScale(updates.scaleUniform);
      project.updateSVGContent(layer.id, svg);
      for (const [key, value] of Object.entries(svg)) recordAutomatable(key, value);
      return;
    }
    if (isStageLight && stageActiveLight && stageParams) {
      const updated = applyLightGizmoPatch(stageActiveLight, updates);
      const nextLights = stageLightsOf(stageParams).map((l) => (l.id === stageActiveLight.id ? updated : l));
      project.updateGPULayerParams(layer.id, { stageLights: nextLights });
      return;
    }
    if (isStage && stageActive && stageParams) {
      const patch = clampStagePlacePatch(stageActive.place, updates);
      if (Object.keys(patch).length === 0) return;
      const paramUpdate = placeUpdate(stageParams, stageActive.id, patch);
      project.updateGPULayerParams(layer.id, paramUpdate);
      for (const [key, value] of Object.entries(paramUpdate)) {
        if (typeof value === 'number') {
          keyframeTimeline.autoRecord(layer.id, `gpu:${key}`, value, `gpu:${key}`, 'number');
        }
      }
      return;
    }
    if (isInk) {
      const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
      const ink: Record<string, number> = {};
      if (updates.positionX !== undefined) ink.modelX = clamp(updates.positionX / INK_UNITS, -0.7, 0.7);
      if (updates.positionY !== undefined) ink.modelHeight = clamp(updates.positionY / INK_UNITS, -0.5, 0.8);
      if (updates.positionZ !== undefined) ink.modelZ = clamp(updates.positionZ / INK_UNITS, -0.7, 0.7);
      if (updates.rotationX !== undefined) ink.modelTilt = wrapDegrees(updates.rotationX);
      if (updates.rotationY !== undefined) ink.modelTurn = wrapDegrees(updates.rotationY);
      if (updates.rotationZ !== undefined) ink.modelRoll = wrapDegrees(updates.rotationZ);
      if (updates.scaleUniform !== undefined) ink.modelSize = clamp(updates.scaleUniform, 0.3, 1.5);
      project.updateGPULayerParams(layer.id, ink);
      for (const [key, value] of Object.entries(ink)) keyframeTimeline.autoRecord(layer.id, `gpu:${key}`, value, `gpu:${key}`, 'number');
      return;
    }
    if (layer.type === 'splat') {
      project.updateSplatContent(layer.id, updates as Partial<SplatContent>);
    } else if (layer.type === 'model3d') {
      project.updateModel3DContent(layer.id, updates as Partial<Model3DContent>);
    } else {
      return;
    }
    for (const [key, value] of Object.entries(updates)) {
      recordAutomatable(key, value);
    }
  }

  function updateSplatCamera(updates: Pick<Partial<SplatContent>, 'cameraOrbitX' | 'cameraOrbitY' | 'cameraDistance'>) {
    if (!layer || layer.type !== 'splat') return;
    project.updateSplatContent(layer.id, updates);
    for (const [key, value] of Object.entries(updates)) recordAutomatable(key, value);
  }

  function selectMode(nextMode: GizmoMode) {
    mode = nextMode;
    axis = nextMode === 'rotate' ? 'y' : 'free';
    hoverAxis = null;
  }

  function setHoverAxis(nextAxis: GizmoAxis | null) {
    if (!drag) hoverAxis = nextAxis;
  }

  function stepRotation(event: MouseEvent, rotationAxis: 'x' | 'y' | 'z', degrees: number) {
    event.preventDefault();
    event.stopPropagation();
    if (!content) return;
    if (isStageCamera && layer && stageParams) {
      const snap = stageCameraSnapshot(stageParams);
      const patch =
        rotationAxis === 'y'
          ? rotateStageCamera(snap, { yawRad: (degrees * Math.PI) / 180 })
          : rotationAxis === 'x'
            ? rotateStageCamera(snap, { elevM: degrees * 0.025 })
            : rotateStageCamera(snap, { rollDeg: degrees });
      project.updateGPULayerParams(layer.id, patch);
      mode = 'rotate';
      axis = rotationAxis;
      recordDiscreteAction();
      return;
    }
    const key = rotationAxis === 'x' ? 'rotationX' : rotationAxis === 'y' ? 'rotationY' : 'rotationZ';
    const current = Number.isFinite(content[key]) ? content[key] : 0;
    updateTransform({ [key]: current + degrees });
    mode = 'rotate';
    axis = rotationAxis;
    recordDiscreteAction();
  }

  function beginDrag(event: PointerEvent, dragAxis: GizmoAxis = axis) {
    if (!layer || !content) return;
    event.preventDefault();
    event.stopPropagation();
    const gizmoElement = (event.currentTarget as HTMLElement).closest('.object-gizmo');
    const gizmoRect = gizmoElement?.getBoundingClientRect();
    const centerClientX = gizmoRect ? gizmoRect.left + gizmoRect.width / 2 : event.clientX;
    const centerClientY = gizmoRect ? gizmoRect.top + gizmoRect.height / 2 : event.clientY;
    drag = {
      pointerId: event.pointerId,
      axis: dragAxis,
      startX: event.clientX,
      startY: event.clientY,
      centerClientX,
      centerClientY,
      startAngle: Math.atan2(event.clientY - centerClientY, event.clientX - centerClientX),
      positionX: content.positionX,
      positionY: content.positionY,
      positionZ: content.positionZ,
      rotationX: content.rotationX,
      rotationY: content.rotationY,
      rotationZ: content.rotationZ,
      scaleUniform: content.scaleUniform,
      orbitX: layer.type === 'splat' ? Number(layer.splatContent?.cameraOrbitX ?? 0) : 0,
      orbitY: layer.type === 'splat' ? Number(layer.splatContent?.cameraOrbitY ?? 0) : 0,
      ...(isStage && stageParams ? { stageCamBasis: stageCameraBasis(stageWorldCamera(stageParams)) } : {}),
      ...(isStageCamera && stageParams ? { stageStartCam: stageCameraSnapshot(stageParams) } : {}),
      ...(isStageLight && stageActiveLight ? { stageStartLight: JSON.parse(JSON.stringify(stageActiveLight)) as StageLight } : {}),
    };
    dragMoved = false;
    // The whole drag is one undo step, however long it rests on the way:
    // without this the SVG's debounced edit committed mid-drag.
    beginGesture();
    window.addEventListener('pointermove', handleDrag, { passive: false });
    window.addEventListener('pointerup', endDrag, { once: true });
    window.addEventListener('pointercancel', endDrag, { once: true });
  }

  function handleDrag(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (dx !== 0 || dy !== 0) dragMoved = true;

    if (isSvg) {
      dragSvg(event, dx, dy);
      return;
    }

    if (mode === 'orbit') {
      if (!canOrbit) return;
      updateSplatCamera({
        cameraOrbitY: wrapDegrees(drag.orbitY - dx * 0.4),
        cameraOrbitX: Math.max(-89, Math.min(89, drag.orbitX + dy * 0.4)),
      });
      return;
    }

    if (mode === 'move') {
      const unitsPerPixel = 1 / positionScale;
      if (isStageCamera && drag.stageStartCam && drag.stageCamBasis && layer) {
        const patch =
          drag.axis === 'x'
            ? moveStageCameraInCameraSpace(drag.stageStartCam, drag.stageCamBasis, { rightM: -dx * unitsPerPixel })
            : drag.axis === 'y'
              ? moveStageCameraInCameraSpace(drag.stageStartCam, drag.stageCamBasis, { upM: dy * unitsPerPixel })
              : drag.axis === 'z'
                ? moveStageCameraInCameraSpace(drag.stageStartCam, drag.stageCamBasis, { dollyM: -dy * unitsPerPixel * 1.4 })
                : moveStageCameraInCameraSpace(drag.stageStartCam, drag.stageCamBasis, {
                    rightM: -dx * unitsPerPixel,
                    upM: dy * unitsPerPixel,
                  });
        if (Object.keys(patch).length > 0) project.updateGPULayerParams(layer.id, patch);
      } else if (drag.axis === 'x') {
        updateTransform({ positionX: drag.positionX + dx * unitsPerPixel });
      } else if (drag.axis === 'y') {
        updateTransform({ positionY: drag.positionY - dy * unitsPerPixel });
      } else if (drag.axis === 'z') {
        updateTransform({ positionZ: drag.positionZ - dy * unitsPerPixel });
      } else {
        updateTransform({
          positionX: drag.positionX + dx * unitsPerPixel,
          positionY: drag.positionY - dy * unitsPerPixel,
        });
      }
    } else if (mode === 'rotate') {
      if (isStageCamera && drag.stageStartCam && layer) {
        let patch: Record<string, number>;
        if (drag.axis === 'x') {
          patch = rotateStageCamera(drag.stageStartCam, { elevM: dy * 0.015 });
        } else if (drag.axis === 'y') {
          patch = rotateStageCamera(drag.stageStartCam, { yawRad: dx * 0.008 });
        } else if (drag.axis === 'z') {
          const angle = Math.atan2(event.clientY - drag.centerClientY, event.clientX - drag.centerClientX);
          const cwDeg = ((angle - drag.startAngle) * 180) / Math.PI;
          patch = rotateStageCamera(drag.stageStartCam, { rollDeg: cwDeg });
        } else {
          patch = rotateStageCamera(drag.stageStartCam, { yawRad: dx * 0.008, elevM: dy * 0.015 });
        }
        if (Object.keys(patch).length > 0) project.updateGPULayerParams(layer.id, patch);
      } else if (isStageLight && drag.stageStartLight && drag.stageCamBasis && stageParams && layer) {
        // Camera-space beam aiming: drag right -> beam moves right, drag down -> beam moves down,
        // drag clockwise on blue ring -> rolls area light clockwise (never inverted from any angle).
        const sens = 0.008;
        let updated: StageLight;
        if (drag.axis === 'x') {
          updated = aimStageLightInCameraSpace(drag.stageStartLight, drag.stageCamBasis, { downRad: dy * sens });
        } else if (drag.axis === 'y') {
          updated = aimStageLightInCameraSpace(drag.stageStartLight, drag.stageCamBasis, { rightRad: dx * sens });
        } else if (drag.axis === 'z') {
          const angle = Math.atan2(event.clientY - drag.centerClientY, event.clientX - drag.centerClientX);
          const cwDeg = ((angle - drag.startAngle) * 180) / Math.PI;
          updated = aimStageLightInCameraSpace(drag.stageStartLight, drag.stageCamBasis, { rollDeltaDeg: -cwDeg });
        } else {
          updated = aimStageLightInCameraSpace(drag.stageStartLight, drag.stageCamBasis, { rightRad: dx * sens, downRad: dy * sens });
        }
        const nextLights = stageLightsOf(stageParams).map((l) => (l.id === drag!.stageStartLight!.id ? updated : l));
        project.updateGPULayerParams(layer.id, { stageLights: nextLights });
      } else if (isStage && drag.stageCamBasis) {
        // Camera-space Stage object rotation: drag right -> turns front right,
        // drag down -> pitches front down, drag CW on Z ring -> rolls CW on screen.
        const start = { turn: drag.rotationY, pitch: drag.rotationX, roll: drag.rotationZ };
        let nextEuler: { turn: number; pitch: number; roll: number };
        if (drag.axis === 'x') {
          nextEuler = rotateStagePlaceInCameraSpace(start, drag.stageCamBasis, { pitchDeg: dy * 0.45 });
        } else if (drag.axis === 'y') {
          nextEuler = rotateStagePlaceInCameraSpace(start, drag.stageCamBasis, { yawDeg: dx * 0.45 });
        } else if (drag.axis === 'z') {
          const angle = Math.atan2(event.clientY - drag.centerClientY, event.clientX - drag.centerClientX);
          const cwDeg = ((angle - drag.startAngle) * 180) / Math.PI;
          nextEuler = rotateStagePlaceInCameraSpace(start, drag.stageCamBasis, { rollDeg: cwDeg });
        } else {
          nextEuler = rotateStagePlaceInCameraSpace(start, drag.stageCamBasis, { yawDeg: dx * 0.45, pitchDeg: dy * 0.45 });
        }
        updateTransform({
          rotationX: nextEuler.pitch,
          rotationY: nextEuler.turn,
          rotationZ: nextEuler.roll,
        });
      } else if (drag.axis === 'x') {
        updateTransform({ rotationX: drag.rotationX + dy * 0.45 });
      } else if (drag.axis === 'z') {
        const angle = Math.atan2(event.clientY - drag.centerClientY, event.clientX - drag.centerClientX);
        updateTransform({
          rotationZ: drag.rotationZ + ((angle - drag.startAngle) * 180) / Math.PI,
        });
      } else if (drag.axis === 'free') {
        // Native renderer axis calibration: horizontal drag yaws (rotationX
        // slot), vertical drag pitches (rotationY slot) — matches the ring
        // and step-button behavior under the native packers.
        updateTransform({
          rotationX: drag.rotationX + dx * 0.45,
          rotationY: drag.rotationY + dy * 0.45,
        });
      } else {
        updateTransform({ rotationY: drag.rotationY + dx * 0.45 });
      }
    } else {
      const distance = dx - dy;
      if (isStageCamera && drag.stageStartCam && layer) {
        project.updateGPULayerParams(layer.id, zoomStageCameraLens(drag.stageStartCam.lens, Math.exp(distance * 0.006)));
      } else {
        updateTransform({
          scaleUniform: Math.max(0.02, Math.min(50, drag.scaleUniform * Math.exp(distance * 0.008))),
        });
      }
    }
  }

  // SVG: the picture follows the pointer when moved (pan is in half-canvas
  // units, down is positive), a horizontal drag turns it, a vertical drag
  // tilts it, and the Z ring spins it.
  function dragSvg(event: PointerEvent, dx: number, dy: number) {
    if (!drag) return;
    if (mode === 'move') {
      const pan = svgPanDelta(dx, dy, containerWidth, containerHeight, zoom);
      updateTransform({
        positionX: drag.axis === 'y' ? drag.positionX : drag.positionX + pan.x,
        positionY: drag.axis === 'x' ? drag.positionY : drag.positionY + pan.y,
      });
    } else if (mode === 'rotate') {
      if (drag.axis === 'z') {
        const angle = Math.atan2(event.clientY - drag.centerClientY, event.clientX - drag.centerClientX);
        updateTransform({ rotationZ: drag.rotationZ + ((angle - drag.startAngle) * 180) / Math.PI });
      } else if (drag.axis === 'x') {
        updateTransform({ rotationX: drag.rotationX - dy * 0.45 });
      } else if (drag.axis === 'y') {
        updateTransform({ rotationY: drag.rotationY + dx * 0.45 });
      } else {
        updateTransform({ rotationX: drag.rotationX - dy * 0.45, rotationY: drag.rotationY + dx * 0.45 });
      }
    } else {
      updateTransform({ scaleUniform: drag.scaleUniform * Math.exp((dx - dy) * 0.008) });
    }
  }

  function orbitWheel(event: WheelEvent) {
    if (mode !== 'orbit' || !canOrbit || layer?.type !== 'splat') return;
    event.preventDefault();
    event.stopPropagation();
    const current = Number(layer.splatContent?.cameraDistance ?? 5);
    const next = Math.max(1.5, Math.min(30, current * Math.exp(event.deltaY * 0.0015)));
    if (Math.abs(next - current) > 1e-4) updateSplatCamera({ cameraDistance: next });
  }

  function endDrag(event: PointerEvent) {
    if (drag && event.pointerId !== drag.pointerId) return;
    const hadDrag = !!drag;
    drag = null;
    window.removeEventListener('pointermove', handleDrag);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    if (!hadDrag) return;
    // One undo step per drag. An SVG edit is already waiting as a debounced
    // step: ending the gesture commits it. Splat and 3D model edits record
    // nothing on their own, so they get their step here.
    const cancelled = event.type === 'pointercancel';
    const waiting = hasPendingHistorySnapshot();
    endGesture(!cancelled);
    if (!cancelled && dragMoved && !waiting) recordDiscreteAction();
    dragMoved = false;
  }

  function aimLightCenter(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!layer || !stageActiveLight || !stageParams) return;
    const nextLights = stageLightsOf(stageParams).map((l) =>
      l.id === stageActiveLight.id ? { ...l, target: [0, 1.1, 0] as [number, number, number] } : l,
    );
    project.updateGPULayerParams(layer.id, { stageLights: nextLights });
    recordDiscreteAction();
  }

  function frameObject(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!layer) return;
    if (isStageCamera) {
      project.updateGPULayerParams(layer.id, { ...DEFAULT_STAGE_CAMERA_RESET });
      recordDiscreteAction();
      return;
    }
    if (isStageLight && stageActiveLight && stageParams) {
      const nextLights = stageLightsOf(stageParams).map((l) =>
        l.id === stageActiveLight.id
          ? {
              ...l,
              target: [0, 1.1, 0] as [number, number, number],
              ...(l.kind === 'spot' ? { angle: 0.45, innerAngle: 0.2 } : { roll: 0 }),
            }
          : l,
      );
      project.updateGPULayerParams(layer.id, { stageLights: nextLights });
      recordDiscreteAction();
      return;
    }
    const updates = {
      scaleUniform: 1,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      positionX: 0,
      positionY: 0,
      positionZ: 0,
    };
    if (layer.type === 'svg' || isInk || isStage) {
      updateTransform(updates);
      recordDiscreteAction();
      return;
    }
    if (layer.type === 'splat') {
      const splatUpdates = { ...updates, cameraDistance: 5, cameraOrbitX: 0, cameraOrbitY: 0 };
      project.updateSplatContent(layer.id, splatUpdates);
      for (const [key, value] of Object.entries(splatUpdates)) {
        recordAutomatable(key, value);
      }
    } else if (layer.type === 'model3d') {
      const cameraResets = { distance: 5, orbitX: 0, orbitY: 20, roll: 0, panX: 0, panY: 0 };
      project.updateModel3DContent(layer.id, {
        ...updates,
        camera: { ...layer.model3dContent!.camera, ...cameraResets },
      });
      for (const [key, value] of Object.entries(updates)) {
        recordAutomatable(key, value);
      }
      for (const [key, value] of Object.entries(cameraResets)) {
        recordAutomatable(`camera.${key}`, value);
      }
    }
    recordDiscreteAction();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && openStageMenu) {
      openStageMenu = null;
      event.preventDefault();
      return;
    }
    if (!layer || !content) return;
    const target = event.target as HTMLElement | null;
    if (target?.matches('input, textarea, select, [contenteditable="true"]')) return;
    // Cmd/Ctrl/Alt combinations (Undo, Save, Cut, Close…) are the app's.
    const shortcut = gizmoShortcutFor(event);
    if (!shortcut) return;
    if (shortcut.kind === 'mode') selectMode(shortcut.mode);
    else if (shortcut.kind === 'axis') axis = shortcut.axis;
    else frameObject(event as unknown as MouseEvent);
    event.preventDefault();
  }

  function handleWindowPointerDown(event: PointerEvent) {
    if (!openStageMenu) return;
    const el = event.target as HTMLElement | null;
    if (!el?.closest('.stage-strip')) openStageMenu = null;
  }

  onMount(() => {
    window.addEventListener('keydown', handleKeydown);
    window.addEventListener('pointerdown', handleWindowPointerDown);
  });

  onDestroy(() => {
    window.removeEventListener('keydown', handleKeydown);
    window.removeEventListener('pointerdown', handleWindowPointerDown);
    window.removeEventListener('pointermove', handleDrag);
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    // Unmounted mid-drag (layer deselected): close the gesture so later
    // edits are not held back waiting for it.
    if (drag) {
      drag = null;
      endGesture(true);
    }
  });
</script>

{#if layer && content && (layer.type === 'splat' || layer.type === 'model3d' || (layer.type === 'svg' && $svgGizmoPrefs.visible) || isStage)}
  <div data-help-page="layers"
    class="object-gizmo"
    class:dragging={!!drag}
    style="left: {centerX}px; top: {centerY}px; --gizmo-scale: {displayScale};"
    aria-label={isStageCamera
      ? 'Stage camera transform'
      : isStageLight && stageActiveLight
        ? `Stage light transform: ${stageActiveLight.label}`
        : isStage && stageActive
          ? `Stage transform: ${stageLabel(stageActive)}`
          : '3D object transform'}
  >
    {#if isStage && (stageList.length > 0 || stageLightsList.length > 0)}
      <div class="stage-strip" role="group" aria-label="Stage object or light to transform">
        {#if stageList.length > 0}
          {@const activeIdx = stageActive ? stageList.findIndex((s) => s.id === stageActive.id) : 0}
          <div class="stage-dropdown">
            <button
              class="stage-dd-trigger"
              class:active={activeGizmoKind === 'object'}
              aria-expanded={openStageMenu === 'object'}
              aria-haspopup="listbox"
              on:pointerdown|stopPropagation
              on:click|stopPropagation={() => {
                if (activeGizmoKind !== 'object' && stageActive) {
                  selectStageInstance(layer.id, stageActive.id);
                }
                openStageMenu = openStageMenu === 'object' ? null : 'object';
              }}
              title="Choose which Specter in the Stage the 3D gizmo transforms"
            >
              <span class="stage-idx">{Math.max(0, activeIdx) + 1}</span>
              <span class="stage-name">{stageActive ? stageLabel(stageActive) : 'Specter'}</span>
              <span class="stage-caret" aria-hidden="true">▾</span>
            </button>
            {#if openStageMenu === 'object'}
              <div class="stage-menu" role="listbox" aria-label="Stage Specters" on:pointerdown|stopPropagation>
                {#each stageList as inst, idx (inst.id)}
                  {#if !inst.broken}
                    <button
                      role="option"
                      aria-selected={activeGizmoKind === 'object' && stageActive?.id === inst.id}
                      class:active={activeGizmoKind === 'object' && stageActive?.id === inst.id}
                      class:dim={!!inst.hidden}
                      on:click|stopPropagation={() => {
                        selectStageInstance(layer.id, inst.id);
                        openStageMenu = null;
                      }}
                    >
                      <span class="stage-idx">{idx + 1}</span>
                      <span class="stage-name">{stageLabel(inst)}</span>
                    </button>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        {#if stageLightsList.length > 0}
          <div class="stage-dropdown">
            <button
              class="stage-dd-trigger"
              class:active={activeGizmoKind === 'light'}
              aria-expanded={openStageMenu === 'light'}
              aria-haspopup="listbox"
              on:pointerdown|stopPropagation
              on:click|stopPropagation={() => {
                if (activeGizmoKind !== 'light' && stagePickedLight) {
                  selectStageLight(layer.id, stagePickedLight.id);
                }
                openStageMenu = openStageMenu === 'light' ? null : 'light';
              }}
              title="Choose which Stage Light the 3D gizmo moves, aims, or resizes"
            >
              {#if stagePickedLight}
                <span class="light-dot" style="background: {stageLightSwatch(stagePickedLight)};"></span>
                <span class="stage-name">{stagePickedLight.label}</span>
              {:else}
                <span class="stage-name">Lights</span>
              {/if}
              <span class="stage-caret" aria-hidden="true">▾</span>
            </button>
            {#if openStageMenu === 'light'}
              <div class="stage-menu" role="listbox" aria-label="Stage Lights" on:pointerdown|stopPropagation>
                {#each stageLightsList as light (light.id)}
                  <button
                    role="option"
                    aria-selected={activeGizmoKind === 'light' && stageActiveLight?.id === light.id}
                    class:active={activeGizmoKind === 'light' && stageActiveLight?.id === light.id}
                    class:dim={!light.enabled}
                    on:click|stopPropagation={() => {
                      selectStageLight(layer.id, light.id);
                      openStageMenu = null;
                    }}
                  >
                    <span class="light-dot" style="background: {stageLightSwatch(light)};"></span>
                    <span class="stage-name">{light.label}</span>
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        <button
          class="stage-dd-trigger"
          class:active={activeGizmoKind === 'camera'}
          on:pointerdown|stopPropagation
          on:click|stopPropagation={() => {
            openStageMenu = null;
            selectStageCamera(layer.id);
          }}
          title="Move, orbit, roll, or zoom the Stage Camera with the 3D gizmo"
        >
          <span class="stage-idx" aria-hidden="true">◎</span>
          <span class="stage-name">Camera</span>
        </button>
      </div>
    {/if}
    <div class="mode-strip">
      <button
        class:active={mode === 'move'}
        on:pointerdown|stopPropagation
        on:click|stopPropagation={() => selectMode('move')}
        title="Move object (W)"
        aria-label="Move object"
        ><span class="tool-icon move-icon" aria-hidden="true">✥</span><span>Move</span><kbd>W</kbd></button
      >
      <button
        class:active={mode === 'rotate'}
        on:pointerdown|stopPropagation
        on:click|stopPropagation={() => selectMode('rotate')}
        title={isStageCamera ? 'Orbit or roll camera (E)' : isStageLight ? 'Aim light beam (E)' : 'Rotate object (E)'}
        aria-label={isStageCamera ? 'Rotate camera' : isStageLight ? 'Aim light' : 'Rotate object'}
        ><span class="tool-icon" aria-hidden="true">↻</span><span>{isStageLight ? 'Aim' : 'Rotate'}</span><kbd>E</kbd></button
      >
      <button
        class:active={mode === 'scale'}
        on:pointerdown|stopPropagation
        on:click|stopPropagation={() => selectMode('scale')}
        title={isStageCamera ? 'Zoom camera focal length (S)' : isStageLight ? (stageActiveLight?.kind === 'spot' ? 'Widen or narrow spot cone (S)' : 'Resize area light (S)') : 'Scale object (S)'}
        aria-label={isStageCamera ? 'Zoom camera lens' : isStageLight ? 'Resize light beam' : 'Scale object'}
        ><span class="tool-icon" aria-hidden="true">↗</span><span>{isStageCamera ? 'Lens' : isStageLight ? (stageActiveLight?.kind === 'spot' ? 'Cone' : 'Size') : 'Scale'}</span><kbd>S</kbd></button
      >
      {#if canOrbit}
        <button
          class:active={mode === 'orbit'}
          on:pointerdown|stopPropagation
          on:click|stopPropagation={() => selectMode('orbit')}
          title="Orbit the camera: drag to turn, scroll to zoom"
          aria-label="Orbit camera"
          ><span class="tool-icon" aria-hidden="true">◎</span><span>Orbit</span></button
        >
      {/if}
      <button
        on:pointerdown|stopPropagation
        on:click={frameObject}
        title="Reset object transform (F)"
        aria-label="Reset object transform"
        ><span class="tool-icon" aria-hidden="true">⌖</span><span>Reset</span><kbd>F</kbd></button
      >
      {#if isSvg}
        <button
          class="gizmo-place"
          on:pointerdown|stopPropagation
          on:click|stopPropagation={() => svgGizmoPrefs.update((p) => ({ ...p, anchor: p.anchor === 'artwork' ? 'corner' : 'artwork' }))}
          title={$svgGizmoPrefs.anchor === 'artwork' ? 'Move the gizmo to the canvas corner' : 'Put the gizmo on the artwork'}
          aria-label={$svgGizmoPrefs.anchor === 'artwork' ? 'Move the gizmo to the canvas corner' : 'Put the gizmo on the artwork'}
          ><span class="tool-icon" aria-hidden="true">{$svgGizmoPrefs.anchor === 'artwork' ? '⇲' : '⊙'}</span><span>{$svgGizmoPrefs.anchor === 'artwork' ? 'Corner' : 'Centre'}</span></button
        >
        <button
          class="gizmo-hide"
          on:pointerdown|stopPropagation
          on:click|stopPropagation={() => svgGizmoPrefs.update((p) => ({ ...p, visible: false }))}
          title="Hide the gizmo (show it again in the SVG panel, Position)"
          aria-label="Hide the gizmo"
          ><span class="tool-icon" aria-hidden="true">✕</span><span>Hide</span></button
        >
      {/if}
    </div>

    {#if mode === 'rotate'}
      <div class="rotation-strip">
        {#if isStageLight}
          <span class="rotation-hint">Drag rings to aim:</span>
          <button on:pointerdown|stopPropagation on:click={aimLightCenter} title="Aim this light at Stage center">Aim Center</button>
          <button on:pointerdown|stopPropagation on:click={(event) => stepRotation(event, 'y', 30)} title="Pan beam +30°">Pan +30°</button>
          <button on:pointerdown|stopPropagation on:click={(event) => stepRotation(event, 'x', -15)} title="Tilt beam down 15°">Tilt −15°</button>
        {:else}
          <span class="rotation-hint">Drag a ring, or step:</span>
          <button
            on:pointerdown|stopPropagation
            on:click={(event) => stepRotation(event, 'x', 90)}
            title="Rotate 90° on X"
          >
            X&nbsp;+90°
          </button>
          <button
            on:pointerdown|stopPropagation
            on:click={(event) => stepRotation(event, 'y', 90)}
            title="Rotate 90° on Y"
          >
            Y&nbsp;+90°
          </button>
          <button
            on:pointerdown|stopPropagation
            on:click={(event) => stepRotation(event, 'z', 90)}
            title="Rotate 90° on Z"
          >
            Z&nbsp;+90°
          </button>
          {#if !isSvg}
          <button
            class="flip-upright"
            on:pointerdown|stopPropagation
            on:click={(event) => stepRotation(event, 'x', 180)}
            title="Flip an upside-down scan 180° on X"
          >
            Flip Upright
          </button>
          {/if}
        {/if}
      </div>
    {:else if mode === 'scale' && isStageLight && stageActiveLight}
      <div class="rotation-strip">
        {#if stageActiveLight.kind === 'spot'}
          <span class="rotation-hint">Spot cone: {Math.round(((stageActiveLight.angle ?? 0.45) * 2 * 180) / Math.PI)}° · Drag to widen/narrow</span>
        {:else if stageActiveLight.kind === 'disc'}
          <span class="rotation-hint">Radius: {(stageActiveLight.radius ?? 0.85).toFixed(2)} m · Drag to resize</span>
        {:else if stageActiveLight.kind === 'tube'}
          <span class="rotation-hint">Length: {(stageActiveLight.width ?? 3.0).toFixed(2)} m · Drag to resize</span>
        {:else}
          <span class="rotation-hint">Size: {(stageActiveLight.width ?? 2.0).toFixed(2)} × {(stageActiveLight.height ?? 1.6).toFixed(2)} m · Drag to resize</span>
        {/if}
      </div>
    {/if}

    <div
      class="drag-surface {mode}"
      on:pointerdown={(event) => beginDrag(event, mode === 'rotate' || mode === 'orbit' ? 'free' : axis)}
      on:wheel={orbitWheel}
      role="slider"
      tabindex="0"
      aria-valuenow={mode === 'scale' ? content.scaleUniform : 0}
      aria-valuemin={mode === 'scale' ? 0.02 : -50}
      aria-valuemax="50"
      title={mode === 'orbit'
        ? 'Drag to orbit the camera; scroll to move it in and out'
        : mode === 'move'
        ? 'Drag center for X/Y; drag an axis for constrained movement'
        : mode === 'rotate'
          ? 'Drag a colored ring to rotate on that axis'
          : 'Drag to scale uniformly'}
      aria-label="{mode} 3D object on {axis} axis"
    >
      {#if mode === 'move'}
        <span
          class="axis-hit axis-hit-x"
          on:pointerenter={() => setHoverAxis('x')}
          on:pointerleave={() => setHoverAxis(null)}
          on:pointerdown={(event) => beginDrag(event, 'x')}
        ></span>
        <span class="axis axis-x" class:highlighted={hoverAxis === 'x' || drag?.axis === 'x'}></span>
        <span class="axis-tip axis-x-tip" class:highlighted={hoverAxis === 'x' || drag?.axis === 'x'}></span>
        <span
          class="axis-hit axis-hit-y"
          on:pointerenter={() => setHoverAxis('y')}
          on:pointerleave={() => setHoverAxis(null)}
          on:pointerdown={(event) => beginDrag(event, 'y')}
        ></span>
        <span class="axis axis-y" class:highlighted={hoverAxis === 'y' || drag?.axis === 'y'}></span>
        <span class="axis-tip axis-y-tip" class:highlighted={hoverAxis === 'y' || drag?.axis === 'y'}></span>
        {#if !isSvg}
        <span
          class="axis-hit axis-hit-z"
          on:pointerenter={() => setHoverAxis('z')}
          on:pointerleave={() => setHoverAxis(null)}
          on:pointerdown={(event) => beginDrag(event, 'z')}
        ></span>
        <span class="axis axis-z" class:highlighted={hoverAxis === 'z' || drag?.axis === 'z'}></span>
        <span class="axis-tip axis-z-tip" class:highlighted={hoverAxis === 'z' || drag?.axis === 'z'}></span>
        {/if}
        <span
          class="axis-origin"
          class:highlighted={hoverAxis === 'free' || drag?.axis === 'free'}
          on:pointerenter={() => setHoverAxis('free')}
          on:pointerleave={() => setHoverAxis(null)}
          on:pointerdown={(event) => beginDrag(event, 'free')}
        ></span>
      {:else if mode === 'rotate'}
        <span
          class="rotate-ring rotate-ring-z"
          class:highlighted={hoverAxis === 'z' || drag?.axis === 'z'}
          on:pointerenter={() => setHoverAxis('z')}
          on:pointerleave={() => setHoverAxis(null)}
          on:pointerdown={(event) => beginDrag(event, 'z')}
        ></span>
        <span
          class="rotate-ring rotate-ring-x"
          class:highlighted={hoverAxis === 'x' || drag?.axis === 'x'}
          on:pointerenter={() => setHoverAxis('x')}
          on:pointerleave={() => setHoverAxis(null)}
          on:pointerdown={(event) => beginDrag(event, 'x')}
        ></span>
        <span
          class="rotate-ring rotate-ring-y"
          class:highlighted={hoverAxis === 'y' || drag?.axis === 'y'}
          on:pointerenter={() => setHoverAxis('y')}
          on:pointerleave={() => setHoverAxis(null)}
          on:pointerdown={(event) => beginDrag(event, 'y')}
        ></span>
        <span class="axis-origin"></span>
      {:else if mode === 'orbit'}
        <span class="orbit-ring" class:highlighted={!!drag}></span>
        <span class="axis-origin"></span>
      {:else}
        <span class="scale-line"></span>
        <span
          class="scale-box"
          class:highlighted={hoverAxis === 'free' || drag?.axis === 'free'}
          on:pointerenter={() => setHoverAxis('free')}
          on:pointerleave={() => setHoverAxis(null)}
          on:pointerdown={(event) => beginDrag(event, 'free')}
        ></span>
        <span class="axis-origin"></span>
      {/if}
    </div>
  </div>
{/if}

<style>
  .object-gizmo {
    --gizmo-scale: 1;
    position: absolute;
    width: 1px;
    height: 1px;
    z-index: 8;
    pointer-events: none;
    transform: translate(-50%, -50%);
    font-family: var(--ga-font-ui, system-ui, sans-serif);
  }

  .stage-strip {
    position: absolute;
    right: 34px;
    top: -109px;
    display: flex;
    gap: 3px;
    padding: 3px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: color-mix(in srgb, var(--ga-panel, #100f0d) 94%, transparent);
    box-shadow: 0 5px 18px rgba(0, 0, 0, 0.45);
    pointer-events: auto;
    z-index: 25;
    white-space: nowrap;
  }

  .stage-dropdown {
    position: relative;
  }

  .stage-dd-trigger {
    height: var(--ga-control-h-sm, 24px);
    max-width: 170px;
    padding: 0 6px 0 8px;
    border: 1px solid transparent;
    border-radius: calc(var(--ga-r-hard, 5px) - 1px);
    color: var(--ga-ink-1);
    background: transparent;
    font: inherit;
    font-size: var(--ga-text-meta, 11px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .stage-dd-trigger:hover {
    color: var(--ga-ink-0);
    border-color: var(--ga-line-3);
  }

  .stage-dd-trigger.active {
    color: var(--ga-selection-ink);
    border-color: var(--ga-selection-line);
    background: var(--ga-selection-bg);
  }

  .stage-caret {
    font-size: 10px;
    opacity: 0.75;
    padding: 0 2px;
    line-height: 1;
  }

  .stage-menu {
    position: absolute;
    right: 0;
    bottom: calc(100% + 6px);
    min-width: 172px;
    max-width: 240px;
    max-height: 220px;
    overflow-y: auto;
    padding: 3px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 6px);
    background: color-mix(in srgb, var(--ga-panel, #100f0d) 98%, transparent);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6);
    display: flex;
    flex-direction: column;
    gap: 2px;
    z-index: 30;
  }

  .stage-menu button {
    width: 100%;
    height: 26px;
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: calc(var(--ga-r-hard, 5px) - 1px);
    color: var(--ga-ink-1);
    background: transparent;
    font: inherit;
    font-size: var(--ga-text-meta, 11px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: left;
  }

  .stage-menu button:hover {
    color: var(--ga-ink-0);
    background: rgba(255, 255, 255, 0.06);
  }

  .stage-menu button.active {
    color: var(--ga-selection-ink);
    border-color: var(--ga-selection-line);
    background: var(--ga-selection-bg);
  }

  .stage-menu button.dim {
    opacity: 0.5;
  }

  .stage-idx {
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: var(--ga-text-micro, 9px);
    opacity: 0.75;
    flex: 0 0 auto;
  }

  .stage-name {
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }

  .light-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: 0 0 auto;
    box-shadow: 0 0 6px currentColor;
  }

  .mode-strip {
    position: absolute;
    right: 34px;
    top: -72px;
    display: flex;
    gap: 2px;
    padding: 3px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: color-mix(in srgb, var(--ga-panel, #100f0d) 94%, transparent);
    box-shadow: 0 5px 18px rgba(0, 0, 0, 0.45);
    pointer-events: auto;
    z-index: 20;
    white-space: nowrap;
  }

  .mode-strip button {
    min-width: 68px;
    height: var(--ga-control-h, 26px);
    padding: 0 7px;
    border: 1px solid transparent;
    border-radius: calc(var(--ga-r-hard, 5px) - 1px);
    color: var(--ga-ink-1);
    background: transparent;
    font: inherit;
    font-size: var(--ga-text-meta, 11px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
  }

  .mode-strip button:hover {
    color: var(--ga-ink-0);
    border-color: var(--ga-line-3);
  }

  .mode-strip button.active {
    color: var(--ga-selection-ink);
    border-color: var(--ga-selection-line);
    background: var(--ga-selection-bg);
  }

  .tool-icon {
    width: 13px;
    color: currentColor;
    font-size: 14px;
    line-height: 1;
  }

  .move-icon {
    font-size: 16px;
  }

  kbd {
    color: var(--ga-ink-2);
    font-family: var(--ga-font-mono, ui-monospace, monospace);
    font-size: var(--ga-text-micro, 9px);
  }

  .active kbd {
    color: var(--ga-selection-ink);
  }

  .rotation-strip {
    position: absolute;
    right: 34px;
    top: -35px;
    z-index: 20;
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border: 1px solid var(--ga-line-2);
    border-radius: var(--ga-r-hard, 5px);
    background: color-mix(in srgb, var(--ga-panel, #100f0d) 96%, transparent);
    box-shadow: 0 5px 18px rgba(0, 0, 0, 0.45);
    pointer-events: auto;
    white-space: nowrap;
  }

  .rotation-hint {
    padding: 0 4px;
    color: var(--ga-ink-2);
    font-size: var(--ga-text-eyebrow, 10px);
  }

  .rotation-strip button {
    height: var(--ga-control-h-sm, 22px);
    padding: 0 7px;
    border: 1px solid var(--ga-line-2);
    border-radius: calc(var(--ga-r-hard, 5px) - 1px);
    color: var(--ga-ink-1);
    background: var(--ga-card);
    font: inherit;
    font-size: var(--ga-text-meta, 11px);
    font-weight: var(--ga-weight-control, 600);
    cursor: pointer;
  }

  .rotation-strip button:hover {
    color: var(--ga-ink-0);
    border-color: var(--ga-line-3);
  }

  .rotation-strip .flip-upright {
    color: var(--ga-ink-0);
  }

  .drag-surface {
    position: absolute;
    left: -48px;
    top: -48px;
    width: 96px;
    height: 96px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    pointer-events: auto;
    cursor: grab;
    transform: scale(var(--gizmo-scale));
    touch-action: none;
    z-index: 1;
  }

  .dragging .drag-surface {
    cursor: grabbing;
  }

  .axis {
    position: absolute;
    left: 48px;
    top: 46px;
    height: 4px;
    transform-origin: 0 50%;
    border-radius: 2px;
  }

  .axis-hit {
    position: absolute;
    left: 43px;
    top: 39px;
    width: 52px;
    height: 18px;
    z-index: 3;
    cursor: grab;
    transform-origin: 5px 50%;
    pointer-events: auto;
  }

  .axis-hit-y {
    transform: rotate(-90deg);
  }

  .axis-hit-z {
    transform: rotate(42deg);
  }

  .axis-x {
    width: 40px;
    background: #ff5f57;
  }

  .axis-y {
    width: 40px;
    background: #45d483;
    transform: rotate(-90deg);
  }

  .axis-z {
    width: 35px;
    background: var(--ga-blue-400);
    transform: rotate(42deg);
  }

  .axis-tip {
    position: absolute;
    width: 0;
    height: 0;
  }

  .axis-x-tip {
    left: 86px;
    top: 42px;
    border-left: 9px solid #ff5f57;
    border-top: 6px solid transparent;
    border-bottom: 6px solid transparent;
  }

  .axis-y-tip {
    left: 42px;
    top: 1px;
    border-bottom: 9px solid #45d483;
    border-left: 6px solid transparent;
    border-right: 6px solid transparent;
  }

  .axis-z-tip {
    left: 72px;
    top: 69px;
    border-left: 9px solid var(--ga-blue-400);
    border-top: 6px solid transparent;
    border-bottom: 6px solid transparent;
    transform: rotate(42deg);
  }

  .axis.highlighted {
    background: #fff66b;
    box-shadow: 0 0 9px rgba(255, 246, 107, 0.95);
  }

  .axis-x-tip.highlighted {
    border-left-color: #fff66b;
    filter: drop-shadow(0 0 5px rgba(255, 246, 107, 0.95));
  }

  .axis-y-tip.highlighted {
    border-bottom-color: #fff66b;
    filter: drop-shadow(0 0 5px rgba(255, 246, 107, 0.95));
  }

  .axis-z-tip.highlighted {
    border-left-color: #fff66b;
    filter: drop-shadow(0 0 5px rgba(255, 246, 107, 0.95));
  }

  .axis-origin {
    position: absolute;
    left: 41px;
    top: 41px;
    width: 14px;
    height: 14px;
    border: 2px solid var(--ga-blue-300);
    background: #0b1118;
    box-sizing: border-box;
    z-index: 4;
    pointer-events: auto;
    cursor: move;
  }

  .axis-origin.highlighted {
    border-color: #fff66b;
    box-shadow: 0 0 10px rgba(255, 246, 107, 0.9);
  }

  .rotate-ring {
    position: absolute;
    left: 12px;
    top: 12px;
    width: 72px;
    height: 72px;
    box-sizing: border-box;
    border: 3px solid;
    border-radius: 50%;
    pointer-events: auto;
    cursor: grab;
  }

  .rotate-ring-z {
    border-color: var(--ga-blue-400);
    box-shadow: 0 0 7px var(--ga-blue-a28);
  }

  .rotate-ring-x {
    border-color: #ff5f57;
    transform: scaleY(0.36);
  }

  .rotate-ring-y {
    border-color: #45d483;
    transform: scaleX(0.36);
  }

  .rotate-ring.highlighted {
    border-color: #fff66b;
    box-shadow: 0 0 11px rgba(255, 246, 107, 0.95);
  }

  .orbit-ring {
    position: absolute;
    inset: 14px;
    border: 2px dashed #6bc7ff;
    border-radius: 50%;
    pointer-events: none;
  }

  .orbit-ring.highlighted {
    border-color: #fff66b;
    box-shadow: 0 0 11px rgba(255, 246, 107, 0.95);
  }

  .scale-line {
    position: absolute;
    left: 47px;
    top: 47px;
    width: 42px;
    height: 3px;
    background: var(--ga-blue-300);
    transform: rotate(-45deg);
    transform-origin: 0 50%;
  }

  .scale-box {
    position: absolute;
    left: 72px;
    top: 10px;
    width: 14px;
    height: 14px;
    border: 3px solid var(--ga-blue-300);
    background: #0b1118;
    box-sizing: border-box;
  }

  .scale-box.highlighted {
    border-color: #fff66b;
    box-shadow: 0 0 10px rgba(255, 246, 107, 0.95);
  }
</style>
