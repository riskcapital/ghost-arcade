/*
 * Thin C shim over libfreenect for ga-depthd.
 *
 * Keeps libfreenect's structs (frame modes are returned by value, enums are
 * plain ints) on the C side, so the Rust side only sees a handle and a few
 * integer calls. Callbacks fire inside ga_kn_poll on the caller's thread and
 * copy into this handle's buffers, so no locking is needed.
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if defined(_WIN32)
#include <windows.h>
#else
#include <sys/time.h>
#endif
#include "libfreenect.h"
#if defined(__APPLE__)
#include <pthread/qos.h>
#endif

/* Windows needs a driver step the other platforms do not: say so whenever
   the Kinect cannot be found or opened. */
#if defined(_WIN32)
#define GA_HINT " (on Windows the Kinect needs the libusbK driver, installed with Zadig, and its power adapter plugged in)"
#else
#define GA_HINT ""
#endif

#define GA_W 640
#define GA_H 480

typedef struct {
    freenect_context *ctx;
    freenect_device *dev;
    uint16_t depth[GA_W * GA_H];
    uint8_t video[GA_W * GA_H * 3];
    uint64_t depth_frames, video_frames;
    uint32_t depth_ts, video_ts;
    int has_motor;
    int video_started;
    char serial[64];
} ga_kn;

/* libfreenect logs lost isochronous packets and stream resyncs at info and
   notice level; count them so the helper can report USB health. */
static uint64_t g_lost_msgs, g_lost_pkts, g_resyncs;
static void log_cb(freenect_context *ctx, freenect_loglevel level, const char *msg) {
    (void)ctx; (void)level;
    const char *p = strstr(msg, "Lost ");
    if (p && strstr(msg, "packets") && !strstr(msg, "total")) {
        g_lost_msgs++;
        g_lost_pkts += (uint64_t)atoi(p + 5);
    }
    if (strstr(msg, "resyncing")) g_resyncs++;
}
void ga_kn_usb_counters(uint64_t *lost_msgs, uint64_t *lost_pkts, uint64_t *resyncs) {
    *lost_msgs = g_lost_msgs; *lost_pkts = g_lost_pkts; *resyncs = g_resyncs;
}
/* The USB event loop runs on the calling thread: give it the highest QoS so
   a busy machine does not starve the isochronous transfers. */
void ga_kn_boost_thread(void) {
#if defined(__APPLE__)
    pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
#elif defined(_WIN32)
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
#endif
}

static void depth_cb(freenect_device *dev, void *data, uint32_t ts) {
    ga_kn *k = (ga_kn *)freenect_get_user(dev);
    memcpy(k->depth, data, sizeof(k->depth));
    k->depth_ts = ts;
    k->depth_frames++;
}

static void video_cb(freenect_device *dev, void *data, uint32_t ts) {
    ga_kn *k = (ga_kn *)freenect_get_user(dev);
    memcpy(k->video, data, sizeof(k->video));
    k->video_ts = ts;
    k->video_frames++;
}

static void set_err(char *err, size_t cap, const char *msg) {
    if (err && cap) { strncpy(err, msg, cap - 1); err[cap - 1] = 0; }
}

int ga_kn_count(void) {
    freenect_context *ctx = NULL;
    if (freenect_init(&ctx, NULL) < 0) return -1;
    freenect_select_subdevices(ctx, FREENECT_DEVICE_CAMERA);
    int n = freenect_num_devices(ctx);
    freenect_shutdown(ctx);
    return n;
}

static int try_open(ga_kn *k, int index, int subdevs) {
    if (freenect_init(&k->ctx, NULL) < 0) { k->ctx = NULL; return -1; }
    freenect_set_log_callback(k->ctx, log_cb);
    freenect_set_log_level(k->ctx, FREENECT_LOG_INFO);
    freenect_select_subdevices(k->ctx, (freenect_device_flags)subdevs);
    if (freenect_num_devices(k->ctx) <= index) { freenect_shutdown(k->ctx); k->ctx = NULL; return -2; }
    if (freenect_open_device(k->ctx, &k->dev, index) < 0) { freenect_shutdown(k->ctx); k->ctx = NULL; k->dev = NULL; return -3; }
    return 0;
}

void *ga_kn_open(int index, int want_video, int registered, char *err, size_t errcap) {
    ga_kn *k = (ga_kn *)calloc(1, sizeof(ga_kn));
    if (!k) { set_err(err, errcap, "out of memory"); return NULL; }
    /* Motor + camera first (tilt and LED); model 1473 / K4W can refuse the
       motor without the audio firmware, so fall back to the camera alone. */
    int rc = try_open(k, index, FREENECT_DEVICE_MOTOR | FREENECT_DEVICE_CAMERA);
    if (rc == 0) k->has_motor = 1;
    else if (rc == -3) rc = try_open(k, index, FREENECT_DEVICE_CAMERA);
    if (rc != 0) {
        set_err(err, errcap, rc == -1 ? "libusb init failed" : rc == -2 ? "no Kinect found" GA_HINT : "could not open the Kinect (in use, or no permission)" GA_HINT);
        free(k);
        return NULL;
    }
    freenect_set_user(k->dev, k);

    struct freenect_device_attributes *attrs = NULL;
    if (freenect_list_device_attributes(k->ctx, &attrs) > 0) {
        struct freenect_device_attributes *a = attrs;
        for (int i = 0; a && i < index; i++) a = a->next;
        if (a && a->camera_serial) { strncpy(k->serial, a->camera_serial, sizeof(k->serial) - 1); }
        freenect_free_device_attributes(attrs);
    }

    /* Registered: depth in mm, re-projected onto the RGB camera's pixels, so
       depth and colour line up. Unregistered: the IR camera's own view. */
    freenect_frame_mode dm = freenect_find_depth_mode(FREENECT_RESOLUTION_MEDIUM, registered ? FREENECT_DEPTH_REGISTERED : FREENECT_DEPTH_MM);
    if (!dm.is_valid || freenect_set_depth_mode(k->dev, dm) < 0) { set_err(err, errcap, "depth mode (mm) not supported"); goto fail; }
    freenect_set_depth_callback(k->dev, depth_cb);
    if (freenect_start_depth(k->dev) < 0) { set_err(err, errcap, "could not start depth"); goto fail; }
    if (want_video) {
        freenect_frame_mode vm = freenect_find_video_mode(FREENECT_RESOLUTION_MEDIUM, FREENECT_VIDEO_RGB);
        if (vm.is_valid && freenect_set_video_mode(k->dev, vm) >= 0) {
            freenect_set_video_callback(k->dev, video_cb);
            k->video_started = freenect_start_video(k->dev) >= 0;
        }
    }
    if (k->has_motor) freenect_set_led(k->dev, LED_GREEN);
    return k;
fail:
    freenect_close_device(k->dev);
    freenect_shutdown(k->ctx);
    free(k);
    return NULL;
}

/* Returns <0 on a USB error (unplugged, etc.). */
int ga_kn_poll(void *h, int timeout_ms) {
    ga_kn *k = (ga_kn *)h;
    struct timeval tv = { timeout_ms / 1000, (timeout_ms % 1000) * 1000 };
    return freenect_process_events_timeout(k->ctx, &tv);
}

const uint16_t *ga_kn_depth(void *h, uint64_t *frames, uint32_t *ts) {
    ga_kn *k = (ga_kn *)h; *frames = k->depth_frames; *ts = k->depth_ts; return k->depth;
}
const uint8_t *ga_kn_video(void *h, uint64_t *frames, uint32_t *ts) {
    ga_kn *k = (ga_kn *)h; *frames = k->video_frames; *ts = k->video_ts; return k->video;
}
/* Stop and start the RGB stream again: after an abrupt close (a killed
   helper) the camera sometimes comes back with depth but no colour. */
int ga_kn_restart_video(void *h) {
    ga_kn *k = (ga_kn *)h;
    freenect_stop_video(k->dev);
    freenect_frame_mode vm = freenect_find_video_mode(FREENECT_RESOLUTION_MEDIUM, FREENECT_VIDEO_RGB);
    if (!vm.is_valid || freenect_set_video_mode(k->dev, vm) < 0) return -1;
    freenect_set_video_callback(k->dev, video_cb);
    k->video_started = freenect_start_video(k->dev) >= 0;
    return k->video_started ? 0 : -1;
}
const char *ga_kn_serial(void *h) { return ((ga_kn *)h)->serial; }
int ga_kn_has_motor(void *h) { return ((ga_kn *)h)->has_motor; }
int ga_kn_video_started(void *h) { return ((ga_kn *)h)->video_started; }
int ga_kn_set_tilt(void *h, double deg) { ga_kn *k = (ga_kn *)h; return k->has_motor ? freenect_set_tilt_degs(k->dev, deg) : -1; }
int ga_kn_set_led(void *h, int led) { ga_kn *k = (ga_kn *)h; return k->has_motor ? freenect_set_led(k->dev, (freenect_led_options)led) : -1; }

void ga_kn_close(void *h) {
    ga_kn *k = (ga_kn *)h;
    if (!k) return;
    if (k->dev) {
        if (k->has_motor) freenect_set_led(k->dev, LED_BLINK_GREEN);
        freenect_stop_depth(k->dev);
        freenect_stop_video(k->dev);
        freenect_close_device(k->dev);
    }
    if (k->ctx) freenect_shutdown(k->ctx);
    free(k);
}
