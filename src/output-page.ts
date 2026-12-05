/**
 * The legacy output page (output.html): polls this machine's frame server
 * and draws each frame. Kept out of the page itself so its
 * Content-Security-Policy needs no inline script.
 */
// @ts-nocheck -- moved verbatim from output.html's inline script.
export {};

const debugEl = document.getElementById('debug-info');
function debug(msg) {
  debugEl.textContent = msg;
  console.log('[Output]', msg);
}

const canvas = document.getElementById('output-canvas');
const ctx = canvas.getContext('2d', { alpha: false });
let rotation = 0;
let polling = true;
let frameCount = 0;
let lastFrameTime = 0;
let fps = 0;

// Use a regular canvas element for the offscreen buffer
let offscreenCanvas = null;
let offscreenCtx = null;

// Resize canvas to window
function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  debug(`Canvas resized: ${canvas.width}x${canvas.height}`);
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

// Hide hint after 4 seconds
setTimeout(() => {
  document.getElementById('fullscreen-hint').classList.add('hidden');
}, 4000);

// Hide debug after 10 seconds
setTimeout(() => {
  debugEl.style.display = 'none';
}, 10000);

// Poll the HTTP endpoint for frames
async function pollFrame() {
  if (!polling) return;

  try {
    const response = await fetch('http://localhost:9002/output/frame');
    if (response.status === 200) {
      const width = parseInt(response.headers.get('X-Frame-Width') || '1920', 10);
      const height = parseInt(response.headers.get('X-Frame-Height') || '1080', 10);
      const buffer = await response.arrayBuffer();

      if (buffer.byteLength === width * height * 4) {
        const imageData = new ImageData(
          new Uint8ClampedArray(buffer),
          width,
          height
        );

        if (!offscreenCanvas || offscreenCanvas.width !== width || offscreenCanvas.height !== height) {
          offscreenCanvas = document.createElement('canvas');
          offscreenCanvas.width = width;
          offscreenCanvas.height = height;
          offscreenCtx = offscreenCanvas.getContext('2d');
        }
        offscreenCtx.putImageData(imageData, 0, 0);

        ctx.save();
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const cx = canvas.width / 2;
        const cy = canvas.height / 2;
        ctx.translate(cx, cy);
        ctx.rotate((rotation * Math.PI) / 180);

        let dw = canvas.width;
        let dh = canvas.height;
        if (rotation === 90 || rotation === 270) {
          dw = canvas.height;
          dh = canvas.width;
        }

        ctx.drawImage(offscreenCanvas, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();

        frameCount++;
        const now = performance.now();
        if (now - lastFrameTime > 1000) {
          fps = Math.round(frameCount * 1000 / (now - lastFrameTime));
          frameCount = 0;
          lastFrameTime = now;
        }
        debug(`${width}x${height} @ ${fps} fps | rot: ${rotation}`);
      }
    } else if (response.status === 204) {
      debug('Waiting for frames...');
    }
  } catch (err) {
    debug('Connection error: ' + err.message);
  }

  if (polling) {
    requestAnimationFrame(pollFrame);
  }
}

debug('Starting frame polling...');
pollFrame();

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.key === 'F11') {
    e.preventDefault();
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  }
  if (e.key === 'Escape' && document.fullscreenElement) {
    document.exitFullscreen();
  }
  if (e.key === 'r' || e.key === 'R') {
    rotation = (rotation + 90) % 360;
    debug(`Rotation: ${rotation} degrees`);
  }
});

// Double-click for fullscreen
document.body.addEventListener('dblclick', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen();
});

window.addEventListener('beforeunload', () => {
  polling = false;
});
