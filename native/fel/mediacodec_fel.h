/* SPDX-License-Identifier: GPL-3.0-or-later
 * Felzy's optional Fire TV AV bridge. Included by mediacodecdec.c only.
 * Loaded dynamically so the unmodified decoder remains usable without it.
 */
#include <dlfcn.h>
#include <pthread.h>
#ifdef __ANDROID__
#include <sys/system_properties.h>
#include "libavutil/time.h"
#endif
#include "dvfelplay.h"

typedef struct FelzyFel {
    void *library;
    dvfp *handle;
    int decided, pending;
    int need_initialization;
    pthread_mutex_t mutex;
    int lock_ready, disabled, flush_in_place;
    int (*available)(void);
    int (*probe)(const uint8_t *, size_t, struct dvfp_rpu_info *);
    dvfp *(*open)(int, int, int);
    int (*filter)(dvfp *, const uint8_t *, size_t, const uint8_t **, size_t *);
    void (*commit)(dvfp *, int64_t);
    void (*drop)(dvfp *);
    void (*flush)(dvfp *);
    void (*note_bl_release)(dvfp *, int64_t, int64_t);
    void (*close)(dvfp *);
} FelzyFel;

static void felzy_fel_lock(FelzyFel *f) { if (f->lock_ready) pthread_mutex_lock(&f->mutex); }
static void felzy_fel_unlock(FelzyFel *f) { if (f->lock_ready) pthread_mutex_unlock(&f->mutex); }

static void felzy_fel_drop_locked(FelzyFel *f)
{
    if (f->pending) f->drop(f->handle);
    f->pending = 0;
}

static void felzy_fel_drop(void *opaque)
{
    FelzyFel *f = opaque;
    felzy_fel_lock(f);
    felzy_fel_drop_locked(f);
    felzy_fel_unlock(f);
}

static void felzy_fel_commit(void *opaque, int64_t codec_pts)
{
    FelzyFel *f = opaque;
    felzy_fel_lock(f);
    if (f->pending) f->commit(f->handle, codec_pts);
    f->pending = 0;
    felzy_fel_unlock(f);
}

static void felzy_fel_stop_locked(FelzyFel *f)
{
    felzy_fel_drop_locked(f);
    if (f->handle) {
        f->close(f->handle);
        f->handle = NULL;
        av_log(NULL, AV_LOG_WARNING, "[felzy-fel] Compositor stopped before BL surface/codec invalidation\n");
    }
    f->need_initialization = 1;
}

static void felzy_fel_quiesce(void *opaque)
{
    FelzyFel *f = opaque;
    felzy_fel_lock(f);
    felzy_fel_stop_locked(f);
    /* A surface replacement can run outside the input thread. Do not reopen
     * against the old/placeholder surface; use compatibility until reinit. */
    f->disabled = f->decided = 1;
    felzy_fel_unlock(f);
}

static void felzy_fel_flush(void *opaque, int phase, int64_t drain_until_us)
{
    FelzyFel *f = opaque;
    felzy_fel_lock(f);
    if (f->flush_in_place) {
        if (phase == 2 && f->handle && !f->disabled) {
            /* Leave the old BL/EL pairing alive through the last scheduled presentation. */
#ifdef __ANDROID__
            int64_t wait_us = drain_until_us - av_gettime_relative();
            if (wait_us > 0) {
                if (wait_us > 125000) wait_us = 125000;
                av_log(NULL, AV_LOG_INFO, "[felzy-fel] Onn draining old frame for %d us\n", (int)wait_us);
                av_usleep((unsigned)wait_us);
            }
#else
            (void)drain_until_us;
#endif
        } else if (phase == 0) {
            felzy_fel_drop_locked(f);
        } else if (phase == 1 && f->handle && !f->disabled) {
            /* S7D: match Kodi's BL-first reset, keeping the FEL session alive. */
            f->flush(f->handle);
            f->need_initialization = 1;
            av_log(NULL, AV_LOG_INFO, "[felzy-fel] Onn FEL queues flushed after MediaCodec\n");
        }
    } else if (phase == 0) {
        /* Fire's vsync hook can still reference BL metadata before codec flush. */
        felzy_fel_stop_locked(f);
        if (!f->disabled) f->decided = 0;
    }
    felzy_fel_unlock(f);
}

static void felzy_fel_render(void *opaque, int64_t pts, int64_t present_ns)
{
    FelzyFel *f = opaque;
    if (!f->flush_in_place || !f->note_bl_release) return;
    felzy_fel_lock(f);
    if (f->handle && !f->disabled) f->note_bl_release(f->handle, pts, present_ns);
    felzy_fel_unlock(f);
}

/* Keep wrapped EL parameter sets from hvcC/Annex-B codec initialization.
 * They must reach the EL decoder after open and after every seek.
 */
static int felzy_fel_initialization(AVCodecContext *avctx, AVPacket *pkt)
{
    const uint8_t *extra = avctx->extradata;
    size_t length = avctx->extradata_size, pos = 0, used = 0;
    AVBufferRef *buffer;
    if (!extra || !length) return 0;
    if (avctx->extradata_size < 0 || pkt->size < 0 ||
        pkt->size > INT_MAX - AV_INPUT_BUFFER_PADDING_SIZE ||
        length > (size_t)(INT_MAX - pkt->size - AV_INPUT_BUFFER_PADDING_SIZE))
        return AVERROR_INVALIDDATA;
    if (extra[0] == 1 && length < 23) return AVERROR_INVALIDDATA;
    buffer = av_buffer_alloc(length + pkt->size + AV_INPUT_BUFFER_PADDING_SIZE);
    if (!buffer) return AVERROR(ENOMEM);
    if (length >= 23 && extra[0] == 1) {
        unsigned arrays = extra[22];
        pos = 23;
        while (arrays--) {
            unsigned type, count;
            if (length - pos < 3) goto invalid;
            type = extra[pos++] & 63;
            count = AV_RB16(extra + pos); pos += 2;
            while (count--) {
                unsigned size;
                if (length - pos < 2) goto invalid;
                size = AV_RB16(extra + pos); pos += 2;
                if (size < 2 || size > length - pos) goto invalid;
                /* Output adds four bytes in place of a two-byte length.
                 * Grow for unusually dense hvcC arrays rather than assuming
                 * that the record's fixed header covers that difference. */
                if (type == 63) {
                    if (used + size + 4 > (size_t)(INT_MAX - pkt->size - AV_INPUT_BUFFER_PADDING_SIZE))
                        goto invalid;
                    if (av_buffer_realloc(&buffer, used + size + 4 + pkt->size + AV_INPUT_BUFFER_PADDING_SIZE) < 0)
                        goto nomem;
                    AV_WB32(buffer->data + used, 1); used += 4;
                    memcpy(buffer->data + used, extra + pos, size); used += size;
                }
                pos += size;
            }
        }
    } else {
        while (pos + 3 < length) {
            size_t start, end;
            if (extra[pos] || extra[pos + 1] ||
                !(extra[pos + 2] == 1 || (!extra[pos + 2] && extra[pos + 3] == 1))) {
                pos++; continue;
            }
            start = pos;
            pos += extra[pos + 2] == 1 ? 3 : 4;
            if (length - pos < 2) goto invalid;
            end = pos + 2;
            while (end + 3 < length && !(extra[end] == 0 && extra[end + 1] == 0 &&
                   (extra[end + 2] == 1 || (extra[end + 2] == 0 && extra[end + 3] == 1)))) end++;
            if (end + 3 >= length) end = length;
            if (((extra[pos] >> 1) & 63) == 63) {
                memcpy(buffer->data + used, extra + start, end - start);
                used += end - start;
            }
            pos = end;
        }
    }
    if (used) {
        memcpy(buffer->data + used, pkt->data, pkt->size);
        memset(buffer->data + used + pkt->size, 0, AV_INPUT_BUFFER_PADDING_SIZE);
        av_buffer_unref(&pkt->buf);
        pkt->buf = buffer;
        pkt->data = buffer->data;
        pkt->size += used;
    } else av_buffer_unref(&buffer);
    return 0;
invalid:
    av_buffer_unref(&buffer);
    return AVERROR_INVALIDDATA;
nomem:
    av_buffer_unref(&buffer);
    return AVERROR(ENOMEM);
}

static void felzy_fel_close(FelzyFel *f)
{
    felzy_fel_lock(f);
    felzy_fel_stop_locked(f);
    if (f->library) dlclose(f->library);
    felzy_fel_unlock(f);
    if (f->lock_ready) pthread_mutex_destroy(&f->mutex);
    memset(f, 0, sizeof(*f));
}

static int felzy_fel_load(FelzyFel *f)
{
    int (*version)(void);
    /* libdvfelplay's VsyncTracker intentionally lives with the process and
     * posts callbacks from a detached thread. Close playback resources, but
     * never unmap code that those callbacks can still execute. */
    f->library = dlopen("libfelzy_dvfel.so", RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE);
    if (!f->library) return 0;
#define FEL_SYMBOL(field, name) do { \
    *(void **)(&f->field) = dlsym(f->library, name); \
    if (!f->field) goto unavailable; \
} while (0)
    *(void **)(&version) = dlsym(f->library, "dvfp_api_version");
    if (!version || version() != DVFP_API_VERSION) goto unavailable;
    FEL_SYMBOL(available, "dvfp_available");
    FEL_SYMBOL(probe, "dvfp_probe");
    FEL_SYMBOL(open, "dvfp_open");
    FEL_SYMBOL(filter, "dvfp_filter");
    FEL_SYMBOL(commit, "dvfp_commit");
    FEL_SYMBOL(drop, "dvfp_drop");
    FEL_SYMBOL(flush, "dvfp_flush");
    FEL_SYMBOL(close, "dvfp_close");
#undef FEL_SYMBOL
    *(void **)(&f->note_bl_release) = dlsym(f->library, "dvfp_note_bl_release");
    if (f->available() && pthread_mutex_init(&f->mutex, NULL) == 0) {
        f->lock_ready = 1;
#ifdef __ANDROID__
        char board[PROP_VALUE_MAX] = {0};
        f->flush_in_place = __system_property_get("ro.board.platform", board) > 0 &&
                            !strcmp(board, "s7d");
#endif
        return 1;
    }
unavailable:
    dlclose(f->library);
    memset(f, 0, sizeof(*f));
    return 0;
}

/* 1: native packet; 0: existing conversion; negative: stop this decoder.
 * The packet is filtered once, not on MediaCodec's EAGAIN retries.
 */
static int felzy_fel_packet_locked(AVCodecContext *avctx, FelzyFel *f, AVPacket *pkt)
{
    const uint8_t *out;
    size_t size;
    AVBufferRef *buffer;
    struct dvfp_rpu_info info = {0};
    if (!f->library || f->disabled) return 0;
    if (!f->decided) {
        if (f->probe(pkt->data, pkt->size, &info) < 0 || !info.has_rpu)
            return 0;
        f->decided = 1;
        if (info.profile != 7 || info.el_type != DVFP_EL_FEL || !info.has_el) {
            av_log(avctx, AV_LOG_INFO, "[felzy-fel] MEL or no paired EL: using P8.1 conversion\n");
            return 0;
        }
        f->handle = f->open(avctx->width, avctx->height, DVFP_MODE_FEL);
        f->need_initialization = 1;
        av_log(avctx, AV_LOG_INFO, "[felzy-fel] %s\n", f->handle ?
               "Native FEL opened (mpv/MediaCodec)" : "Native FEL unavailable: using P8.1 conversion");
    }
    if (!f->handle) return 0;
    if (f->pending) return AVERROR_BUG;
    if (f->need_initialization) {
        int ret = felzy_fel_initialization(avctx, pkt);
        if (ret < 0) return ret;
        f->need_initialization = 0;
    }
    if (f->filter(f->handle, pkt->data, pkt->size, &out, &size) < 0 ||
        size > INT_MAX - AV_INPUT_BUFFER_PADDING_SIZE) {
        f->drop(f->handle);
        return AVERROR_EXTERNAL;
    }
    f->pending = 1;
    buffer = av_buffer_alloc(size + AV_INPUT_BUFFER_PADDING_SIZE);
    if (!buffer) {
        felzy_fel_drop_locked(f);
        return AVERROR(ENOMEM);
    }
    memcpy(buffer->data, out, size);
    memset(buffer->data + size, 0, AV_INPUT_BUFFER_PADDING_SIZE);
    av_buffer_unref(&pkt->buf);
    pkt->buf = buffer;
    pkt->data = buffer->data;
    pkt->size = size;
    return 1;
}

static int felzy_fel_packet(AVCodecContext *avctx, FelzyFel *f, AVPacket *pkt)
{
    int ret;
    felzy_fel_lock(f);
    ret = felzy_fel_packet_locked(avctx, f, pkt);
    felzy_fel_unlock(f);
    return ret;
}
