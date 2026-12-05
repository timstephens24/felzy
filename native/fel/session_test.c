/* SPDX-License-Identifier: GPL-3.0-or-later
 * Tests the real bridge header with a fake compositor and small packet shim.
 * No codec, root access, display routing or /dev/dvfel is touched.
 */
#include <assert.h>
#include <errno.h>
#include <limits.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <dlfcn.h>
#define AV_INPUT_BUFFER_PADDING_SIZE 64
#define AVERROR(x) (-(x))
#define AVERROR_BUG (-1000)
#define AVERROR_EXTERNAL (-1001)
#define AVERROR_INVALIDDATA (-1002)
#define AV_LOG_INFO 0
#define AV_LOG_WARNING 1
#define AV_RB16(p) (((unsigned)(p)[0] << 8) | (p)[1])
#define AV_WB32(p, v) do { (p)[0] = (v) >> 24; (p)[1] = (v) >> 16; (p)[2] = (v) >> 8; (p)[3] = (v); } while (0)
typedef struct AVBufferRef { uint8_t *data; } AVBufferRef;
typedef struct AVPacket { AVBufferRef *buf; uint8_t *data; int size; } AVPacket;
typedef struct AVCodecContext { int width, height, extradata_size; uint8_t *extradata; } AVCodecContext;
static AVBufferRef *av_buffer_alloc(size_t size) {
    AVBufferRef *b = malloc(sizeof(*b)); assert(b);
    b->data = malloc(size); assert(b->data); return b;
}
static void av_buffer_unref(AVBufferRef **b) {
    if (*b) { free((*b)->data); free(*b); *b = NULL; }
}
static int av_buffer_realloc(AVBufferRef **b, size_t size) {
    void *data = realloc((*b)->data, size);
    if (!data) return AVERROR(ENOMEM);
    (*b)->data = data; return 0;
}
static void av_log(void *ctx, int level, const char *fmt, ...) { (void)ctx; (void)level; (void)fmt; }
static int loader_flags;
static void *test_dlopen(const char *path, int flags) { (void)path; loader_flags = flags; return NULL; }
#define dlopen test_dlopen
#include "mediacodec_fel.h"
#undef dlopen

static int kind, paired, opened, dropped, flushed, committed, closed, fail_filter, fail_open, saw_init;
static int64_t timestamp;
static uint8_t output[] = {0, 0, 0, 1, 0x7c, 1, 0x42};
static int probe(const uint8_t *data, size_t size, struct dvfp_rpu_info *info) {
    (void)data; (void)size;
    *info = (struct dvfp_rpu_info){ .has_rpu = kind != 0, .profile = 7, .el_type = kind, .has_el = paired };
    return 0;
}
static dvfp *open_fel(int width, int height, int mode) {
    assert(width == 3840 && height == 2160 && mode == DVFP_MODE_FEL);
    opened++; return fail_open ? NULL : (dvfp *)(uintptr_t)2;
}
static int filter(dvfp *handle, const uint8_t *data, size_t size, const uint8_t **out, size_t *length) {
    assert(handle && size);
    saw_init = size >= 6 && data[4] == 0x7e;
    *out = output; *length = sizeof(output); return fail_filter ? -1 : 0;
}
static void commit(dvfp *handle, int64_t pts) { assert(handle); committed++; timestamp = pts; }
static void drop(dvfp *handle) { assert(handle); dropped++; }
static void flush(dvfp *handle) { assert(handle); assert(!committed || timestamp); flushed++; }
static void close_fel(dvfp *handle) { assert(handle); closed++; }
static void *commit_worker(void *opaque) {
    for (int i = 0; i < 1000; i++) felzy_fel_commit(opaque, 100);
    return NULL;
}
static FelzyFel session(void) {
    opened = dropped = flushed = committed = closed = fail_filter = fail_open = saw_init = 0;
    kind = DVFP_EL_FEL; paired = 1; timestamp = 0;
    return (FelzyFel){ .library = (void *)(uintptr_t)1, .probe = probe, .open = open_fel,
        .filter = filter, .commit = commit, .drop = drop, .flush = flush, .close = close_fel };
}
static AVPacket packet(void) {
    AVBufferRef *b = av_buffer_alloc(sizeof(output) + AV_INPUT_BUFFER_PADDING_SIZE);
    memcpy(b->data, output, sizeof(output));
    return (AVPacket){ .buf = b, .data = b->data, .size = sizeof(output) };
}
static void finish(FelzyFel *f, AVPacket *p) {
    f->library = NULL; /* fake handle must not go to the real dlclose */
    felzy_fel_close(f); av_buffer_unref(&p->buf);
}
int main(void) {
    FelzyFel unavailable = {0};
    assert(!felzy_fel_load(&unavailable) && (loader_flags & RTLD_NODELETE));
    AVCodecContext ctx = { .width = 3840, .height = 2160 };
    FelzyFel f = session(); AVPacket p = packet();
    kind = DVFP_EL_MEL;
    assert(felzy_fel_packet(&ctx, &f, &p) == 0 && !opened);
    kind = DVFP_EL_FEL;
    assert(felzy_fel_packet(&ctx, &f, &p) == 0 && !opened); /* sticky compatibility */
    finish(&f, &p);

    f = session(); p = packet();
    assert(!pthread_mutex_init(&f.mutex, NULL)); f.lock_ready = 1;
    assert(felzy_fel_packet(&ctx, &f, &p) == 1);
    pthread_t worker;
    assert(!pthread_create(&worker, NULL, commit_worker, &f));
    felzy_fel_quiesce(&f);
    assert(!pthread_join(worker, NULL));
    assert(closed == 1 && committed <= 1 && !f.pending && !f.handle);
    finish(&f, &p);

    f = session(); p = packet(); f.flush_in_place = 1;
    assert(felzy_fel_packet(&ctx, &f, &p) == 1);
    felzy_fel_flush(&f, 0, 0);
    assert(opened == 1 && closed == 0 && dropped == 1 && flushed == 0);
    felzy_fel_render(&f, 100, 0);
    felzy_fel_flush(&f, 2, 42000);
    assert(closed == 0 && flushed == 0);
    felzy_fel_flush(&f, 1, 0);
    assert(opened == 1 && closed == 0 && flushed == 1 && f.need_initialization);
    assert(felzy_fel_packet(&ctx, &f, &p) == 1 && opened == 1);
    finish(&f, &p);

    f = session(); p = packet(); fail_open = 1;
    assert(felzy_fel_packet(&ctx, &f, &p) == 0 && opened == 1 && !f.pending);
    assert(felzy_fel_packet(&ctx, &f, &p) == 0 && opened == 1);
    finish(&f, &p);

    f = session(); p = packet(); paired = 0;
    assert(felzy_fel_packet(&ctx, &f, &p) == 0 && !opened);
    finish(&f, &p);

    f = session(); p = packet(); kind = 0;
    assert(!pthread_mutex_init(&f.mutex, NULL)); f.lock_ready = 1;
    assert(felzy_fel_packet(&ctx, &f, &p) == 0 && !f.decided);
    kind = DVFP_EL_FEL;
    assert(felzy_fel_packet(&ctx, &f, &p) == 1 && opened == 1 && f.pending);
    assert(!committed); /* no commit until MediaCodec accepts the packet */
    felzy_fel_commit(&f, INT64_C(0x123400000005678));
    assert(committed == 1 && timestamp == INT64_C(0x123400000005678));
    felzy_fel_commit(&f, 8); assert(committed == 1);
    felzy_fel_drop(&f); /* Idempotent after the queue has committed. */
    assert(felzy_fel_packet(&ctx, &f, &p) == 1);
    felzy_fel_flush(&f, 0, 0);
    assert(dropped == 1 && !flushed && closed == 1 && !f.pending && !f.handle);
    felzy_fel_commit(&f, 9); assert(committed == 1);
    assert(felzy_fel_packet(&ctx, &f, &p) == 1);
    finish(&f, &p); assert(dropped == 2 && closed == 2);

    f = session(); p = packet();
    assert(felzy_fel_packet(&ctx, &f, &p) == 1);
    felzy_fel_quiesce(&f);
    assert(closed == 1 && !f.handle && !f.pending && f.disabled);
    felzy_fel_commit(&f, 100); assert(!committed);
    assert(felzy_fel_packet(&ctx, &f, &p) == 0 && opened == 1);
    felzy_fel_flush(&f, 0, 0);
    assert(felzy_fel_packet(&ctx, &f, &p) == 0 && opened == 1);
    finish(&f, &p);

    f = session(); p = packet(); fail_filter = 1;
    assert(felzy_fel_packet(&ctx, &f, &p) == AVERROR_EXTERNAL && dropped == 1 && !f.pending);
    finish(&f, &p);

    uint8_t extra[] = {0, 0, 0, 1, 0x7e, 1, 0x40};
    ctx.extradata = extra; ctx.extradata_size = sizeof(extra);
    f = session(); p = packet();
    assert(felzy_fel_packet(&ctx, &f, &p) == 1 && saw_init);
    felzy_fel_flush(&f, 0, 0); saw_init = 0;
    assert(felzy_fel_packet(&ctx, &f, &p) == 1 && saw_init);
    finish(&f, &p);

    uint8_t hvcc[32] = {1};
    hvcc[22] = 1; hvcc[23] = 63; hvcc[25] = 1; hvcc[27] = 4;
    hvcc[28] = 0x7e; hvcc[29] = 1;
    ctx.extradata = hvcc; ctx.extradata_size = sizeof(hvcc);
    f = session(); p = packet();
    assert(felzy_fel_packet(&ctx, &f, &p) == 1 && saw_init);
    finish(&f, &p);
    ctx.extradata_size--; /* truncated hvcC must not read past the buffer */
    f = session(); p = packet();
    assert(felzy_fel_packet(&ctx, &f, &p) == AVERROR_INVALIDDATA);
    finish(&f, &p);
    ctx.extradata = extra; ctx.extradata_size = sizeof(extra);
    f = session(); p = packet(); p.size = INT_MAX;
    assert(felzy_fel_initialization(&ctx, &p) == AVERROR_INVALIDDATA);
    finish(&f, &p);
    puts("PASS: MEL/FEL routing, pairing, exact PTS, pending/drop/flush/close, filter errors, Annex-B/hvcC initialization");
    return 0;
}
