// Windows embedded native preview presenter.
//
// This is the DXGI twin of native_preview_addon.mm. The macOS version parents a
// CALayer into the Electron window and pumps an IOSurface into it; here we
// parent a child HWND into the Electron HWND and pump the render core's DXGI
// shared texture into a swapchain bound to that child.
//
// The core publishes its composite as a *named* D3D12 shared resource created
// with D3D12_HEAP_FLAG_SHARED and D3D12_RESOURCE_FLAG_ALLOW_SIMULTANEOUS_ACCESS
// (see create_output_export_target in native-renderer/src/main.rs). The name is
// process-scoped ("Local\\GhostArcadeNativeOutput-<pid>-<w>x<h>-<epoch>"), which
// is why we open by name rather than by HANDLE — the raw handle value the core
// reports is only valid inside the core process.
//
// Because the source is created with ALLOW_SIMULTANEOUS_ACCESS there is no keyed
// mutex to take; we read while the core writes. A torn preview frame is
// acceptable and self-corrects on the next present.
//
// The swapchain is sized to the *source* texture and created with
// DXGI_SCALING_STRETCH, so scaling to the on-screen preview rect is done by DXGI
// at present time. That keeps the present path a straight CopyResource with no
// shader pipeline of our own.

#include <napi.h>

#include <windows.h>
#include <d3d11_1.h>
#include <dxgi1_2.h>
#include <dxgi1_4.h>
#include <d3dcompiler.h>

#include <algorithm>
#include <cstdio>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <stdexcept>
#include "dxgi_readback.h"

#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "d3dcompiler.lib")

namespace {

// Overlay geometry, ported from native_preview_addon.mm's Metal shaders so the
// editor chrome looks identical on both platforms. Metal draws points as point
// sprites with [[point_coord]]; D3D11 has no point sprites, so each point is
// expanded to a quad on the CPU and `uv` stands in for point_coord.
struct OverlayVertex {
  float x, y;          // swapchain pixels
  float u, v;          // point_coord equivalent (0..1); (0.5,0.5) for lines
  float color[4];      // fill
  float border[4];     // border / glyph colour
  float style[4];      // x=size(px) y=border z=kind w=scale ; kind<0 => line
};

const char kOverlayHlsl[] = R"HLSL(
struct VSIn {
  float2 pos    : POSITION;
  float2 uv     : TEXCOORD0;
  float4 color  : COLOR0;
  float4 border : COLOR1;
  float4 style  : TEXCOORD1;
};
struct VSOut {
  float4 position : SV_Position;
  float2 uv       : TEXCOORD0;
  float4 color    : COLOR0;
  float4 border   : COLOR1;
  float4 style    : TEXCOORD1;
};
cbuffer Xf : register(b0) { float4 transform; };  // x,y = origin  z,w = scale

VSOut vs_main(VSIn v) {
  VSOut o;
  o.position = float4(transform.x + v.pos.x * transform.z,
                      transform.y - v.pos.y * transform.w, 0.0, 1.0);
  o.uv = v.uv; o.color = v.color; o.border = v.border; o.style = v.style;
  return o;
}

float segmentDistance(float2 p, float2 a, float2 b) {
  float2 pa = p - a; float2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
  return length(pa - ba * h);
}

// Fullscreen blit. The swapchain is sized to the on-screen preview rect, so the
// scale from composite resolution to preview size happens here in the sampler
// rather than via DXGI_SCALING_STRETCH — which the flip model does not honour,
// and which silently presented a 1:1 crop of the composite instead.
struct BlitOut { float4 pos : SV_Position; float2 uv : TEXCOORD0; };
BlitOut vs_blit(uint vid : SV_VertexID) {
  float2 p[3] = { float2(-1.0, -1.0), float2(3.0, -1.0), float2(-1.0, 3.0) };
  BlitOut o;
  o.pos = float4(p[vid], 0.0, 1.0);
  o.uv = float2((p[vid].x + 1.0) * 0.5, 1.0 - (p[vid].y + 1.0) * 0.5);
  return o;
}
Texture2D srcTex : register(t0);
SamplerState srcSmp : register(s0);
float4 ps_blit(BlitOut i) : SV_Target { return srcTex.Sample(srcSmp, i.uv); }

float4 ps_main(VSOut i) : SV_Target {
  int kind = int(i.style.z + 0.5);
  if (i.style.z < -0.5) return i.color;           // line segment

  float size   = i.style.x / max(i.style.w, 1.0);
  float border = i.style.y;
  float2 p = (i.uv - 0.5) * size;

  float coverage = 0.0;
  float borderMask = 0.0;
  if (kind == 2) {
    coverage = step(abs(p.y), 6.0);
    borderMask = coverage * max(step(4.0, abs(p.y)), step(size * 0.5 - 2.0, abs(p.x)));
  } else if (kind == 3) {
    coverage = step(abs(p.x), 6.0);
    borderMask = coverage * max(step(4.0, abs(p.x)), step(size * 0.5 - 2.0, abs(p.y)));
  } else {
    float radius = size * 0.5 - 1.0;
    float d = length(p);
    coverage = step(d, radius);
    borderMask = coverage * step(radius - border, d);
  }
  if (coverage < 0.5) discard;

  float4 result = lerp(i.color, i.border, borderMask);
  if (kind == 4) {
    float glyph = min(min(segmentDistance(p, float2(-8.0, 0.0), float2(8.0, 0.0)),
                          segmentDistance(p, float2(0.0, -8.0), float2(0.0, 8.0))),
                  min(min(segmentDistance(p, float2(-8.0, 0.0), float2(-5.0, -3.0)),
                          segmentDistance(p, float2(-8.0, 0.0), float2(-5.0, 3.0))),
                  min(min(segmentDistance(p, float2(8.0, 0.0), float2(5.0, -3.0)),
                          segmentDistance(p, float2(8.0, 0.0), float2(5.0, 3.0))),
                  min(min(segmentDistance(p, float2(0.0, -8.0), float2(-3.0, -5.0)),
                          segmentDistance(p, float2(0.0, -8.0), float2(3.0, -5.0))),
                  min(segmentDistance(p, float2(0.0, 8.0), float2(-3.0, 5.0)),
                      segmentDistance(p, float2(0.0, 8.0), float2(3.0, 5.0)))))));
    if (glyph < 1.15) result = i.border;
  } else if (kind == 5) {
    float ring = abs(length(p) - 6.0);
    bool arc = !(p.x > 2.0 && p.y < -4.5);
    float arrow = min(segmentDistance(p, float2(2.5, -6.0), float2(7.0, -6.0)),
                      segmentDistance(p, float2(7.0, -6.0), float2(7.0, -1.5)));
    if ((ring < 1.2 && arc) || arrow < 1.2) result = i.border;
  } else if (kind == 6) {
    float glyph = min(segmentDistance(p, float2(-6.0, 6.0), float2(6.0, -6.0)),
                  min(min(segmentDistance(p, float2(-6.0, 6.0), float2(-2.0, 6.0)),
                          segmentDistance(p, float2(-6.0, 6.0), float2(-6.0, 2.0))),
                  min(segmentDistance(p, float2(6.0, -6.0), float2(2.0, -6.0)),
                      segmentDistance(p, float2(6.0, -6.0), float2(6.0, -2.0)))));
    if (glyph < 1.1) result = i.border;
  }
  return result;
}
)HLSL";

const wchar_t* kWindowClass = L"GhostArcadeDxgiPreviewHost";

template <typename T>
void SafeRelease(T*& ptr) {
  if (ptr) {
    ptr->Release();
    ptr = nullptr;
  }
}

std::wstring Widen(const std::string& value) {
  if (value.empty()) return std::wstring();
  int needed = MultiByteToWideChar(CP_UTF8, 0, value.c_str(), (int)value.size(), nullptr, 0);
  std::wstring out(needed, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, value.c_str(), (int)value.size(), out.data(), needed);
  return out;
}

LRESULT CALLBACK PreviewWndProc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  // The child is a pure presentation surface: it must never paint a background
  // (that would flash white over the composite) and must never take focus away
  // from the Electron window that hosts the UI.
  switch (msg) {
    case WM_ERASEBKGND:
      return 1;
    case WM_NCHITTEST:
      // Mirror the macOS presenter's `hitTest: nil`: this surface must never
      // consume an editor interaction. Every pointer event belongs to the DOM
      // chrome (warp handles, custom-shape points, light-painting strokes,
      // line control points), exactly as on the Metal underlay.
      return HTTRANSPARENT;
    case WM_MOUSEACTIVATE:
      // Never take activation/focus away from the Electron window that owns the
      // UI, and eat the click so it is re-dispatched to what is behind us.
      return MA_NOACTIVATEANDEAT;
    default:
      break;
  }
  return DefWindowProcW(hwnd, msg, wparam, lparam);
}

void EnsureWindowClass() {
  static bool registered = false;
  if (registered) return;
  WNDCLASSEXW wc = {};
  wc.cbSize = sizeof(wc);
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = PreviewWndProc;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
  wc.hbrBackground = nullptr;
  wc.lpszClassName = kWindowClass;
  RegisterClassExW(&wc);
  registered = true;
}

struct Rect {
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;
  // Cover the host's whole client area, measured on every placement, instead
  // of a rect the caller measured once. A Screen fills its window; this keeps
  // it filled through resizes and DPI changes the caller never hears about.
  bool fillHost = false;
};

Rect RectFromObject(const Napi::Object& obj) {
  Rect rect;
  auto readInt = [&](const char* key, int fallback) -> int {
    if (!obj.Has(key)) return fallback;
    Napi::Value v = obj.Get(key);
    if (!v.IsNumber()) return fallback;
    double d = v.As<Napi::Number>().DoubleValue();
    return (int)(d + 0.5);
  };
  rect.x = readInt("x", 0);
  rect.y = readInt("y", 0);
  rect.width = readInt("width", 0);
  rect.height = readInt("height", 0);
  if (rect.width < 1) rect.width = 1;
  if (rect.height < 1) rect.height = 1;
  if (obj.Has("fillHost")) {
    Napi::Value v = obj.Get("fillHost");
    rect.fillHost = v.IsBoolean() && v.As<Napi::Boolean>().Value();
  }
  return rect;
}

// UI-thread-only window regions. The primary surface supplies the full app
// backdrop; auxiliary views occupy just their own rectangles. Cut those areas
// out of the backdrop so its periodic reposition cannot cover a deck view.
struct AuxiliaryRegion { HWND host; Rect rect; };
std::map<HWND, AuxiliaryRegion> g_auxiliaryRegions;
std::map<HWND, HWND> g_backdropWindows;
void RefreshBackdropRegion(HWND host) {
  auto backdrop = g_backdropWindows.find(host);
  if (backdrop == g_backdropWindows.end() || !IsWindow(backdrop->second)) return;
  RECT client{};
  if (!GetClientRect(host, &client)) return;
  HRGN region = CreateRectRgn(0, 0, client.right, client.bottom);
  for (const auto& entry : g_auxiliaryRegions) {
    if (entry.second.host != host) continue;
    const auto& rect = entry.second.rect;
    HRGN hole = CreateRectRgn(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height);
    CombineRgn(region, region, hole, RGN_DIFF);
    DeleteObject(hole);
  }
  HRGN previous = CreateRectRgn(0, 0, 0, 0);
  const bool unchanged = GetWindowRgn(backdrop->second, previous) != ERROR && EqualRgn(previous, region);
  DeleteObject(previous);
  if (unchanged || !SetWindowRgn(backdrop->second, region, TRUE)) DeleteObject(region);
  // On success Windows owns the region.
}

// True when only our own underlays sit between `host` and `behind` in the
// z-order. Any other visible window there, from another app or this one,
// shows through the editor's transparent pixels.
bool OnlyUnderlaysBetween(HWND host, HWND behind) {
  for (HWND h = GetWindow(host, GW_HWNDNEXT); h; h = GetWindow(h, GW_HWNDNEXT)) {
    if (h == behind) return true;
    if (!IsWindowVisible(h)) continue;
    wchar_t cls[64] = {};
    GetClassNameW(h, cls, 64);
    if (wcscmp(cls, kWindowClass) != 0) return false;
  }
  return false;
}

// The render core's adapter. The core creates its shared textures on the
// adapter it renders with (high-performance on a two-GPU laptop), and a texture
// opened by name only opens on that same adapter. A device made on the default
// adapter -- usually the integrated GPU -- failed every OpenSharedResourceByName
// while the editor saw a presenter that was "attached". JS publishes the
// core's LUID from the texture metadata; every surface makes its device there.
std::mutex g_adapterMutex;
bool g_adapterLuidSet = false;
LUID g_adapterLuid = {};
std::atomic<uint64_t> g_adapterGeneration{0};

bool ParseLuidHex(const std::string& hex, LUID* out) {
  // HighPart then LowPart, 8 hex digits each (format_adapter_luid in the core).
  if (hex.size() != 16) return false;
  unsigned long long value = 0;
  for (char c : hex) {
    int digit = -1;
    if (c >= '0' && c <= '9') digit = c - '0';
    else if (c >= 'a' && c <= 'f') digit = c - 'a' + 10;
    else if (c >= 'A' && c <= 'F') digit = c - 'A' + 10;
    if (digit < 0) return false;
    value = (value << 4) | (unsigned long long)digit;
  }
  out->HighPart = (LONG)(uint32_t)(value >> 32);
  out->LowPart = (DWORD)(value & 0xffffffffULL);
  return true;
}

bool SameLuid(const LUID& a, const LUID& b) {
  return a.HighPart == b.HighPart && a.LowPart == b.LowPart;
}

// The published LUID, if any, and the generation it belongs to.
bool PublishedAdapterLuid(LUID* luid, uint64_t* generation) {
  std::lock_guard<std::mutex> lock(g_adapterMutex);
  *generation = g_adapterGeneration.load();
  if (!g_adapterLuidSet) return false;
  *luid = g_adapterLuid;
  return true;
}

// AddRef'd adapter with this LUID, or nullptr when it is not present.
IDXGIAdapter* AdapterForLuid(const LUID& luid) {
  IDXGIFactory4* factory = nullptr;
  if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory4), (void**)&factory)) || !factory) return nullptr;
  IDXGIAdapter* adapter = nullptr;
  if (FAILED(factory->EnumAdapterByLuid(luid, __uuidof(IDXGIAdapter), (void**)&adapter))) adapter = nullptr;
  factory->Release();
  return adapter;
}

// The core's completed-frame count, published in shared memory by the core
// (native-renderer/src/core_frame_counter.rs): magic "GAFC", version, then a
// 64-bit count at offset 8. A presenter copies the core's texture only when
// the count has moved; without it a 144Hz panel copied and blitted the same
// 4K frame 144 times a second for a 60fps core.
std::mutex g_frameCounterMutex;
std::string g_frameCounterName;
HANDLE g_frameCounterMapping = nullptr;
const volatile uint8_t* g_frameCounterView = nullptr;
const uint32_t kFrameCounterMagic = 0x43464147;  // "GAFC", little-endian

void CloseFrameCounterLocked() {
  if (g_frameCounterView) UnmapViewOfFile((LPCVOID)g_frameCounterView);
  if (g_frameCounterMapping) CloseHandle(g_frameCounterMapping);
  g_frameCounterView = nullptr;
  g_frameCounterMapping = nullptr;
  g_frameCounterName.clear();
}

// 0 when there is no counter (an older core, or not published yet): then
// every vblank presents, as before.
uint64_t CoreFrameCounter() {
  std::lock_guard<std::mutex> lock(g_frameCounterMutex);
  if (!g_frameCounterView) return 0;
  if (*(const volatile uint32_t*)g_frameCounterView != kFrameCounterMagic) return 0;
  // An aligned 64-bit load is atomic on x64 and ARM64; the view is read-only,
  // so no interlocked operation (they write) may touch it.
  return (uint64_t)*(const volatile LONG64*)(g_frameCounterView + 8);
}

std::string HexOfHr(HRESULT hr) {
  char buf[32];
  sprintf_s(buf, "%08lX", (unsigned long)hr);
  return std::string(buf);
}

// GA_DXGI_PREVIEW_COPY=1 brings back the private sampling copy of the core's
// texture (one CopyResource per present) for diagnosis.
bool ForceSampleCopy() {
  static const bool force = [] {
    char value[8] = {};
    const DWORD len = GetEnvironmentVariableA("GA_DXGI_PREVIEW_COPY", value, sizeof(value));
    return len > 0 && len < sizeof(value) && value[0] == '1';
  }();
  return force;
}

// ── One D3D11 device for every surface ───────────────────────────────────
// Each surface (the editor backdrop, every Screen and deck monitor) used to
// make its own device on the core's adapter: nine and more devices, each
// opening the same shared textures again. Now they share one per adapter.
// The immediate context is not thread-safe and its pipeline state is shared,
// so every sequence that records on it holds contextMutex. Presents use
// DXGI_PRESENT_DO_NOT_WAIT on flip-model swapchains, so the lock is only ever
// held for command recording, never across a wait for a display.
struct SharedDevice {
  ID3D11Device* device = nullptr;
  ID3D11Device1* device1 = nullptr;
  ID3D11DeviceContext* context = nullptr;
  // The adapter asked for (if any) and the one the device ended up on.
  bool requestedSet = false;
  LUID requested = {};
  bool luidKnown = false;
  LUID luid = {};
  std::mutex contextMutex;

  ~SharedDevice() {
    if (context) {
      context->ClearState();
      context->Flush();
    }
    SafeRelease(context);
    SafeRelease(device1);
    SafeRelease(device);
  }

  bool Serves(const LUID* wanted) const {
    if (!wanted) return true;
    if (requestedSet && SameLuid(requested, *wanted)) return true;
    return luidKnown && SameLuid(luid, *wanted);
  }
};

std::mutex g_sharedDeviceMutex;
std::weak_ptr<SharedDevice> g_sharedDevice;

// The device on `luid` (the core's adapter), made on first use. nullptr luid:
// whatever device exists, else one on the default adapter.
std::shared_ptr<SharedDevice> AcquireSharedDevice(const LUID* luid, std::string* error) {
  std::lock_guard<std::mutex> lock(g_sharedDeviceMutex);
  if (std::shared_ptr<SharedDevice> existing = g_sharedDevice.lock()) {
    // A removed device (a GPU reset, a driver update) never works again.
    if (existing->Serves(luid) && SUCCEEDED(existing->device->GetDeviceRemovedReason())) return existing;
  }
  auto made = std::make_shared<SharedDevice>();
  UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
  D3D_FEATURE_LEVEL levels[] = {D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0};
  D3D_FEATURE_LEVEL obtained;
  // The core's adapter when it has been published; the default adapter
  // until then, or if that adapter has gone (a GPU switched off).
  IDXGIAdapter* adapter = luid ? AdapterForLuid(*luid) : nullptr;
  HRESULT hr = D3D11CreateDevice(
      adapter, adapter ? D3D_DRIVER_TYPE_UNKNOWN : D3D_DRIVER_TYPE_HARDWARE, nullptr, flags,
      levels, ARRAYSIZE(levels), D3D11_SDK_VERSION,
      &made->device, &obtained, &made->context);
  SafeRelease(adapter);
  if (FAILED(hr) || !made->device || !made->context) {
    *error = "D3D11CreateDevice failed (hr=0x" + HexOfHr(hr) + ")";
    return nullptr;
  }
  if (luid) {
    made->requestedSet = true;
    made->requested = *luid;
  }
  IDXGIDevice* dxgiDevice = nullptr;
  if (SUCCEEDED(made->device->QueryInterface(__uuidof(IDXGIDevice), (void**)&dxgiDevice)) && dxgiDevice) {
    IDXGIAdapter* used = nullptr;
    DXGI_ADAPTER_DESC desc = {};
    if (SUCCEEDED(dxgiDevice->GetAdapter(&used)) && used && SUCCEEDED(used->GetDesc(&desc))) {
      made->luid = desc.AdapterLuid;
      made->luidKnown = true;
    }
    SafeRelease(used);
    dxgiDevice->Release();
  }
  hr = made->device->QueryInterface(__uuidof(ID3D11Device1), (void**)&made->device1);
  if (FAILED(hr) || !made->device1) {
    *error = "ID3D11Device1 is unavailable; OpenSharedResourceByName requires D3D11.1";
    return nullptr;
  }
  g_sharedDevice = made;
  return made;
}

// One presentation surface: an underlay HWND plus its swapchain.
// The primary editor preview uses one of these; each deck monitor / slice
// output gets its own, keyed by name.
class PreviewSurface {
 public:
  explicit PreviewSurface(bool fullHostBackdrop = true) : fullHostBackdrop_(fullHostBackdrop) {}
  // A surface whose window is already gone (detached on the UI thread) may be
  // destroyed on a pump thread; it then has only its device reference left.
  ~PreviewSurface() {
    if (child_ || host_) Detach();
    else ReleaseDevice();
  }

  bool Attach(HWND host, const Rect& rect, std::string* error) {
    if (!IsWindow(host)) {
      *error = "host window handle is not a live HWND";
      return false;
    }
    if (host_ != host) Detach();
    host_ = host;
    EnsureWindowClass();

    if (!child_) {
      // An UNDERLAY, mirroring the macOS presenter's
      // `addSubview:positioned:NSWindowBelow`. A Win32 child window is always
      // composited ABOVE its parent's Chromium surface, so a child can never be
      // an underlay — instead this is a borderless TOP-LEVEL window that is kept
      // directly BEHIND the (now transparent) Electron window. DWM shows it
      // through the editor canvas's alpha hole, and because it sits behind the
      // web content every DOM overlay — warp handles, custom-shape points,
      // light-painting strokes, line controls — draws on top of it and stays
      // fully interactive. WS_EX_NOACTIVATE keeps focus on the editor; TOOLWINDOW
      // hides it from the taskbar/alt-tab; TRANSPARENT keeps it out of hit-testing.
      child_ = CreateWindowExW(
          WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT,
          kWindowClass,
          L"",
          WS_POPUP,
          rect.x, rect.y, rect.width, rect.height,
          nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
      if (!child_) {
        *error = "CreateWindowExW failed for the preview underlay window (error " +
                 std::to_string(GetLastError()) + ")";
        return false;
      }
    }
    rect_ = rect;
    PositionBehind();

    if (!EnsureDevice(error)) return false;
    // Prime every presenter before the first producer frame, including the
    // full editor backdrop. Otherwise startup exposes the desktop.
    if (!backingReady_ && !ClearBackdrop(error)) return false;
    attached_ = true;
    return true;
  }

  bool ClearBackdrop(std::string* error) {
    if (!dev_) {
      *error = "preview surface has no device";
      return false;
    }
    {
      std::lock_guard<std::mutex> ctx(dev_->contextMutex);
      if (!EnsureSwapchain(error)) return false;
      ID3D11Texture2D* buffer = nullptr;
      ID3D11RenderTargetView* target = nullptr;
      HRESULT hr = swapchain_->GetBuffer(0, __uuidof(ID3D11Texture2D), (void**)&buffer);
      if (SUCCEEDED(hr)) hr = device_->CreateRenderTargetView(buffer, nullptr, &target);
      SafeRelease(buffer);
      if (FAILED(hr) || !target) {
        *error = "Could not initialize the native preview backdrop";
        return false;
      }
      const float black[4] = {5.0f / 255.0f, 7.0f / 255.0f, 11.0f / 255.0f, 1.0f};
      context_->ClearRenderTargetView(target, black);
      SafeRelease(target);
      // The backdrop replaced whatever frame was on screen.
      presentedCoreFrame_ = 0;
      // A fresh swapchain has buffers free; the rare wait here happens on the
      // UI thread that asked for it.
      if (FAILED(swapchain_->Present(0, 0))) {
        *error = "Could not present the native preview backdrop";
        return false;
      }
    }
    backingReady_ = true;
    PositionBehind();
    return true;
  }

  bool Stabilize(HWND host, std::string* error) {
    if (child_ && host_ == host) { PositionBehind(); return true; }
    if (!Attach(host, Rect{0, 0, 1, 1}, error)) return false;
    attached_ = false;
    return true;
  }

  void Suspend() {
    // Preview lifetime is shorter than window lifetime (mode changes/restarts).
    // Release the producer but keep an opaque native backing beneath Chromium.
    ReleaseShared();
    std::string error;
    if (child_ && device_) ClearBackdrop(&error);
    attached_ = false;
  }

  bool Update(const Rect& rect) {
    if (!child_) return false;
    rect_ = rect;
    PositionBehind();
    return true;
  }

  // Raising the editor window does not carry these separate top-level
  // windows with it, so they stay under whatever app was in front until
  // re-stacked directly behind the host again.
  void Restack() {
    if (attached_) PositionBehind();
  }

  // Another window can come between the editor and this one without the
  // editor being focused (raised without activation, or the editor moved or
  // resized), and an idle preview never re-stacks on its own. Run on a timer;
  // it only re-stacks when one of those has happened.
  void RestackIfDisplaced() {
    if (!child_ || !IsWindow(host_)) return;
    if (!IsWindowVisible(host_) || IsIconic(host_)) {
      if (IsWindowVisible(child_)) PositionBehind();
      return;
    }
    RECT client = {};
    POINT origin = {0, 0};
    if (!GetClientRect(host_, &client) || !ClientToScreen(host_, &origin)) return;
    const bool moved = origin.x != placedOrigin_.x || origin.y != placedOrigin_.y ||
                       client.right != placedClient_.right || client.bottom != placedClient_.bottom;
    if (moved || !IsWindowVisible(child_) || !OnlyUnderlaysBetween(host_, child_)) PositionBehind();
  }

  // The underlay spans the host's ENTIRE client area, not just the canvas rect.
  // macOS gets an opaque backdrop for free (the NSWindow stays opaque and only
  // Chromium's surface is alpha-capable), but a Windows `transparent: true`
  // window has no backdrop at all — every unpainted DOM pixel would show the
  // desktop through the app. Covering the full client area and clearing it to
  // the app's backing colour reproduces the macOS arrangement; the composite is
  // then drawn only into the canvas rect via the viewport.
  void PositionBehind() {
    if (!child_ || !IsWindow(host_)) return;
    if (!IsWindowVisible(host_) || IsIconic(host_)) {
      ShowWindow(child_, SW_HIDE);
      return;
    }
    RECT client = {};
    if (!GetClientRect(host_, &client)) return;
    if (!fullHostBackdrop_ && rect_.fillHost) {
      // GetClientRect is in physical pixels, the unit this window is placed
      // in, whatever the host's display scale is.
      rect_.x = 0;
      rect_.y = 0;
      rect_.width = (int)(std::max)(1L, client.right - client.left);
      rect_.height = (int)(std::max)(1L, client.bottom - client.top);
    }
    hostClientW_ = fullHostBackdrop_ ? (uint32_t)(std::max)(1L, client.right - client.left) : (uint32_t)(std::max)(1, rect_.width);
    hostClientH_ = fullHostBackdrop_ ? (uint32_t)(std::max)(1L, client.bottom - client.top) : (uint32_t)(std::max)(1, rect_.height);
    POINT origin = {0, 0};
    ClientToScreen(host_, &origin);
    placedOrigin_ = origin;
    placedClient_ = client;
    if (fullHostBackdrop_) {
      g_backdropWindows[host_] = child_;
    } else {
      origin.x += rect_.x;
      origin.y += rect_.y;
      if (backingReady_) g_auxiliaryRegions[child_] = {host_, rect_};
    }
    RefreshBackdropRegion(host_);
    SetWindowPos(child_, host_, origin.x, origin.y, (int)hostClientW_, (int)hostClientH_,
                 SWP_NOACTIVATE | SWP_SHOWWINDOW);
  }

  void Detach() {
    if (fullHostBackdrop_) {
      auto backdrop = g_backdropWindows.find(host_);
      if (backdrop != g_backdropWindows.end() && backdrop->second == child_) g_backdropWindows.erase(backdrop);
    } else {
      g_auxiliaryRegions.erase(child_);
      RefreshBackdropRegion(host_);
    }
    ReleaseDevice();
    if (child_) {
      DestroyWindow(child_);
      child_ = nullptr;
    }
    host_ = nullptr;
    attached_ = false;
  }

  // Everything made from the D3D11 device, and the device. The window stays.
  void ReleaseDevice() {
    ReleaseShared();
    // Everything below belongs to the shared device; its context may be
    // recording for another surface right now.
    std::unique_lock<std::mutex> ctx;
    if (dev_) ctx = std::unique_lock<std::mutex>(dev_->contextMutex);
    SafeRelease(overlayVS_);
    SafeRelease(overlayPS_);
    SafeRelease(overlayLayout_);
    SafeRelease(overlayVB_);
    SafeRelease(overlayCB_);
    SafeRelease(overlayBlend_);
    overlayVBBytes_ = 0;
    SafeRelease(blitVS_);
    SafeRelease(blitPS_);
    SafeRelease(sampler_);
    SafeRelease(rasterizer_);
    swapWidth_ = 0;
    swapHeight_ = 0;
    if (context_) {
      // A flip-model swapchain is only released once the context lets go of
      // its back buffer; a new one for the same window fails until then.
      // Every recording sequence sets all the state it uses, so clearing the
      // shared context under its lock disturbs no other surface.
      context_->ClearState();
      context_->Flush();
    }
    SafeRelease(swapchain_);
    flipModel_ = false;
    // Borrowed from dev_, which owns them.
    context_ = nullptr;
    device1_ = nullptr;
    device_ = nullptr;
    // The lock lives in dev_: let go of it before possibly destroying dev_.
    if (ctx.owns_lock()) ctx.unlock();
    dev_.reset();
    backingReady_ = false;
    sourceWidth_ = 0;
    sourceHeight_ = 0;
  }

  // A device on the core's adapter. Made on first use, and made again when
  // the core turns out to render on another adapter than this device's.
  bool EnsureDevice(std::string* error) {
    LUID wanted = {};
    uint64_t generation = 0;
    const bool published = PublishedAdapterLuid(&wanted, &generation);
    if (dev_ && FAILED(dev_->device->GetDeviceRemovedReason())) {
      // The GPU was reset or the driver changed: every call on this device
      // now fails. Let it go and make a new one, with a new swapchain, so
      // the picture comes back instead of freezing on its last frame.
      fprintf(stderr, "[NativePreview] presenter device removed (reason=0x%s); recreating\n",
              HexOfHr(dev_->device->GetDeviceRemovedReason()).c_str());
      ReleaseDevice();
    }
    if (dev_) {
      if (generation == deviceGeneration_) return true;
      deviceGeneration_ = generation;
      if (!published || dev_->Serves(&wanted)) return true;
      ReleaseDevice();
    }
    deviceGeneration_ = generation;
    dev_ = AcquireSharedDevice(published ? &wanted : nullptr, error);
    if (!dev_) return false;
    device_ = dev_->device;
    device1_ = dev_->device1;
    context_ = dev_->context;
    return true;
  }

  // Opens (or reuses) the named shared texture and blits it to the swapchain.
  // `syncInterval` is passed straight to IDXGISwapChain::Present. The JS
  // thread must use 0 (never block the Electron main thread), but the native
  // pump thread uses 1 so DXGI itself paces presentation to the display's
  // vblank. That is what replaces the JS setInterval as the clock.
  // `allowReposition` must be false off the UI thread. PositionBehind calls
  // SetWindowPos on windows the UI thread owns, which blocks on that thread's
  // message queue; doing it from the pump while holding g_surfaceMutex would
  // deadlock against any JS-side call waiting for the same mutex.
  bool Present(const std::string& sharedName, uint32_t width, uint32_t height,
               UINT syncInterval, bool allowReposition, std::string* error) {
    if (!attached_ || !child_) {
      *error = "preview surface is not attached";
      return false;
    }
    if (!EnsureDevice(error)) return false;
    if (sharedName.empty()) {
      *error = "shared texture name was empty";
      return false;
    }
    if (width == 0 || height == 0) {
      *error = "shared texture dimensions were zero";
      return false;
    }

    if (sharedName != sharedName_ || width != sourceWidth_ || height != sourceHeight_) {
      ReleaseShared();
      if (!OpenShared(sharedName, error)) return false;
      sharedName_ = sharedName;
      sourceWidth_ = width;
      sourceHeight_ = height;
    }
    lastPresentBusy_ = false;
    std::unique_lock<std::mutex> ctx(dev_->contextMutex);
    // The swapchain tracks the preview rect, not the composite size.
    if (!EnsureSwapchain(error)) return false;
    if (!shared_ || !sampleSRV_ || !swapchain_ || !EnsureBlitPipeline()) {
      *error = "shared texture, swapchain or blit pipeline is unavailable";
      return false;
    }

    ID3D11Texture2D* backBuffer = nullptr;
    HRESULT hr = swapchain_->GetBuffer(0, __uuidof(ID3D11Texture2D), (void**)&backBuffer);
    if (FAILED(hr) || !backBuffer) {
      *error = "swapchain GetBuffer failed (hr=0x" + HexOf(hr) + ")";
      return false;
    }

    ID3D11RenderTargetView* rtv = nullptr;
    if (FAILED(device_->CreateRenderTargetView(backBuffer, nullptr, &rtv)) || !rtv) {
      backBuffer->Release();
      *error = "CreateRenderTargetView failed for the swapchain back buffer";
      return false;
    }
    context_->OMSetRenderTargets(1, &rtv, nullptr);
    // Opaque app backdrop for every pixel the DOM leaves transparent (matches
    // the macOS window backing colour #05070b), then the composite is drawn
    // only where the editor canvas hole is.
    const float backdrop[4] = {5.0f / 255.0f, 7.0f / 255.0f, 11.0f / 255.0f, 1.0f};
    context_->ClearRenderTargetView(rtv, backdrop);

    D3D11_VIEWPORT vp = {};
    vp.TopLeftX = fullHostBackdrop_ ? (float)rect_.x : 0.0f;
    vp.TopLeftY = fullHostBackdrop_ ? (float)rect_.y : 0.0f;
    vp.Width = (float)(std::max)(1, rect_.width);
    vp.Height = (float)(std::max)(1, rect_.height);
    vp.MaxDepth = 1.0f;
    context_->RSSetViewports(1, &vp);

    const float blendFactor[4] = {0, 0, 0, 0};
    context_->IASetInputLayout(nullptr);
    context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    // Only when the shared texture cannot be sampled directly (see OpenShared).
    if (sampleTex_) context_->CopyResource(sampleTex_, shared_);
    context_->RSSetState(rasterizer_);
    context_->VSSetShader(blitVS_, nullptr, 0);
    context_->PSSetShader(blitPS_, nullptr, 0);
    context_->PSSetShaderResources(0, 1, &sampleSRV_);
    context_->PSSetSamplers(0, 1, &sampler_);
    context_->OMSetBlendState(nullptr, blendFactor, 0xffffffff);
    context_->Draw(3, 0);

    ID3D11ShaderResourceView* nullSrv = nullptr;
    context_->PSSetShaderResources(0, 1, &nullSrv);

    // No native overlay: as an underlay, all editor chrome is DOM drawn on top,
    // exactly as on the macOS Metal underlay. (DrawOverlay is kept dormant.)
    ID3D11RenderTargetView* nullRtv = nullptr;
    context_->OMSetRenderTargets(1, &nullRtv, nullptr);
    rtv->Release();
    backBuffer->Release();

    // Never wait for a display here: other surfaces share this context and
    // its lock. A display that still holds every buffer drops this frame and
    // the next vblank tries again.
    hr = swapchain_->Present(syncInterval, flipModel_ ? DXGI_PRESENT_DO_NOT_WAIT : 0);
    ctx.unlock();
    if (hr == DXGI_ERROR_WAS_STILL_DRAWING) {
      lastPresentBusy_ = true;
      framesBusy_++;
      return true;
    }
    if (FAILED(hr)) {
      *error = "swapchain Present failed (hr=0x" + HexOf(hr) + ")";
      return false;
    }
    framesPresented_++;
    backingReady_ = true;
    // The editor window moves/resizes without notifying us, so re-assert the
    // behind-host position periodically to keep tracking the canvas hole.
    if (allowReposition && (framesPresented_ % 30) == 0) PositionBehind();
    return true;
  }

  // Overlay geometry arrives in preview-rect (CSS) pixels. The swapchain is
  // source-sized and DXGI stretches it to the child window, so scaling the
  // geometry by the same factor keeps handles a constant on-screen size —
  // this factor plays the role of Metal's contentsScale.
  void SetOverlay(const std::vector<OverlayVertex>& lines,
                  const std::vector<OverlayVertex>& points) {
    overlayLines_ = lines;
    overlayPoints_ = points;
  }

  // The swapchain matches the preview rect 1:1 now, so overlay geometry needs
  // no rescaling; this stays as the hook for a future DPI/backing-scale factor,
  // mirroring Metal's contentsScale.
  float overlayScale() const { return 1.0f; }
  uint32_t viewWidth() const { return swapWidth_; }
  uint32_t viewHeight() const { return swapHeight_; }

  bool attached() const { return attached_; }
  uint64_t framesPresented() const { return framesPresented_; }
  // Frames dropped because the display still held every buffer.
  uint64_t framesBusy() const { return framesBusy_; }
  // The last Present was dropped that way: not shown, so not "presented".
  bool presentBusy() const { return lastPresentBusy_; }
  bool samplesDirectly() const { return shared_ && !sampleTex_; }

  // Presenting now would show nothing new: the core has completed no frame
  // since this surface last presented, and nothing about the surface or its
  // source has changed. A count of 0 is unknown and always presents. The
  // surface still presents at least four times a second, so nothing can
  // leave it showing a stale frame for longer.
  bool UpToDate(const std::string& sharedName, uint32_t width, uint32_t height,
                uint64_t coreFrame) const {
    if (coreFrame == 0 || coreFrame != presentedCoreFrame_) return false;
    if (!backingReady_ || !dev_ || !swapchain_ || !shared_) return false;
    if (deviceGeneration_ != g_adapterGeneration.load()) return false;
    if (sharedName != sharedName_ || width != sourceWidth_ || height != sourceHeight_) return false;
    if (swapWidth_ != (std::max)(1u, hostClientW_) || swapHeight_ != (std::max)(1u, hostClientH_)) return false;
    // The editor's canvas moved inside the window: same swapchain, new viewport.
    if (rect_.x != presentedRect_.x || rect_.y != presentedRect_.y || rect_.width != presentedRect_.width ||
        rect_.height != presentedRect_.height) {
      return false;
    }
    return std::chrono::steady_clock::now() - presentedAt_ < std::chrono::milliseconds(250);
  }

  void MarkPresented(uint64_t coreFrame) {
    presentedCoreFrame_ = coreFrame;
    presentedRect_ = rect_;
    presentedAt_ = std::chrono::steady_clock::now();
  }

  // Called from the JS thread only (see Present's allowReposition note).
  void Reposition() { PositionBehind(); }

  // AddRef'd; the caller releases. Lets the pump wait for vblank WITHOUT
  // holding the surface mutex -- see PumpMain.
  IDXGIOutput* AcquireVBlankOutput() {
    if (!swapchain_) return nullptr;
    IDXGIOutput* output = nullptr;
    if (FAILED(swapchain_->GetContainingOutput(&output))) return nullptr;
    return output;
  }

  bool HostMinimized() const { return host_ && IsIconic(host_); }
  uint32_t width() const { return sourceWidth_; }
  uint32_t height() const { return sourceHeight_; }
  const Rect& rect() const { return rect_; }
  const std::string& sharedName() const { return sharedName_; }
  std::string hostId() const { return PtrId(host_); }
  std::string childId() const { return PtrId(child_); }
  bool childVisible() const { return child_ && IsWindowVisible(child_); }

 private:
  bool EnsureOverlayPipeline() {
    if (overlayVS_) return true;
    ID3DBlob* vsb = nullptr;
    ID3DBlob* psb = nullptr;
    ID3DBlob* err = nullptr;
    if (FAILED(D3DCompile(kOverlayHlsl, sizeof(kOverlayHlsl) - 1, nullptr, nullptr, nullptr,
                          "vs_main", "vs_4_0", 0, 0, &vsb, &err))) {
      SafeRelease(err);
      return false;
    }
    if (FAILED(D3DCompile(kOverlayHlsl, sizeof(kOverlayHlsl) - 1, nullptr, nullptr, nullptr,
                          "ps_main", "ps_4_0", 0, 0, &psb, &err))) {
      SafeRelease(err);
      SafeRelease(vsb);
      return false;
    }
    device_->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(), nullptr, &overlayVS_);
    device_->CreatePixelShader(psb->GetBufferPointer(), psb->GetBufferSize(), nullptr, &overlayPS_);

    D3D11_INPUT_ELEMENT_DESC layout[] = {
      {"POSITION", 0, DXGI_FORMAT_R32G32_FLOAT,       0, 0,  D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"TEXCOORD", 0, DXGI_FORMAT_R32G32_FLOAT,       0, 8,  D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"COLOR",    0, DXGI_FORMAT_R32G32B32A32_FLOAT, 0, 16, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"COLOR",    1, DXGI_FORMAT_R32G32B32A32_FLOAT, 0, 32, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"TEXCOORD", 1, DXGI_FORMAT_R32G32B32A32_FLOAT, 0, 48, D3D11_INPUT_PER_VERTEX_DATA, 0},
    };
    device_->CreateInputLayout(layout, 5, vsb->GetBufferPointer(), vsb->GetBufferSize(), &overlayLayout_);
    SafeRelease(vsb);
    SafeRelease(psb);

    D3D11_BUFFER_DESC cb = {};
    cb.ByteWidth = 16;
    cb.Usage = D3D11_USAGE_DYNAMIC;
    cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    cb.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
    device_->CreateBuffer(&cb, nullptr, &overlayCB_);

    D3D11_BLEND_DESC bd = {};
    bd.RenderTarget[0].BlendEnable = TRUE;
    bd.RenderTarget[0].SrcBlend = D3D11_BLEND_SRC_ALPHA;
    bd.RenderTarget[0].DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
    bd.RenderTarget[0].BlendOp = D3D11_BLEND_OP_ADD;
    bd.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE;
    bd.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
    bd.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
    bd.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
    device_->CreateBlendState(&bd, &overlayBlend_);
    return overlayVS_ && overlayPS_ && overlayLayout_;
  }

  bool UploadOverlay(const std::vector<OverlayVertex>& verts) {
    if (verts.empty()) return false;
    const UINT bytes = (UINT)(verts.size() * sizeof(OverlayVertex));
    if (bytes > overlayVBBytes_) {
      SafeRelease(overlayVB_);
      D3D11_BUFFER_DESC bd = {};
      bd.ByteWidth = bytes;
      bd.Usage = D3D11_USAGE_DYNAMIC;
      bd.BindFlags = D3D11_BIND_VERTEX_BUFFER;
      bd.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
      if (FAILED(device_->CreateBuffer(&bd, nullptr, &overlayVB_))) return false;
      overlayVBBytes_ = bytes;
    }
    D3D11_MAPPED_SUBRESOURCE m;
    if (FAILED(context_->Map(overlayVB_, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) return false;
    memcpy(m.pData, verts.data(), bytes);
    context_->Unmap(overlayVB_, 0);
    return true;
  }

  void DrawOverlay(ID3D11RenderTargetView* rtv) {
    if (overlayLines_.empty() && overlayPoints_.empty()) return;
    if (!EnsureOverlayPipeline() || !rtv) return;

    context_->OMSetRenderTargets(1, &rtv, nullptr);

    // Overlay geometry is in preview-rect pixels and the swapchain now matches
    // that rect 1:1, so this is a plain pixel-space (y-down) -> NDC transform.
    D3D11_MAPPED_SUBRESOURCE m;
    if (SUCCEEDED(context_->Map(overlayCB_, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) {
      // App.svelte's presenterPoint() emits normalized 0..1 coordinates with the
      // y already flipped, matching the Metal presenter — so this is the same
      // (-1, 1, 2, 2) mapping Metal uses, NOT a pixel-space transform.
      float xf[4] = {-1.0f, 1.0f, 2.0f, 2.0f};
      memcpy(m.pData, xf, sizeof(xf));
      context_->Unmap(overlayCB_, 0);
    }

    const UINT stride = sizeof(OverlayVertex);
    const UINT offset = 0;
    const float blendFactor[4] = {0, 0, 0, 0};
    context_->IASetInputLayout(overlayLayout_);
    context_->VSSetShader(overlayVS_, nullptr, 0);
    context_->PSSetShader(overlayPS_, nullptr, 0);
    context_->VSSetConstantBuffers(0, 1, &overlayCB_);
    context_->OMSetBlendState(overlayBlend_, blendFactor, 0xffffffff);

    if (!overlayLines_.empty() && UploadOverlay(overlayLines_)) {
      context_->IASetVertexBuffers(0, 1, &overlayVB_, &stride, &offset);
      context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_LINELIST);
      context_->Draw((UINT)overlayLines_.size(), 0);
    }
    if (!overlayPoints_.empty() && UploadOverlay(overlayPoints_)) {
      context_->IASetVertexBuffers(0, 1, &overlayVB_, &stride, &offset);
      context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
      context_->Draw((UINT)overlayPoints_.size(), 0);
    }

  }

  static std::string PtrId(HWND h) {
    char buf[32];
    sprintf_s(buf, "%llu", (unsigned long long)(uintptr_t)h);
    return std::string(buf);
  }

  static std::string HexOf(HRESULT hr) { return HexOfHr(hr); }

  bool OpenShared(const std::string& sharedName, std::string* error) {
    std::wstring wide = Widen(sharedName);
    HRESULT hr = device1_->OpenSharedResourceByName(
        wide.c_str(), DXGI_SHARED_RESOURCE_READ, __uuidof(ID3D11Texture2D), (void**)&shared_);
    if (FAILED(hr) || !shared_) {
      *error = "OpenSharedResourceByName failed for \"" + sharedName + "\" (hr=0x" + HexOf(hr) +
               "). The core must publish the output export on the same adapter.";
      return false;
    }
    D3D11_TEXTURE2D_DESC desc = {};
    shared_->GetDesc(&desc);
    sourceFormat_ = desc.Format;
    SafeRelease(sampleSRV_);
    SafeRelease(sampleTex_);
    // The core's export is plain BGRA8 UNORM, made with
    // ALLOW_SIMULTANEOUS_ACCESS and without DENY_SHADER_RESOURCE, so it can be
    // sampled where it is: no keyed mutex to take, no format to reinterpret.
    // That saves a full-resolution copy per Screen per frame. Any other format
    // (an sRGB one would decode twice through a UNORM back buffer) still goes
    // through the private UNORM copy below, as does GA_DXGI_PREVIEW_COPY=1.
    const bool directFormat =
        desc.Format == DXGI_FORMAT_B8G8R8A8_UNORM || desc.Format == DXGI_FORMAT_R8G8B8A8_UNORM;
    if (directFormat && !ForceSampleCopy() &&
        SUCCEEDED(device_->CreateShaderResourceView(shared_, nullptr, &sampleSRV_)) && sampleSRV_) {
      return true;
    }
    SafeRelease(sampleSRV_);
    D3D11_TEXTURE2D_DESC td = {};
    td.Width = desc.Width;
    td.Height = desc.Height;
    td.MipLevels = 1;
    td.ArraySize = 1;
    // The export is srgb-encoded BGRA already; sampling through a _UNORM view
    // keeps it linear-in/linear-out instead of applying the curve twice.
    td.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
    td.SampleDesc.Count = 1;
    td.Usage = D3D11_USAGE_DEFAULT;
    td.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    if (FAILED(device_->CreateTexture2D(&td, nullptr, &sampleTex_)) || !sampleTex_) {
      *error = "CreateTexture2D failed for the preview sampling copy";
      return false;
    }
    if (FAILED(device_->CreateShaderResourceView(sampleTex_, nullptr, &sampleSRV_)) || !sampleSRV_) {
      *error = "CreateShaderResourceView failed for the preview sampling copy";
      return false;
    }
    return true;
  }

  bool EnsureBlitPipeline() {
    if (blitVS_ && blitPS_ && sampler_) return true;
    ID3DBlob* vsb = nullptr;
    ID3DBlob* psb = nullptr;
    ID3DBlob* err = nullptr;
    if (FAILED(D3DCompile(kOverlayHlsl, sizeof(kOverlayHlsl) - 1, nullptr, nullptr, nullptr,
                          "vs_blit", "vs_4_0", 0, 0, &vsb, &err))) {
      SafeRelease(err);
      return false;
    }
    if (FAILED(D3DCompile(kOverlayHlsl, sizeof(kOverlayHlsl) - 1, nullptr, nullptr, nullptr,
                          "ps_blit", "ps_4_0", 0, 0, &psb, &err))) {
      SafeRelease(err);
      SafeRelease(vsb);
      return false;
    }
    device_->CreateVertexShader(vsb->GetBufferPointer(), vsb->GetBufferSize(), nullptr, &blitVS_);
    device_->CreatePixelShader(psb->GetBufferPointer(), psb->GetBufferSize(), nullptr, &blitPS_);
    SafeRelease(vsb);
    SafeRelease(psb);

    // The default rasterizer state culls back faces, and neither the fullscreen
    // blit triangle nor arbitrary overlay quads have a guaranteed winding —
    // a culled blit presents an empty back buffer that looks exactly like a
    // black composite.
    D3D11_RASTERIZER_DESC rd = {};
    rd.FillMode = D3D11_FILL_SOLID;
    rd.CullMode = D3D11_CULL_NONE;
    rd.DepthClipEnable = TRUE;
    device_->CreateRasterizerState(&rd, &rasterizer_);

    D3D11_SAMPLER_DESC sd = {};
    sd.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
    sd.AddressU = D3D11_TEXTURE_ADDRESS_CLAMP;
    sd.AddressV = D3D11_TEXTURE_ADDRESS_CLAMP;
    sd.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
    sd.MaxLOD = D3D11_FLOAT32_MAX;
    device_->CreateSamplerState(&sd, &sampler_);
    return blitVS_ && blitPS_ && sampler_ && rasterizer_;
  }

  // Callers hold dev_->contextMutex.
  bool EnsureSwapchain(std::string* error) {
    // Sized to the whole host client area — see PositionBehind().
    const uint32_t wantW = (std::max)(1u, hostClientW_);
    const uint32_t wantH = (std::max)(1u, hostClientH_);
    if (swapchain_ && wantW == swapWidth_ && wantH == swapHeight_) return true;
    if (swapchain_) {
      // Resize in place; recreating the swapchain on every layout change would
      // flash the child window.
      HRESULT hr = swapchain_->ResizeBuffers(0, wantW, wantH, DXGI_FORMAT_UNKNOWN, 0);
      if (SUCCEEDED(hr)) {
        swapWidth_ = wantW;
        swapHeight_ = wantH;
        return true;
      }
      SafeRelease(swapchain_);
    }
    swapWidth_ = wantW;
    swapHeight_ = wantH;
    return CreateSwapchain(error);
  }

  bool CreateSwapchain(std::string* error) {
    SafeRelease(swapchain_);
    IDXGIDevice* dxgiDevice = nullptr;
    if (FAILED(device_->QueryInterface(__uuidof(IDXGIDevice), (void**)&dxgiDevice)) || !dxgiDevice) {
      *error = "QueryInterface(IDXGIDevice) failed";
      return false;
    }
    IDXGIAdapter* adapter = nullptr;
    dxgiDevice->GetAdapter(&adapter);
    dxgiDevice->Release();
    if (!adapter) {
      *error = "IDXGIDevice::GetAdapter failed";
      return false;
    }
    IDXGIFactory2* factory = nullptr;
    adapter->GetParent(__uuidof(IDXGIFactory2), (void**)&factory);
    adapter->Release();
    if (!factory) {
      *error = "IDXGIFactory2 is unavailable";
      return false;
    }

    DXGI_SWAP_CHAIN_DESC1 desc = {};
    desc.Width = swapWidth_;
    desc.Height = swapHeight_;
    // Present in the non-sRGB view of the source family; the core already stores
    // srgb-encoded BGRA, so re-applying a gamma here would double-encode it.
    desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
    desc.SampleDesc.Count = 1;
    desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
    // Three buffers, flip-discard: a display that is a frame behind still
    // leaves a buffer to draw into, and every frame redraws the whole buffer,
    // so nothing needs the previous contents.
    desc.BufferCount = 3;
    desc.Scaling = DXGI_SCALING_STRETCH;
    desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
    desc.AlphaMode = DXGI_ALPHA_MODE_IGNORE;
    flipModel_ = true;

    HRESULT hr = factory->CreateSwapChainForHwnd(device_, child_, &desc, nullptr, nullptr, &swapchain_);
    if (FAILED(hr) || !swapchain_) {
      // FLIP_DISCARD needs Windows 10.
      desc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
      hr = factory->CreateSwapChainForHwnd(device_, child_, &desc, nullptr, nullptr, &swapchain_);
    }
    if (FAILED(hr) || !swapchain_) {
      // FLIP_SEQUENTIAL + STRETCH is unsupported on some older runtimes; fall
      // back to the bitblt model rather than losing the preview entirely.
      desc.SwapEffect = DXGI_SWAP_EFFECT_DISCARD;
      desc.BufferCount = 1;
      flipModel_ = false;
      hr = factory->CreateSwapChainForHwnd(device_, child_, &desc, nullptr, nullptr, &swapchain_);
    }
    factory->Release();
    if (FAILED(hr) || !swapchain_) {
      *error = "CreateSwapChainForHwnd failed (hr=0x" + HexOf(hr) + ")";
      return false;
    }
    return true;
  }

  void ReleaseShared() {
    SafeRelease(sampleSRV_);
    SafeRelease(sampleTex_);
    SafeRelease(shared_);
    sharedName_.clear();
    presentedCoreFrame_ = 0;
  }

  HWND host_ = nullptr;
  const bool fullHostBackdrop_;
  uint64_t deviceGeneration_ = 0;
  HWND child_ = nullptr;
  std::shared_ptr<SharedDevice> dev_;
  // Borrowed from dev_ (not AddRef'd): short names for the shared device.
  ID3D11Device* device_ = nullptr;
  ID3D11Device1* device1_ = nullptr;
  ID3D11DeviceContext* context_ = nullptr;
  IDXGISwapChain1* swapchain_ = nullptr;
  bool flipModel_ = false;
  bool lastPresentBusy_ = false;
  uint64_t framesBusy_ = 0;
  ID3D11Texture2D* shared_ = nullptr;
  DXGI_FORMAT sourceFormat_ = DXGI_FORMAT_B8G8R8A8_UNORM;
  std::string sharedName_;
  uint32_t sourceWidth_ = 0;
  uint32_t sourceHeight_ = 0;
  uint64_t framesPresented_ = 0;
  bool backingReady_ = false;
  bool attached_ = false;
  Rect rect_;
  std::vector<OverlayVertex> overlayLines_;
  std::vector<OverlayVertex> overlayPoints_;
  ID3D11VertexShader* overlayVS_ = nullptr;
  ID3D11PixelShader* overlayPS_ = nullptr;
  ID3D11InputLayout* overlayLayout_ = nullptr;
  ID3D11Buffer* overlayVB_ = nullptr;
  ID3D11Buffer* overlayCB_ = nullptr;
  ID3D11BlendState* overlayBlend_ = nullptr;
  UINT overlayVBBytes_ = 0;
  ID3D11VertexShader* blitVS_ = nullptr;
  ID3D11PixelShader* blitPS_ = nullptr;
  ID3D11SamplerState* sampler_ = nullptr;
  ID3D11RasterizerState* rasterizer_ = nullptr;
  ID3D11Texture2D* sampleTex_ = nullptr;
  ID3D11ShaderResourceView* sampleSRV_ = nullptr;
  uint32_t hostClientW_ = 0;
  uint32_t hostClientH_ = 0;
  // Where the host's client area was when this window was last placed.
  POINT placedOrigin_ = {0, 0};
  RECT placedClient_ = {};
  uint32_t swapWidth_ = 0;
  uint32_t swapHeight_ = 0;
  uint64_t presentedCoreFrame_ = 0;
  Rect presentedRect_;
  std::chrono::steady_clock::time_point presentedAt_ = {};
};

PreviewSurface g_primary;

// ── Native vsync pump ────────────────────────────────────────────────────
// Windows had no equivalent of the macOS display link, so every preview frame
// was presented by a JS setInterval on the Electron main thread — the same
// thread running the texture-share output pump and the whole UI. It could not
// hold 60Hz and, worse, it slipped unevenly: measured 15-27fps swinging by
// +/-10 while the core itself rendered a steady 55. Uneven delivery is what
// reads as stutter, so the preview looked far worse than the renderer was.
//
// This thread presents with syncInterval=1, so DXGI blocks it until the
// display's vblank and paces us exactly. Nothing about the cadence depends on
// the JS event loop any more; JS only publishes which texture to show.
//
// g_surfaceMutex serialises every touch of g_primary. The pump holds it across
// its Present, which can block for up to a frame, so JS-side calls (overlay
// updates, resizes) may wait that long. That is the intended trade: a rare
// ~16ms wait on a UI-rate call, in exchange for a preview that never judders.
std::mutex g_surfaceMutex;

std::mutex g_frameMutex;
std::string g_frameName;
uint32_t g_frameWidth = 0;
uint32_t g_frameHeight = 0;

std::thread g_pumpThread;
std::atomic<bool> g_pumpRunning{false};
std::atomic<uint64_t> g_pumpFrames{0};
std::atomic<uint64_t> g_pumpFailures{0};

// Why the pumps last failed to present. A pump that cannot open the core's
// texture used to fail silently forever; the reason now reaches status().
std::mutex g_pumpErrorMutex;
std::string g_pumpLastError;
std::string g_monitorPumpLastError;

void RecordPumpError(std::string* slot, const std::string& error) {
  std::lock_guard<std::mutex> lock(g_pumpErrorMutex);
  *slot = error;
}

std::string PumpError(const std::string* slot) {
  std::lock_guard<std::mutex> lock(g_pumpErrorMutex);
  return *slot;
}

// Waits for the output's vblank and releases it. WaitForVBlank can fail at
// once (hybrid-GPU laptops, remote sessions, an output that went away); the
// pumps used to ignore that and loop straight back, spinning a core. On
// failure, sleep about one frame instead and say so once.
std::atomic<bool> g_vblankFailureLogged{false};
void WaitForVBlankAndRelease(IDXGIOutput* output) {
  const HRESULT hr = output->WaitForVBlank();
  output->Release();
  if (SUCCEEDED(hr)) return;
  if (!g_vblankFailureLogged.exchange(true, std::memory_order_relaxed)) {
    fprintf(stderr, "[NativePreview] WaitForVBlank failed (hr=0x%s); pacing presents off a 16ms timer\n",
            HexOfHr(hr).c_str());
  }
  std::this_thread::sleep_for(std::chrono::milliseconds(16));
}

void PumpMain() {
  std::string lastError;
  bool failing = false;
  while (g_pumpRunning.load(std::memory_order_acquire)) {
    std::string name;
    uint32_t width = 0;
    uint32_t height = 0;
    {
      std::lock_guard<std::mutex> lock(g_frameMutex);
      name = g_frameName;
      width = g_frameWidth;
      height = g_frameHeight;
    }
    if (name.empty() || width == 0 || height == 0) {
      // Nothing published yet. Idle at roughly a frame rather than spinning.
      std::this_thread::sleep_for(std::chrono::milliseconds(16));
      continue;
    }
    // The vblank wait happens OUTSIDE g_surfaceMutex.
    //
    // Presenting with syncInterval=1 while holding the mutex meant the pump
    // owned it for a whole frame, and every JS-thread call that needs the
    // surface -- setSharedTexture on its 250ms tick, overlay updates while
    // dragging a warp handle, resizes -- blocked behind it. That is the
    // Electron MAIN thread: blocking it stalls clicks, scrolling and window
    // management. Minimised it was far worse, because presenting to an
    // occluded swapchain can stall for much longer than a frame, which is why
    // a minimised window could not be restored.
    //
    // So: block on the display OUTSIDE the lock, then take the lock only for
    // a syncInterval=0 present, which returns immediately. Pacing is
    // unchanged -- the display is still the clock -- but the main thread now
    // waits microseconds instead of frames.
    if (g_primary.HostMinimized()) {
      // Nothing is visible; do not present into an occluded swapchain.
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
      continue;
    }
    IDXGIOutput* output = nullptr;
    {
      std::lock_guard<std::mutex> lock(g_surfaceMutex);
      output = g_primary.AcquireVBlankOutput();
    }
    if (output) {
      WaitForVBlankAndRelease(output);
    } else {
      // No swapchain yet (or it has gone away): pace off the clock instead of
      // spinning, and let the next iteration retry.
      std::this_thread::sleep_for(std::chrono::milliseconds(8));
    }
    const uint64_t coreFrame = CoreFrameCounter();
    bool ok = false;
    bool upToDate = false;
    bool busy = false;
    {
      std::lock_guard<std::mutex> lock(g_surfaceMutex);
      upToDate = g_primary.UpToDate(name, width, height, coreFrame);
      if (!upToDate) {
        ok = g_primary.Present(name, width, height, 0, /*allowReposition=*/false, &lastError);
        // A busy display dropped the frame: present it again next vblank.
        busy = ok && g_primary.presentBusy();
        if (ok && !busy) g_primary.MarkPresented(coreFrame);
      }
    }
    // Nothing new since the last present: the vblank wait already paced us.
    if (upToDate || busy) continue;
    if (ok) {
      g_pumpFrames.fetch_add(1, std::memory_order_relaxed);
      if (failing) {
        RecordPumpError(&g_pumpLastError, std::string());
        failing = false;
      }
    } else {
      g_pumpFailures.fetch_add(1, std::memory_order_relaxed);
      RecordPumpError(&g_pumpLastError, lastError);
      failing = true;
      // A failed Present does not block, so without this the loop would spin a
      // core while detached or between resizes.
      std::this_thread::sleep_for(std::chrono::milliseconds(16));
    }
  }
}

void StartPumpThread() {
  if (g_pumpRunning.exchange(true, std::memory_order_acq_rel)) return;
  g_pumpThread = std::thread(PumpMain);
}

void StopPumpThread() {
  if (!g_pumpRunning.exchange(false, std::memory_order_acq_rel)) return;
  if (g_pumpThread.joinable()) g_pumpThread.join();
}
std::string g_lastError;

// ── Monitor pumps (Screens and deck monitors) ────────────────────────────
// Screens were presented from a 30fps JS interval on the Electron main
// thread: one synchronous blit + Present per Screen per tick, sharing that
// thread with every click, drag and IPC message. With several Screens open the
// UI and the Screens stuttered together, and no Screen could beat 30fps.
//
// Each monitor with a source published by monitorSetSharedTextureSource has
// its own thread, paced by the vblank of the display that monitor is on. One
// shared thread paced every Screen off the first monitor's display, so a 50Hz
// projector next to a 60Hz panel presented at 60 and juddered, and a Screen
// on a 144Hz display was held to whatever the first one ran at.
//
// Each monitor has its own lock (MonitorEntry::mutex) over its surface and
// source. One global lock used to wrap every monitor's copy, draw and Present,
// so one display that was slow to give back a buffer held up every Screen and
// deck monitor. g_monitorMutex now guards only the map itself and is never
// held while a surface is touched. The vblank wait happens outside every
// lock, and presents use syncInterval 0 and never wait for a buffer, so a
// JS-thread call waits at most for one monitor's recording.
struct MonitorSource {
  std::string sharedName;
  uint32_t width = 0;
  uint32_t height = 0;
};
struct MonitorEntry {
  std::mutex mutex;
  PreviewSurface surface{false};
  bool hasSource = false;
  MonitorSource source;
};
std::mutex g_monitorMutex;
std::map<std::string, std::shared_ptr<MonitorEntry>> g_monitors;

std::shared_ptr<MonitorEntry> FindMonitor(const std::string& name) {
  std::lock_guard<std::mutex> lock(g_monitorMutex);
  auto it = g_monitors.find(name);
  return it == g_monitors.end() ? nullptr : it->second;
}

std::vector<std::shared_ptr<MonitorEntry>> AllMonitors() {
  std::lock_guard<std::mutex> lock(g_monitorMutex);
  std::vector<std::shared_ptr<MonitorEntry>> out;
  out.reserve(g_monitors.size());
  for (auto& entry : g_monitors) out.push_back(entry.second);
  return out;
}

std::atomic<uint64_t> g_monitorPumpFrames{0};
std::atomic<uint64_t> g_monitorPumpBusy{0};
std::atomic<uint64_t> g_monitorPumpFailures{0};

struct MonitorPump {
  std::thread thread;
  std::atomic<bool> running{true};
};
// Guarded by g_monitorPumpsMutex, which is never held while joining or while
// taking a monitor's lock.
std::mutex g_monitorPumpsMutex;
std::map<std::string, std::unique_ptr<MonitorPump>> g_monitorPumps;

void MonitorPumpMain(std::string name, MonitorPump* self) {
  while (self->running.load(std::memory_order_acquire)) {
    IDXGIOutput* output = nullptr;
    bool showable = false;
    std::shared_ptr<MonitorEntry> entry = FindMonitor(name);
    if (entry) {
      std::lock_guard<std::mutex> lock(entry->mutex);
      if (entry->hasSource && entry->surface.attached() && !entry->surface.HostMinimized()) {
        showable = true;
        output = entry->surface.AcquireVBlankOutput();
      }
    }
    if (!showable) {
      std::this_thread::sleep_for(std::chrono::milliseconds(16));
      continue;
    }
    if (output) {
      // This monitor's own display decides when it presents.
      WaitForVBlankAndRelease(output);
    } else {
      std::this_thread::sleep_for(std::chrono::milliseconds(16));
    }
    const uint64_t coreFrame = CoreFrameCounter();
    bool failed = false;
    {
      std::lock_guard<std::mutex> lock(entry->mutex);
      PreviewSurface& surface = entry->surface;
      if (entry->hasSource && surface.attached() && !surface.HostMinimized()) {
        const MonitorSource current = entry->source;
        std::string error;
        // allowReposition=false: SetWindowPos on a window the UI thread owns
        // must not run here (see Present). JS re-asserts placement instead.
        if (surface.UpToDate(current.sharedName, current.width, current.height, coreFrame)) {
          // The core has drawn nothing new: keep the frame on screen.
        } else if (surface.Present(current.sharedName, current.width, current.height, 0, false, &error)) {
          if (surface.presentBusy()) {
            // The display still holds every buffer: retry at the next vblank.
            g_monitorPumpBusy.fetch_add(1, std::memory_order_relaxed);
          } else {
            surface.MarkPresented(coreFrame);
            g_monitorPumpFrames.fetch_add(1, std::memory_order_relaxed);
          }
        } else {
          g_monitorPumpFailures.fetch_add(1, std::memory_order_relaxed);
          RecordPumpError(&g_monitorPumpLastError, name + ": " + error);
          failed = true;
        }
      }
    }
    // A failed Present does not block; do not spin while a Screen is resizing.
    if (failed) std::this_thread::sleep_for(std::chrono::milliseconds(8));
  }
}

void StartMonitorPump(const std::string& name) {
  std::lock_guard<std::mutex> lock(g_monitorPumpsMutex);
  if (g_monitorPumps.count(name)) return;
  auto pump = std::make_unique<MonitorPump>();
  MonitorPump* raw = pump.get();
  pump->thread = std::thread(MonitorPumpMain, name, raw);
  g_monitorPumps[name] = std::move(pump);
}

// Never call while holding g_monitorMutex or a monitor's lock: the pump needs
// them to finish a round.
void StopMonitorPump(const std::string& name) {
  std::unique_ptr<MonitorPump> pump;
  {
    std::lock_guard<std::mutex> lock(g_monitorPumpsMutex);
    auto it = g_monitorPumps.find(name);
    if (it == g_monitorPumps.end()) return;
    pump = std::move(it->second);
    g_monitorPumps.erase(it);
  }
  pump->running.store(false, std::memory_order_release);
  if (pump->thread.joinable()) pump->thread.join();
}

void StopAllMonitorPumps() {
  std::map<std::string, std::unique_ptr<MonitorPump>> pumps;
  {
    std::lock_guard<std::mutex> lock(g_monitorPumpsMutex);
    pumps.swap(g_monitorPumps);
  }
  for (auto& entry : pumps) entry.second->running.store(false, std::memory_order_release);
  for (auto& entry : pumps) {
    if (entry.second->thread.joinable()) entry.second->thread.join();
  }
}

size_t RunningMonitorPumps() {
  std::lock_guard<std::mutex> lock(g_monitorPumpsMutex);
  return g_monitorPumps.size();
}

HWND HwndFromBuffer(const Napi::Value& value) {
  if (!value.IsBuffer()) return nullptr;
  Napi::Buffer<uint8_t> buf = value.As<Napi::Buffer<uint8_t>>();
  if (buf.Length() < sizeof(HWND)) return nullptr;
  HWND hwnd = nullptr;
  memcpy(&hwnd, buf.Data(), sizeof(HWND));
  return hwnd;
}

Napi::Object StatusObject(Napi::Env env, const PreviewSurface& surface) {
  Napi::Object out = Napi::Object::New(env);
  out.Set("attached", Napi::Boolean::New(env, surface.attached()));
  out.Set("platform", Napi::String::New(env, "win32"));
  out.Set("transport", Napi::String::New(env, "dxgi"));
  out.Set("mode", Napi::String::New(env, surface.attached() ? "shared-texture-import-blit" : "unavailable"));
  out.Set("presentation", Napi::String::New(env, surface.attached() ? "child-hwnd-swapchain" : "unavailable"));
  out.Set("framesPresented", Napi::Number::New(env, (double)surface.framesPresented()));
  out.Set("width", Napi::Number::New(env, surface.width()));
  out.Set("height", Napi::Number::New(env, surface.height()));
  out.Set("x", Napi::Number::New(env, surface.rect().x));
  out.Set("y", Napi::Number::New(env, surface.rect().y));
  out.Set("pumpActive", Napi::Boolean::New(env, surface.attached()));
  out.Set("lastSurfaceID", Napi::String::New(env, surface.sharedName()));
  out.Set("hostHwnd", Napi::String::New(env, surface.hostId()));
  out.Set("childHwnd", Napi::String::New(env, surface.childId()));
  out.Set("childVisible", Napi::Boolean::New(env, surface.childVisible()));
  out.Set("rectWidth", Napi::Number::New(env, surface.rect().width));
  out.Set("rectHeight", Napi::Number::New(env, surface.rect().height));
  if (!g_lastError.empty()) out.Set("error", Napi::String::New(env, g_lastError));
  // The vblank pump's own account: frames it put on screen, presents that
  // failed, and why the last one failed while it is still failing.
  out.Set("pumpFrames", Napi::Number::New(env, (double)g_pumpFrames.load()));
  out.Set("pumpFailures", Napi::Number::New(env, (double)g_pumpFailures.load()));
  out.Set("framesBusy", Napi::Number::New(env, (double)surface.framesBusy()));
  out.Set("samplesDirectly", Napi::Boolean::New(env, surface.samplesDirectly()));
  const std::string pumpError = PumpError(&g_pumpLastError);
  if (!pumpError.empty()) out.Set("pumpError", Napi::String::New(env, pumpError));
  return out;
}

Napi::Value StabilizeHost(const Napi::CallbackInfo& info) {
  HWND host = info.Length() > 0 ? HwndFromBuffer(info[0]) : nullptr;
  std::string error;
  bool ok;
  {
    std::lock_guard<std::mutex> lock(g_surfaceMutex);
    ok = host && g_primary.Stabilize(host, &error);
  }
  if (!ok) g_lastError = error;
  // Monitors have their own locks (their pumps present them), separate from
  // the editor pump's, so re-stacking never holds up the editor preview.
  for (auto& entry : AllMonitors()) {
    std::lock_guard<std::mutex> lock(entry->mutex);
    entry->surface.Restack();
  }
  return Napi::Boolean::New(info.Env(), ok);
}

Napi::Value Attach(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  HWND host = nullptr;
  Rect rect;
  for (size_t i = 0; i < info.Length(); i++) {
    if (info[i].IsBuffer()) {
      if (!host) host = HwndFromBuffer(info[i]);
    } else if (info[i].IsObject()) {
      Napi::Object candidate = info[i].As<Napi::Object>();
      if (candidate.Has("width") && candidate.Has("height")) rect = RectFromObject(candidate);
    }
  }
  std::string error;
  std::lock_guard<std::mutex> lock(g_surfaceMutex);
  if (!host) {
    g_lastError = "main window native handle was not a usable HWND buffer";
  } else if (!g_primary.Attach(host, rect, &error)) {
    g_lastError = error;
  } else {
    g_lastError.clear();
  }
  return StatusObject(env, g_primary);
}

// main.js calls this both as update(rect) and as update(handle, rect). A Node
// Buffer is also an Object, so the argument must be chosen by shape rather than
// by position — taking info[0] blindly parses the HWND buffer as a rect and
// yields a 1x1 window at 0,0 that presents perfectly and shows nothing.
Napi::Value Update(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  for (size_t i = 0; i < info.Length(); i++) {
    if (!info[i].IsObject() || info[i].IsBuffer()) continue;
    Napi::Object candidate = info[i].As<Napi::Object>();
    if (!candidate.Has("width") || !candidate.Has("height")) continue;
    std::lock_guard<std::mutex> lock(g_surfaceMutex);
    g_primary.Update(RectFromObject(candidate));
    break;
  }
  std::lock_guard<std::mutex> lock(g_surfaceMutex);
  return StatusObject(env, g_primary);
}

Napi::Value Detach(const Napi::CallbackInfo& info) {
  // Order matters: join the pump first, or it can present into a swapchain
  // that Detach has already released.
  StopPumpThread();
  {
    std::lock_guard<std::mutex> lock(g_frameMutex);
    g_frameName.clear();
    g_frameWidth = 0;
    g_frameHeight = 0;
  }
  std::lock_guard<std::mutex> lock(g_surfaceMutex);
  const bool destroy = info.Length() > 0 && info[0].IsBoolean() && info[0].As<Napi::Boolean>().Value();
  if (destroy) g_primary.Detach();
  else g_primary.Suspend();
  return Napi::Boolean::New(info.Env(), true);
}

// present(sharedName, width, height, flip)
Napi::Value PresentSharedTexture(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 3) return Napi::Boolean::New(env, false);
  std::string name = info[0].IsString() ? info[0].As<Napi::String>().Utf8Value() : std::string();
  uint32_t width = info[1].IsNumber() ? info[1].As<Napi::Number>().Uint32Value() : 0;
  uint32_t height = info[2].IsNumber() ? info[2].As<Napi::Number>().Uint32Value() : 0;
  std::string error;
  bool ok;
  {
    std::lock_guard<std::mutex> lock(g_surfaceMutex);
    // syncInterval 0: this runs on the Electron main thread and must never
    // block on vblank. The native pump is the path that paces to the display.
    ok = g_primary.Present(name, width, height, 0, /*allowReposition=*/true, &error);
  }
  if (!ok) {
    g_lastError = error;
    return Napi::Boolean::New(env, false);
  }
  g_lastError.clear();
  return Napi::Boolean::New(env, true);
}

// Publish the texture the native pump should present, and make sure the pump
// is running. This is the Windows counterpart of the macOS setIOSurface: JS
// says *what* to show and the native thread decides *when*, at vblank.
Napi::Value SetSharedTexture(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 3) return Napi::Boolean::New(env, false);
  std::string name = info[0].IsString() ? info[0].As<Napi::String>().Utf8Value() : std::string();
  uint32_t width = info[1].IsNumber() ? info[1].As<Napi::Number>().Uint32Value() : 0;
  uint32_t height = info[2].IsNumber() ? info[2].As<Napi::Number>().Uint32Value() : 0;
  if (name.empty() || width == 0 || height == 0) return Napi::Boolean::New(env, false);
  {
    std::lock_guard<std::mutex> lock(g_frameMutex);
    g_frameName = name;
    g_frameWidth = width;
    g_frameHeight = height;
  }
  {
    // The editor window moves and resizes without telling us, and the pump can
    // no longer re-assert this itself, so do it here on the UI thread.
    std::lock_guard<std::mutex> lock(g_surfaceMutex);
    g_primary.Reposition();
  }
  StartPumpThread();
  return Napi::Boolean::New(env, true);
}

Napi::Value StartPump(const Napi::CallbackInfo& info) {
  StartPumpThread();
  return Napi::Boolean::New(info.Env(), true);
}

Napi::Value Status(const Napi::CallbackInfo& info) {
  // The pump thread writes g_primary (sharedName_, swapchain size, counters)
  // under g_surfaceMutex, so read it under the same lock.
  std::lock_guard<std::mutex> lock(g_surfaceMutex);
  return StatusObject(info.Env(), g_primary);
}

Napi::Value StopPump(const Napi::CallbackInfo& info) {
  // Joins the pump thread. Must happen before Detach tears the swapchain down,
  // otherwise the pump could present against a released device.
  StopPumpThread();
  {
    std::lock_guard<std::mutex> lock(g_frameMutex);
    g_frameName.clear();
    g_frameWidth = 0;
    g_frameHeight = 0;
  }
  return Napi::Boolean::New(info.Env(), true);
}

// Colour and size constants mirror native_preview_addon.mm exactly so the
// editor chrome is identical on both platforms.
// Centre is in normalized 0..1 space; the handle size stays in pixels (the
// shader does its shape maths in pixels, as Metal's point sprites did), so the
// quad's half-extent has to be converted into normalized units here.
void PushQuad(std::vector<OverlayVertex>& out, float cx, float cy,
              const float fill[4], const float border[4],
              float sizePx, float borderPx, float kind, float scale,
              float viewW, float viewH) {
  const float halfX = (sizePx * 0.5f) / (std::max)(1.0f, viewW);
  const float halfY = (sizePx * 0.5f) / (std::max)(1.0f, viewH);
  const float ux[6] = {0, 1, 0, 1, 1, 0};
  const float uy[6] = {0, 0, 1, 0, 1, 1};
  for (int i = 0; i < 6; i++) {
    OverlayVertex v = {};
    v.x = cx + (ux[i] - 0.5f) * 2.0f * halfX;
    v.y = cy + (uy[i] - 0.5f) * 2.0f * halfY;
    v.u = ux[i];
    v.v = uy[i];
    memcpy(v.color, fill, sizeof(float) * 4);
    memcpy(v.border, border, sizeof(float) * 4);
    v.style[0] = sizePx; v.style[1] = borderPx; v.style[2] = kind; v.style[3] = scale;
    out.push_back(v);
  }
}

bool ReadPoint(const Napi::Object& obj, float* x, float* y) {
  if (!obj.Has("x") || !obj.Has("y")) return false;
  Napi::Value vx = obj.Get("x");
  Napi::Value vy = obj.Get("y");
  if (!vx.IsNumber() || !vy.IsNumber()) return false;
  *x = vx.As<Napi::Number>().FloatValue();
  *y = vy.As<Napi::Number>().FloatValue();
  return true;
}

Napi::Value SetOverlay(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  const float lineColor[4] = {0.72f, 0.43f, 1.0f, 0.9f};
  const float meshColor[4] = {1.0f, 0.0f, 0.67f, 1.0f};
  const float white[4] = {1.0f, 1.0f, 1.0f, 1.0f};
  const float darkFill[4] = {0.055f, 0.065f, 0.085f, 0.96f};
  const float lilac[4] = {0.73f, 0.53f, 0.99f, 1.0f};
  const float cyan[4] = {0.0f, 0.67f, 1.0f, 1.0f};
  const float scaleCyan[4] = {0.0f, 0.8f, 1.0f, 1.0f};

  std::vector<OverlayVertex> lines;
  std::vector<OverlayVertex> points;
  float s = 1.0f;
  float viewW = 0.0f;
  float viewH = 0.0f;
  {
    // The pump resizes the swapchain under g_surfaceMutex.
    std::lock_guard<std::mutex> lock(g_surfaceMutex);
    s = g_primary.overlayScale();
    viewW = (float)g_primary.viewWidth();
    viewH = (float)g_primary.viewHeight();
  }

  Napi::Object overlay;
  for (size_t i = 0; i < info.Length(); i++) {
    if (!info[i].IsObject() || info[i].IsBuffer()) continue;
    Napi::Object candidate = info[i].As<Napi::Object>();
    if (candidate.Has("lines") || candidate.Has("points") || candidate.Has("handles")) {
      overlay = candidate;
      break;
    }
  }
  if (overlay.IsEmpty()) {
    std::lock_guard<std::mutex> lock(g_surfaceMutex);
    g_primary.SetOverlay(lines, points);
    return StatusObject(env, g_primary);
  }

  if (overlay.Has("lines") && overlay.Get("lines").IsArray()) {
    Napi::Array arr = overlay.Get("lines").As<Napi::Array>();
    for (uint32_t i = 0; i < arr.Length(); i++) {
      Napi::Value item = arr.Get(i);
      float px, py;
      if (!item.IsObject() || !ReadPoint(item.As<Napi::Object>(), &px, &py)) continue;
      OverlayVertex v = {};
      v.x = px; v.y = py; v.u = 0.5f; v.v = 0.5f;
      memcpy(v.color, lineColor, sizeof(lineColor));
      memcpy(v.border, lineColor, sizeof(lineColor));
      v.style[0] = 1.0f; v.style[1] = 0.0f; v.style[2] = -1.0f; v.style[3] = s;
      lines.push_back(v);
    }
  }

  if (overlay.Has("points") && overlay.Get("points").IsArray()) {
    Napi::Array arr = overlay.Get("points").As<Napi::Array>();
    for (uint32_t i = 0; i < arr.Length(); i++) {
      Napi::Value item = arr.Get(i);
      float px, py;
      if (!item.IsObject() || !ReadPoint(item.As<Napi::Object>(), &px, &py)) continue;
      PushQuad(points, px, py, meshColor, white, 12.0f * s, 2.0f, 0.0f, s, viewW, viewH);
    }
  }

  if (overlay.Has("handles") && overlay.Get("handles").IsArray()) {
    Napi::Array arr = overlay.Get("handles").As<Napi::Array>();
    for (uint32_t i = 0; i < arr.Length(); i++) {
      Napi::Value item = arr.Get(i);
      float px, py;
      if (!item.IsObject()) continue;
      Napi::Object h = item.As<Napi::Object>();
      if (!ReadPoint(h, &px, &py)) continue;
      std::string kind = h.Has("kind") && h.Get("kind").IsString()
                             ? h.Get("kind").As<Napi::String>().Utf8Value()
                             : std::string();
      const float* fill = darkFill;
      const float* border = white;
      float size = 20.0f, shape = 1.0f;
      if (kind == "edge-horizontal") { fill = cyan; size = 40.0f; shape = 2.0f; }
      else if (kind == "edge-vertical") { fill = cyan; size = 40.0f; shape = 3.0f; }
      else if (kind == "move") { border = lilac; size = 36.0f; shape = 4.0f; }
      else if (kind == "rotate") { border = meshColor; size = 28.0f; shape = 5.0f; }
      else if (kind == "scale") { border = scaleCyan; size = 28.0f; shape = 6.0f; }
      else { fill = lilac; }
      PushQuad(points, px, py, fill, border, size * s, 2.0f, shape, s, viewW, viewH);
    }
  }

  std::lock_guard<std::mutex> lock(g_surfaceMutex);
  g_primary.SetOverlay(lines, points);
  return StatusObject(env, g_primary);
}

// monitorAttach(name, hwndBuffer, rect) — deck monitors and native slice output.
Napi::Value MonitorAttach(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 2 || !info[0].IsString()) return Napi::Boolean::New(env, false);
  std::string name = info[0].As<Napi::String>().Utf8Value();
  HWND host = HwndFromBuffer(info[1]);
  Rect rect;
  if (info.Length() > 2 && info[2].IsObject()) rect = RectFromObject(info[2].As<Napi::Object>());
  if (!host) {
    g_lastError = "monitor host handle was not a usable HWND buffer";
    return Napi::Boolean::New(env, false);
  }
  std::string error;
  bool ok;
  std::shared_ptr<MonitorEntry> entry;
  {
    std::lock_guard<std::mutex> lock(g_monitorMutex);
    std::shared_ptr<MonitorEntry>& slot = g_monitors[name];
    if (!slot) slot = std::make_shared<MonitorEntry>();
    entry = slot;
  }
  {
    std::lock_guard<std::mutex> lock(entry->mutex);
    ok = entry->surface.Attach(host, rect, &error);
  }
  if (!ok) {
    g_lastError = error;
    return Napi::Boolean::New(env, false);
  }
  g_lastError.clear();
  return Napi::Boolean::New(env, true);
}

Napi::Value MonitorSetSharedTexture(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 4 || !info[0].IsString()) return Napi::Boolean::New(env, false);
  std::string name = info[0].As<Napi::String>().Utf8Value();
  std::string shared = info[1].IsString() ? info[1].As<Napi::String>().Utf8Value() : std::string();
  uint32_t width = info[2].IsNumber() ? info[2].As<Napi::Number>().Uint32Value() : 0;
  uint32_t height = info[3].IsNumber() ? info[3].As<Napi::Number>().Uint32Value() : 0;
  std::string error;
  bool ok;
  std::shared_ptr<MonitorEntry> entry = FindMonitor(name);
  if (!entry) return Napi::Boolean::New(env, false);
  {
    std::lock_guard<std::mutex> lock(entry->mutex);
    // Presented from the JS thread, so syncInterval 0 — blocking here would
    // stall the Electron main thread.
    ok = entry->surface.Present(shared, width, height, 0, /*allowReposition=*/true, &error);
  }
  if (!ok) {
    g_lastError = error;
    return Napi::Boolean::New(env, false);
  }
  g_lastError.clear();
  return Napi::Boolean::New(env, true);
}

// monitorSetSharedTextureSource(name, sharedName, width, height) — the
// texture the monitor pump presents for this monitor at every vblank, off the
// JS thread. Call again when the texture changes; each call also re-places
// the monitor behind its host, which the pump cannot do itself.
Napi::Value MonitorSetSharedTextureSource(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 4 || !info[0].IsString()) return Napi::Boolean::New(env, false);
  std::string name = info[0].As<Napi::String>().Utf8Value();
  MonitorSource source;
  source.sharedName = info[1].IsString() ? info[1].As<Napi::String>().Utf8Value() : std::string();
  source.width = info[2].IsNumber() ? info[2].As<Napi::Number>().Uint32Value() : 0;
  source.height = info[3].IsNumber() ? info[3].As<Napi::Number>().Uint32Value() : 0;
  if (source.sharedName.empty() || source.width == 0 || source.height == 0) return Napi::Boolean::New(env, false);
  std::shared_ptr<MonitorEntry> entry = FindMonitor(name);
  if (!entry) return Napi::Boolean::New(env, false);
  {
    std::lock_guard<std::mutex> lock(entry->mutex);
    if (!entry->surface.attached()) return Napi::Boolean::New(env, false);
    entry->source = source;
    entry->hasSource = true;
    entry->surface.Reposition();
  }
  StartMonitorPump(name);
  return Napi::Boolean::New(env, true);
}

// monitorPumpStatus() — frames and failures of the monitor pump, for logs.
Napi::Value MonitorPumpStatus(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  Napi::Object out = Napi::Object::New(env);
  const size_t pumps = RunningMonitorPumps();
  out.Set("running", Napi::Boolean::New(env, pumps > 0));
  out.Set("pumps", Napi::Number::New(env, (double)pumps));
  out.Set("framesPresented", Napi::Number::New(env, (double)g_monitorPumpFrames.load()));
  out.Set("failures", Napi::Number::New(env, (double)g_monitorPumpFailures.load()));
  out.Set("busy", Napi::Number::New(env, (double)g_monitorPumpBusy.load()));
  size_t sources = 0;
  for (auto& entry : AllMonitors()) {
    std::lock_guard<std::mutex> lock(entry->mutex);
    if (entry->hasSource) sources++;
  }
  out.Set("sources", Napi::Number::New(env, (double)sources));
  const std::string lastError = PumpError(&g_monitorPumpLastError);
  if (!lastError.empty()) out.Set("lastError", Napi::String::New(env, lastError));
  return out;
}

// setAdapterLuid(hex) — the render core's adapter (16 hex digits, HighPart
// first). Surfaces whose device is on another adapter remake it on next use.
Napi::Value SetAdapterLuid(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  const std::string hex = info.Length() > 0 && info[0].IsString()
                              ? info[0].As<Napi::String>().Utf8Value()
                              : std::string();
  LUID luid = {};
  if (!ParseLuidHex(hex, &luid)) return Napi::Boolean::New(env, false);
  std::lock_guard<std::mutex> lock(g_adapterMutex);
  if (!g_adapterLuidSet || !SameLuid(g_adapterLuid, luid)) {
    g_adapterLuid = luid;
    g_adapterLuidSet = true;
    g_adapterGeneration.fetch_add(1);
  }
  return Napi::Boolean::New(env, true);
}

// setFrameCounter(name) — the core's completed-frame counter (shared memory
// name from the core's texture metadata). Opening it lets the pumps skip
// vblanks that would only copy the same frame again.
Napi::Value SetFrameCounter(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  const std::string name = info.Length() > 0 && info[0].IsString()
                               ? info[0].As<Napi::String>().Utf8Value()
                               : std::string();
  if (name.empty()) return Napi::Boolean::New(env, false);
  std::lock_guard<std::mutex> lock(g_frameCounterMutex);
  if (g_frameCounterView && name == g_frameCounterName) return Napi::Boolean::New(env, true);
  CloseFrameCounterLocked();
  const std::wstring wide = Widen(name);
  HANDLE mapping = OpenFileMappingW(FILE_MAP_READ, FALSE, wide.c_str());
  if (!mapping) return Napi::Boolean::New(env, false);
  void* view = MapViewOfFile(mapping, FILE_MAP_READ, 0, 0, 16);
  if (!view) {
    CloseHandle(mapping);
    return Napi::Boolean::New(env, false);
  }
  g_frameCounterMapping = mapping;
  g_frameCounterView = (const volatile uint8_t*)view;
  g_frameCounterName = name;
  return Napi::Boolean::New(env, true);
}

// monitorRestack() — keep every deck/slice monitor directly behind its host.
Napi::Value MonitorRestack(const Napi::CallbackInfo& info) {
  for (auto& entry : AllMonitors()) {
    std::lock_guard<std::mutex> lock(entry->mutex);
    entry->surface.Restack();
  }
  return Napi::Boolean::New(info.Env(), true);
}

// restackIfDisplaced() — the timer check behind every underlay: put the
// editor's backdrop and the monitors back directly behind their hosts if
// another window came between them or a host moved. A surface whose lock is
// busy this tick is checked on the next one.
Napi::Value RestackIfDisplaced(const Napi::CallbackInfo& info) {
  {
    std::unique_lock<std::mutex> lock(g_surfaceMutex, std::try_to_lock);
    if (lock.owns_lock()) g_primary.RestackIfDisplaced();
  }
  for (auto& entry : AllMonitors()) {
    std::unique_lock<std::mutex> lock(entry->mutex, std::try_to_lock);
    if (lock.owns_lock()) entry->surface.RestackIfDisplaced();
  }
  return Napi::Boolean::New(info.Env(), true);
}

Napi::Value MonitorDetach(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 1 || !info[0].IsString()) return Napi::Boolean::New(env, false);
  std::string name = info[0].As<Napi::String>().Utf8Value();
  std::shared_ptr<MonitorEntry> entry;
  {
    std::lock_guard<std::mutex> lock(g_monitorMutex);
    auto it = g_monitors.find(name);
    if (it != g_monitors.end()) {
      entry = it->second;
      g_monitors.erase(it);
    }
  }
  const bool found = entry != nullptr;
  if (entry) {
    // Here, on the UI thread that made the window: the pump may still hold
    // the entry and would otherwise destroy it, window and all, on its own.
    std::lock_guard<std::mutex> lock(entry->mutex);
    entry->hasSource = false;
    entry->surface.Detach();
  }
  // Outside the locks: the pump takes the monitor's to finish its round.
  StopMonitorPump(name);
  return Napi::Boolean::New(env, found);
}

// The core's named output texture as an NT handle owned by this process,
// for Electron's sharedTexture.importSharedTexture (Stage Sim / Map Sim).
// Arg: { name: string }. Returns a Buffer holding the HANDLE, or null.
// The caller closes it with closeSharedNtHandle once Electron lets go.
Napi::Value OpenSharedNtHandle(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 1 || !info[0].IsObject()) return env.Null();
  Napi::Object args = info[0].As<Napi::Object>();
  if (!args.Has("name") || !args.Get("name").IsString()) return env.Null();
  std::string name = args.Get("name").As<Napi::String>().Utf8Value();
  if (name.empty()) return env.Null();
  LUID luid = {};
  uint64_t generation = 0;
  const bool haveLuid = PublishedAdapterLuid(&luid, &generation);
  std::string error;
  std::shared_ptr<SharedDevice> device = AcquireSharedDevice(haveLuid ? &luid : nullptr, &error);
  if (!device || !device->device1) {
    printf("[DXGIPreview] openSharedNtHandle: %s\n", error.c_str());
    return env.Null();
  }
  std::wstring wide = Widen(name);
  ID3D11Texture2D* texture = nullptr;
  HRESULT hr = device->device1->OpenSharedResourceByName(
      wide.c_str(), DXGI_SHARED_RESOURCE_READ, __uuidof(ID3D11Texture2D), (void**)&texture);
  if (FAILED(hr) || !texture) {
    printf("[DXGIPreview] openSharedNtHandle: OpenSharedResourceByName(\"%s\") failed hr=0x%s\n",
           name.c_str(), HexOfHr(hr).c_str());
    return env.Null();
  }
  IDXGIResource1* resource = nullptr;
  HANDLE handle = nullptr;
  hr = texture->QueryInterface(__uuidof(IDXGIResource1), (void**)&resource);
  if (SUCCEEDED(hr) && resource) {
    hr = resource->CreateSharedHandle(nullptr, DXGI_SHARED_RESOURCE_READ, nullptr, &handle);
    resource->Release();
  }
  texture->Release();
  if (FAILED(hr) || !handle) {
    printf("[DXGIPreview] openSharedNtHandle: CreateSharedHandle failed hr=0x%s\n", HexOfHr(hr).c_str());
    return env.Null();
  }
  uint64_t value = (uint64_t)(uintptr_t)handle;
  return Napi::Buffer<uint8_t>::Copy(env, reinterpret_cast<uint8_t*>(&value), sizeof(value));
}

Napi::Value CloseSharedNtHandle(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 1 || !info[0].IsBuffer()) return Napi::Boolean::New(env, false);
  Napi::Buffer<uint8_t> buf = info[0].As<Napi::Buffer<uint8_t>>();
  if (buf.Length() < sizeof(uint64_t)) return Napi::Boolean::New(env, false);
  uint64_t value = 0;
  memcpy(&value, buf.Data(), sizeof(value));
  if (!value) return Napi::Boolean::New(env, false);
  return Napi::Boolean::New(env, CloseHandle((HANDLE)(uintptr_t)value) != 0);
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("readSharedTexturePixels", Napi::Function::New(env, ghost_readback::Read));
  exports.Set("openSharedNtHandle", Napi::Function::New(env, OpenSharedNtHandle));
  exports.Set("closeSharedNtHandle", Napi::Function::New(env, CloseSharedNtHandle));
  exports.Set("releaseReadback", Napi::Function::New(env, ghost_readback::Release));
  env.AddCleanupHook([]() { ghost_readback::capture.Reset(); });
  // A joinable std::thread left at exit terminates the process: the editor
  // preview's pump as much as the monitors', when the app quits without
  // stopPump or detach having run.
  env.AddCleanupHook([]() {
    StopPumpThread();
    StopAllMonitorPumps();
  });
  exports.Set("stabilizeHost", Napi::Function::New(env, StabilizeHost));
  exports.Set("attach", Napi::Function::New(env, Attach));
  exports.Set("update", Napi::Function::New(env, Update));
  exports.Set("detach", Napi::Function::New(env, Detach));
  exports.Set("presentSharedTexture", Napi::Function::New(env, PresentSharedTexture));
  exports.Set("setSharedTexture", Napi::Function::New(env, SetSharedTexture));
  exports.Set("startPump", Napi::Function::New(env, StartPump));
  exports.Set("status", Napi::Function::New(env, Status));
  exports.Set("stopPump", Napi::Function::New(env, StopPump));
  exports.Set("setOverlay", Napi::Function::New(env, SetOverlay));
  exports.Set("stabilizeHost", Napi::Function::New(env, StabilizeHost));
  exports.Set("monitorAttach", Napi::Function::New(env, MonitorAttach));
  exports.Set("monitorSetSharedTexture", Napi::Function::New(env, MonitorSetSharedTexture));
  exports.Set("monitorSetSharedTextureSource", Napi::Function::New(env, MonitorSetSharedTextureSource));
  exports.Set("monitorPumpStatus", Napi::Function::New(env, MonitorPumpStatus));
  exports.Set("monitorDetach", Napi::Function::New(env, MonitorDetach));
  exports.Set("monitorRestack", Napi::Function::New(env, MonitorRestack));
  exports.Set("restackIfDisplaced", Napi::Function::New(env, RestackIfDisplaced));
  exports.Set("setAdapterLuid", Napi::Function::New(env, SetAdapterLuid));
  exports.Set("setFrameCounter", Napi::Function::New(env, SetFrameCounter));
  env.AddCleanupHook([]() {
    std::lock_guard<std::mutex> lock(g_frameCounterMutex);
    CloseFrameCounterLocked();
  });
  exports.Set("platform", Napi::String::New(env, "win32"));
  return exports;
}

}  // namespace

NODE_API_MODULE(dxgi_preview_addon, Init)
