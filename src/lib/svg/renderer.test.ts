import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createDefaultSVGContent, type SVGContent } from '../types';
import { SVGLayerRenderer } from './renderer';

/*
 * The browser preview's SVG renderer, without a GPU: parsing, scene building
 * and animation touch no WebGL calls, so a stub renderer is enough.
 */
const W = 1000, H = 500;
const make = () => new SVGLayerRenderer(W, H, {} as unknown as THREE.WebGLRenderer) as any;
const content = (patch: Partial<SVGContent> = {}): SVGContent => ({ ...createDefaultSVGContent(), renderMode: 'flat', ...patch });
const svg = (body: string) => `<svg viewBox="0 0 100 100">${body}</svg>`;

describe('SVG preview renderer: geometry', () => {
  it('draws an arc as a curve (it was a straight line)', () => {
    const r = make();
    r.parseSVG(svg('<path d="M10 50 A40 40 0 0 1 90 50 Z"/>'));
    const pts: THREE.Vector3[] = r.polygons[0].points;
    // Fitted, the half disc is 80x40 user units: the chord is the bottom edge
    // and the arc's top sits 40 units above it. A straight-line arc would
    // leave a zero-height shape.
    const ys = pts.map((p) => p.y);
    const height = Math.max(...ys) - Math.min(...ys);
    const xs = pts.map((p) => p.x);
    const width = Math.max(...xs) - Math.min(...xs);
    expect(height / width).toBeCloseTo(0.5, 1);
    expect(pts.length).toBeGreaterThan(8);
  });

  it('keeps the hole of an O instead of bridging it', () => {
    const r = make();
    r.parseSVG(svg('<path d="M0 0 H100 V100 H0 Z M25 25 V75 H75 V25 Z"/>'));
    expect(r.polygons).toHaveLength(1);
    expect(r.polygons[0].holes).toHaveLength(1);
    r.buildScene(content({ fillMode: 'solid' }));
    // The fill's triangles cover the ring but not the centre.
    const fill = r.liquidFills[0] as THREE.Mesh;
    const pos = fill.geometry.getAttribute('position');
    const index = fill.geometry.getIndex()!;
    const centre = new THREE.Vector3(0, 0, 0);
    const tri = new THREE.Triangle();
    let covered = false;
    for (let i = 0; i < index.count; i += 3) {
      tri.set(
        new THREE.Vector3().fromBufferAttribute(pos, index.getX(i)),
        new THREE.Vector3().fromBufferAttribute(pos, index.getX(i + 1)),
        new THREE.Vector3().fromBufferAttribute(pos, index.getX(i + 2)),
      );
      if (tri.containsPoint(centre)) covered = true;
    }
    expect(covered).toBe(false);
    // Two outlines: outside and the hole's edge.
    expect(r.outlines).toHaveLength(2);
  });

  it('applies group transforms and <use>', () => {
    const r = make();
    r.parseSVG(svg('<defs><rect id="a" width="10" height="10"/></defs><g transform="translate(50 0)"><use href="#a"/></g><rect width="10" height="10"/>'));
    expect(r.polygons).toHaveLength(2);
  });

  it('frames the artwork like the native layer: its box at 78% of the output', () => {
    const r = make();
    r.parseSVG(svg('<rect x="20" y="40" width="40" height="20"/>'));
    const xs = r.polygons[0].points.map((p: THREE.Vector3) => p.x);
    const ys = r.polygons[0].points.map((p: THREE.Vector3) => p.y);
    // 40x20 art in 1000x500: limited by width → 780 px wide, centred.
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(780, 3);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(390, 3);
    expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(0, 6);
  });

  it('drops a full-bleed background plate from the generated modes', () => {
    const r = make();
    r.parseSVG(svg('<rect width="100" height="100" fill="#000"/><circle cx="50" cy="50" r="10"/>'));
    expect(r.polygons).toHaveLength(1);
  });

  it('draws an open polyline without a closing edge or a fill', () => {
    const r = make();
    r.parseSVG(svg('<polyline fill="none" stroke="#fff" points="0,0 50,50 100,0"/>'));
    expect(r.polygons[0].closed).toBe(false);
    expect(r.polygons[0].edges).toHaveLength(2);
    r.buildScene(content());
    expect(r.liquidFills).toHaveLength(0);
  });
});

describe('SVG preview renderer: modes and live settings', () => {
  it('Original SVG mode draws only the authored picture', () => {
    const r = make();
    r.parseSVG(svg('<circle cx="50" cy="50" r="20"/><rect width="10" height="10"/>'));
    r.buildScene(content({ renderMode: 'source', glowEnabled: true, particlesEnabled: true }));
    expect(r.mainGroup.children).toHaveLength(1);
    expect(r.mainGroup.children[0].userData.sourcePlane).toBe(true);
  });

  it('a missing render mode is Original SVG, as in the native layer', () => {
    const r = make();
    r.parseSVG(svg('<circle cx="50" cy="50" r="20"/>'));
    const c = content();
    delete (c as Partial<SVGContent>).renderMode;
    r.buildScene(c);
    expect(r.sourcePlane).not.toBeNull();
  });

  it('follows the field-of-view slider live', () => {
    const r = make();
    r.parseSVG(svg('<circle cx="50" cy="50" r="20"/>'));
    const c = content({ renderMode: 'extrude', cameraFov: 70 });
    r.buildScene(c);
    r.animate(1 / 60, c);
    expect(r.perspCamera.fov).toBe(70);
    r.animate(1 / 60, { ...c, cameraFov: 200 });
    expect(r.perspCamera.fov).toBe(90);
  });

  it('updates material sliders without a rebuild', () => {
    const r = make();
    r.parseSVG(svg('<circle cx="50" cy="50" r="20"/>'));
    const c = content({ renderMode: 'extrude', materialPreset: 'chrome', materialRoughness: 0.1, materialMetalness: 1 });
    r.buildScene(c);
    const mesh = r.extrudeMeshes[0] as THREE.Mesh;
    r.animate(1 / 60, { ...c, materialRoughness: 0.7, materialMetalness: 0.3 });
    expect(r.extrudeMeshes[0]).toBe(mesh);
    const mat = mesh.material as THREE.MeshPhysicalMaterial;
    expect(mat.roughness).toBeCloseTo(0.7);
    expect(mat.metalness).toBeCloseTo(0.3);
  });

  it('extrudes the O with its hole', () => {
    const r = make();
    r.parseSVG(svg('<path d="M0 0 H100 V100 H0 Z M25 25 V75 H75 V25 Z"/>'));
    r.buildScene(content({ renderMode: 'extrude' }));
    const geo = (r.extrudeMeshes[0] as THREE.Mesh).geometry as THREE.ExtrudeGeometry;
    expect(geo.parameters.shapes).toBeDefined();
    const shape = (Array.isArray(geo.parameters.shapes) ? geo.parameters.shapes[0] : geo.parameters.shapes) as THREE.Shape;
    expect(shape.holes).toHaveLength(1);
  });

  it('turns the picture by the manual angles in flat mode too, through the perspective camera', () => {
    const r = make();
    r.parseSVG(svg('<circle cx="50" cy="50" r="20"/>'));
    const c = content({ renderMode: 'flat', rotateY: 30, rotateSpeedY: 3 });
    r.buildScene(c);
    r.animate(0.5, c);
    expect(r.mainGroup.rotation.y).toBeCloseTo(Math.PI / 6);
    expect(r.usePerspective).toBe(true);
    r.animate(0.5, { ...c, rotateY: 0 });
    expect(r.usePerspective).toBe(false);
  });

  it('spins by accumulating, so changing the speed never jumps the angle', () => {
    const r = make();
    r.parseSVG(svg('<circle cx="50" cy="50" r="20"/>'));
    const c = content({ renderMode: 'extrude', rotateY: 0, rotateSpeedY: 1 });
    r.buildScene(c);
    for (let i = 0; i < 60; i++) r.animate(1 / 60, c);
    const before = r.mainGroup.rotation.y;
    r.animate(1 / 60, { ...c, rotateSpeedY: 5 });
    expect(Math.abs(r.mainGroup.rotation.y - before)).toBeLessThan(0.1);
  });

  it('breathes once a second at breatheSpeed 1, like the native layer', () => {
    const r = make();
    r.parseSVG(svg('<circle cx="50" cy="50" r="20"/>'));
    const c = content({ breatheEnabled: true, breatheSpeed: 1, breatheAmount: 0.1 });
    r.buildScene(c);
    r.animate(0.25, c);
    expect(r.mainGroup.scale.x).toBeCloseTo(1.1, 3);
  });

  it('beats the fill brightness when Heartbeat is on (it did nothing)', () => {
    const r = make();
    r.parseSVG(svg('<circle cx="50" cy="50" r="20"/>'));
    const c = content({ heartbeatEnabled: true, heartbeatSpeed: 1, heartbeatIntensity: 0.5 });
    r.buildScene(c);
    r.animate(0.25, c); // sin peaks a quarter beat in
    const fill = r.liquidFills[0].material as THREE.ShaderMaterial;
    expect(fill.uniforms.uHeartbeat.value).toBeCloseTo(0.5, 3);
    expect(fill.fragmentShader).toContain('1.0 + uHeartbeat');
  });

  it('the 3D camera keeps left on the left and top on top (it mirrored X)', () => {
    const r = make();
    const cam = r.perspCamera as THREE.PerspectiveCamera;
    cam.updateMatrixWorld();
    // Scene is Y-down: (+x, +y) is right and below the centre.
    const p = new THREE.Vector3(100, 100, 0).project(cam);
    expect(p.x).toBeGreaterThan(0);
    expect(p.y).toBeLessThan(0); // NDC y is up, so below the centre is negative
    // Same as the flat (ortho) camera.
    const o = new THREE.Vector3(100, 100, 0).project(r.camera);
    expect(Math.sign(o.x)).toBe(Math.sign(p.x));
    expect(Math.sign(o.y)).toBe(Math.sign(p.y));
  });

  it('renders on a transparent background', () => {
    const r = make();
    expect(r.scene.background).toBeNull();
  });
});
