// SPDX-License-Identifier: GPL-3.0-or-later
// Host regression for the VC-1 MediaCodec input path. No device or playback.
#include <assert.h>
#include <math.h>
#include "libavcodec/avcodec.h"
#include "libavutil/mathematics.h"

typedef struct { int size; } FFAMediaFormat;
static void ff_AMediaFormat_setBuffer(FFAMediaFormat *f, const char *key, void *data, int size)
{
    assert(!strcmp(key, "csd-0") && !memcmp(data, "\0\0\1\17", 4));
    f->size = size;
}

static AVPacket input[16];
static int i, n, eof;
static int ff_decode_get_packet(AVCodecContext *ctx, AVPacket *pkt)
{
    (void)ctx;
    if (i == n)
        return eof ? AVERROR_EOF : AVERROR(EAGAIN);
    *pkt = input[i++];
    return 0;
}
void av_packet_unref(AVPacket *p) { *p = (AVPacket){0}; }
void av_packet_move_ref(AVPacket *dst, AVPacket *src)
{
    assert(!dst->data);
    *dst = *src;
    av_packet_unref(src);
}
#include "mediacodec_vc1.h"

static void push(int b, int64_t pts, int64_t dts)
{
    static uint8_t data[][5] = {{0,0,1,13,0xc0}, {0,0,1,13,0x80}};
    input[n++] = (AVPacket){.data=data[b], .size=5, .pts=pts, .dts=dts};
}
int main(void)
{
    FelzyVC1 v = {0};
    FFAMediaFormat fmt = {0};
    AVPacket out = {0};
    uint8_t seq[] = {0,0,0,1,15,0xd2,0x0,0x3b,0xf2,0x1b,0xa,0x3b,0xf8,0x86,0xe8,0x4,0x80};
    AVCodecContext ctx = {.pkt_timebase={1,1000}, .extradata=seq, .extradata_size=sizeof(seq)};
    float rate = 25;
    assert(!felzy_vc1_configure(&ctx,&v,&fmt,&rate));
    assert(fmt.size == sizeof(seq)-1 && fabs(rate-24000.0/1001) < 0.001 && v.step == 42);
    push(0,AV_NOPTS_VALUE,0);
    push(0,AV_NOPTS_VALUE,42);
    push(1,AV_NOPTS_VALUE,83);
    push(1,AV_NOPTS_VALUE,125);
    assert(!felzy_vc1_packet(&ctx,&v,&out) && out.pts == 0);
    av_packet_unref(&out);
    assert(felzy_vc1_packet(&ctx,&v,&out) == AVERROR(EAGAIN));
    push(0,AV_NOPTS_VALUE,167);
    eof=1;
    int times[] = {167,83,125,209};
    for (int j=0; j<4; ++j) {
        assert(!felzy_vc1_packet(&ctx,&v,&out) && out.pts == times[j]);
        av_packet_unref(&out);
    }
    assert(felzy_vc1_packet(&ctx,&v,&out) == AVERROR_EOF);
    felzy_vc1_clear(&v);
    push(0,AV_NOPTS_VALUE,400);
    push(1,AV_NOPTS_VALUE,358);
    assert(!felzy_vc1_packet(&ctx,&v,&out) && out.pts == 400);
    av_packet_unref(&out);
    felzy_vc1_clear(&v); // seek discards queued B picture
    push(0,900,800);
    assert(!felzy_vc1_packet(&ctx,&v,&out) && out.pts == 900);
    av_packet_unref(&out);
    v.interlaced = 1;
    input[0].data[4] = 0xe0;
    assert(felzy_vc1_b_picture(&v, &input[0]) == 1);
    input[0].data[4] = 0xc0;
    assert(felzy_vc1_b_picture(&v, &input[0]) == 0);
    ctx.extradata_size = 3;
    assert(felzy_vc1_configure(&ctx,&v,&fmt,&rate) < 0);
    return 0;
}
