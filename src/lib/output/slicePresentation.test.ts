import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

// Exercise the actual Electron IPC handler, including transport selection,
// without opening windows on the test runner.
const main = readFileSync('electron/main.js', 'utf8');
const probe = main.slice(main.indexOf('async function probeSliceNativeAvailable()'), main.indexOf('/** Parent a native presentation layer'));
const slices = readFileSync('electron/ipc/slices.cjs', 'utf8');
const handler = slices.slice(slices.indexOf('  function sliceTargetDisplay('), slices.indexOf("  ipcMain.handle('output_close_slice_window'"));

type Harness = {available?: boolean; attach?: boolean; setter?: boolean; probes?: Array<object|null>};

function harness(platform: 'win32'|'darwin', {available = true, attach = true, setter = true, probes}: Harness = {}) {
  const handlers: Record<string, any> = {};
  const windows: any[] = [];
  const addon = {monitorAttach: vi.fn(), ...(setter ? {
    [platform === 'win32' ? 'monitorSetSharedTexture' : 'monitorSetIOSurface']: vi.fn(),
  } : {})};
  // `probes`: the core's answers in turn; null is a probe it did not answer in time.
  const broker = {coreInstance: 1, invoke: vi.fn(async()=>(probes
    ? probes.shift() ?? null
    : {available,platform:platform==='win32'?'dxgi':'iosurface',slices:[]}))};
  const attachLayer = vi.fn(()=>attach);
  const showOnDisplayFullscreen = vi.fn();
  const enterSliceFullscreen = vi.fn();
  const sliceWindows = new Map();
  class Window {
    webContents = {once:vi.fn()};
    setMenuBarVisibility = vi.fn();
    loadFile = vi.fn();
    loadURL = vi.fn();
    destroy = vi.fn();
    on = vi.fn();
    constructor(public options: any) { windows.push(this); }
  }
  runInNewContext(probe + handler, {
    isMac:platform==='darwin',isWin:platform==='win32',nativePreviewAddon:addon,
    loadNativePreviewAddon:()=>addon,nativeRendererBroker:broker,closeOutputOnEscape:()=>{},
    ipcMain:{handle:(name:string,fn:any)=>{handlers[name]=fn;}},
    sliceNativePending:new Set(),sliceNativeAttached:new Set(),sliceWindows,
    BrowserWindow:Window,screen:{getAllDisplays:()=>[{id:5,bounds:{x:1920,y:0,width:1080,height:1920}},{id:6,bounds:{x:3000,y:0,width:1920,height:1080}}]},
    process:{platform,env:{}},app:{isPackaged:true},path:{join:(...s:string[])=>s.join('/')},__dirname:'/app/electron',
    attachSliceNativeLayer:attachLayer,enterSliceFullscreen,showOnDisplayFullscreen,detachSliceNativeLayer:vi.fn(),console,
    refreshSliceNativeLayerRects:vi.fn(),
    useRendererDevServer:()=>false,rendererIndexHtml:()=>'/app/dist/index.html',
  });
  const openScreen = (sliceId: string, displayId: unknown = 5) => handlers.output_open_slice_window(null,{sliceId,displayId});
  const openScreens = (screens: unknown) => handlers.output_open_screens(null,{screens});
  return {openScreen,openScreens,windows,attachLayer,sliceWindows,broker,showOnDisplayFullscreen,enterSliceFullscreen};
}

async function open(platform: 'win32'|'darwin', available = true, attach = true, setter = true) {
  const h = harness(platform, {available, attach, setter});
  const result = await h.openScreen('left');
  return {result, ...h};
}

describe('native Screen output window routing',()=>{
  it.each(['win32','darwin'] as const)('opens %s on the native calibrated texture before the first slice frame',async platform=>{
    const {result,windows,attachLayer,sliceWindows}=await open(platform);
    expect(result.ok).toBe(true);
    // The core draws the Screen: the window loads the static host page, not
    // the app (no renderer, no state or audio sync, no WebGL).
    expect(windows[0].loadFile).toHaveBeenCalledWith('/app/electron/slice-host.html',{query:{sliceId:'left'}});
    expect(windows[0].loadURL).not.toHaveBeenCalled();
    expect(windows[0].options.webPreferences.webgl).toBe(false);
    expect(windows[0].options).toMatchObject({transparent:true,width:1080,height:1920,x:1920});
    expect(attachLayer).toHaveBeenCalledWith('left',windows[0]);
    expect(sliceWindows.get('left')).toBe(windows[0]);
    // macOS: a borderless projector placed over the menu-bar strip (not
    // simple fullscreen, which hides the menu bar and Dock app-wide).
    // Windows: built hidden and not fullscreen, then placed on its display
    // and shown fullscreen there.
    expect(windows[0].options).toMatchObject(platform==='darwin'
      ? {frame:false,fullscreen:false,enableLargerThanScreen:true,show:true}
      : {frame:false,fullscreen:false,enableLargerThanScreen:false,show:false});
    expect(windows[0].options.simpleFullscreen).toBeUndefined();
  });
  it('places a Windows Screen on its display before it goes fullscreen', async()=>{
    const {windows,showOnDisplayFullscreen,enterSliceFullscreen,attachLayer}=await open('win32');
    expect(showOnDisplayFullscreen).toHaveBeenCalledWith(windows[0],expect.objectContaining({id:5}));
    expect(enterSliceFullscreen).not.toHaveBeenCalled();
    // Shown fullscreen first, so the presenter is sized to the final window.
    expect(showOnDisplayFullscreen.mock.invocationCallOrder[0]).toBeLessThan(attachLayer.mock.invocationCallOrder[0]!);
  });
  it('does not silently open an uncalibrated fallback when the core is unavailable',async()=>{
    const {result,windows}=await open('win32',false);
    expect(result.ok).toBe(false);
    expect(windows).toHaveLength(0);
  });
  it('keeps the core\'s last answer when a busy core misses the probe',async()=>{
    const answer = {available:true,platform:'dxgi',slices:[]};
    const h = harness('win32',{probes:[answer,null,null]});
    expect((await h.openScreen('left')).ok).toBe(true);
    // A software adapter draws a frame every second or two and answers late.
    expect((await h.openScreen('right')).ok).toBe(true);
    expect(h.windows[1].options.transparent).toBe(true);
    // A restarted core has not answered yet: its predecessor's answer does not count.
    h.broker.coreInstance = 2;
    expect((await h.openScreen('centre')).ok).toBe(false);
    expect(h.windows).toHaveLength(2);
  });
  it('does not take an unanswered probe for a yes',async()=>{
    const h = harness('win32',{probes:[null]});
    expect((await h.openScreen('left')).ok).toBe(false);
    expect(h.windows).toHaveLength(0);
  });
  it('requires the Windows named-texture setter, not just monitorAttach',async()=>{
    const {result,windows}=await open('win32',true,true,false);
    expect(result.ok).toBe(false);
    expect(windows).toHaveLength(0);
  });
  it('closes a failed presenter window without loading the fallback renderer',async()=>{
    const {result,windows,sliceWindows}=await open('win32',true,false);
    expect(result.ok).toBe(false);
    expect(windows[0].destroy).toHaveBeenCalled();
    expect(windows[0].loadFile).not.toHaveBeenCalled();
    expect(sliceWindows.size).toBe(0);
  });
});

describe('Screen display resolution and batch open', () => {
  it('refuses a Screen whose display is not connected instead of covering the primary display', async () => {
    const h = harness('darwin');
    const result = await h.openScreen('left', 99);
    expect(result).toMatchObject({ ok: false, error: 'Display not connected' });
    expect(h.windows).toHaveLength(0);
    // Not even the core is asked: nothing would open.
    expect(h.broker.invoke).not.toHaveBeenCalled();
    expect((await h.openScreen('left', null)).ok).toBe(false);
    expect(h.windows).toHaveLength(0);
  });

  it('opens every Screen of a batch with one core probe', async () => {
    const h = harness('win32');
    const reply = await h.openScreens([
      { sliceId: 'left', displayId: 5 },
      { sliceId: 'right', displayId: 6 },
      { sliceId: 'left', displayId: 6 },
      { sliceId: 'gone', displayId: 42 },
    ]);
    expect(h.broker.invoke).toHaveBeenCalledTimes(1);
    expect(reply.ok).toBe(false);
    expect(reply.results.map((r: any) => [r.sliceId, r.ok])).toEqual([['left', true], ['right', true], ['gone', false]]);
    expect(reply.results[2].error).toBe('Display not connected');
    expect(h.windows.map(w => w.options.x)).toEqual([1920, 3000]);
    expect([...h.sliceWindows.keys()]).toEqual(['left', 'right']);
  });

  it('reports a batch the core cannot present without opening anything', async () => {
    const h = harness('darwin', { available: false });
    const reply = await h.openScreens([{ sliceId: 'left', displayId: 5 }, { sliceId: 'right', displayId: 6 }]);
    expect(reply.ok).toBe(false);
    expect(reply.results.every((r: any) => !r.ok)).toBe(true);
    expect(h.windows).toHaveLength(0);
  });

  it('answers an empty batch without asking the core', async () => {
    const h = harness('darwin');
    expect(await h.openScreens([])).toEqual({ ok: true, results: [] });
    expect(h.broker.invoke).not.toHaveBeenCalled();
  });
});

const place = main.slice(main.indexOf('function showOnDisplayFullscreen'), main.indexOf('function createOutputWindow'));

describe('showOnDisplayFullscreen', () => {
  function harness(landedIds: number[]) {
    const calls: string[] = [];
    const win = {
      isDestroyed: () => false,
      setBounds: vi.fn((b: any) => calls.push(`bounds:${b.x}`)),
      show: vi.fn(() => calls.push('show')),
      getBounds: () => ({ x: 0, y: 0, width: 1, height: 1 }),
    };
    const landed = [...landedIds];
    const context: Record<string, any> = {
      console: { warn() {}, log() {} },
      setOutputFullScreen: vi.fn((_w: unknown, on: boolean) => calls.push(`fullscreen:${on}`)),
      screen: { getDisplayMatching: () => ({ id: landed.shift() }) },
    };
    runInNewContext(place, context);
    return { win, calls, context };
  }
  const projector = { id: 5, bounds: { x: 1920, y: 0, width: 1080, height: 1920 } };

  it('moves the hidden window to its display, shows it, then goes fullscreen', () => {
    const h = harness([5]);
    h.context.showOnDisplayFullscreen(h.win, projector);
    expect(h.calls).toEqual(['bounds:1920', 'show', 'fullscreen:true']);
  });

  it('moves it again when it went fullscreen on another display', () => {
    const h = harness([1]);
    h.context.showOnDisplayFullscreen(h.win, projector);
    expect(h.calls).toEqual(['bounds:1920', 'show', 'fullscreen:true', 'fullscreen:false', 'bounds:1920', 'fullscreen:true']);
  });
});
