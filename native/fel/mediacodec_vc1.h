/* VC-1 Advanced Profile on Android. Included by FFmpeg's mediacodecdec.c.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
#ifndef FELZY_MEDIACODEC_VC1_H
#define FELZY_MEDIACODEC_VC1_H

#include "get_bits.h"
#include "libavutil/intreadwrite.h"

/* A reference picture, at most seven B pictures, and the next reference. */
typedef struct FelzyVC1 {
    AVPacket packets[9];
    int count, ready;
    int interlaced;
    int64_t step;
    int decode_order;
} FelzyVC1;

static void felzy_vc1_clear(FelzyVC1 *v)
{
    while (v->count)
        av_packet_unref(&v->packets[--v->count]);
    v->ready = 0;
    v->decode_order = 0;
}

static const uint8_t *felzy_vc1_start(const uint8_t *p, int size, int type)
{
    for (int i = 0; i <= size - 4; ++i)
        if (AV_RB32(p + i) == (0x100 | type))
            return p + i;
    return NULL;
}

/* SMPTE 421M sequence layer. Skip the optional ASF binding byte, and
 * unescape only the header prefix. Send the original bytes to MediaCodec. */
static int felzy_vc1_configure(AVCodecContext *avctx, FelzyVC1 *v,
                               FFAMediaFormat *format, float *fps)
{
    const uint8_t *seq = felzy_vc1_start(avctx->extradata, avctx->extradata_size, 0x0f);
    uint8_t raw[32 + AV_INPUT_BUFFER_PADDING_SIZE] = {0};
    GetBitContext gb;
    int size, n = 0;
    if (!seq)
        return AVERROR_INVALIDDATA;
    size = avctx->extradata_size - (seq - avctx->extradata);
    for (int i = 4; i < size && n < 32; ++i) {
        if (i >= 6 && !seq[i-2] && !seq[i-1]) {
            if (seq[i] == 1)
                break;
            if (seq[i] == 3)
                continue;
        }
        raw[n++] = seq[i];
    }
    if (n < 6 || init_get_bits8(&gb, raw, n) < 0 || get_bits(&gb, 2) != 3)
        return AVERROR_INVALIDDATA;
    skip_bits_long(&gb, 39);
    v->interlaced = get_bits1(&gb);
    skip_bits(&gb, 4);
    if (get_bits1(&gb) && get_bits_left(&gb) >= 30) {
        skip_bits_long(&gb, 28);
        if (get_bits1(&gb)) {
            if (get_bits_left(&gb) < 4)
                return AVERROR_INVALIDDATA;
            if (get_bits(&gb, 4) == 15) {
                if (get_bits_left(&gb) < 16)
                    return AVERROR_INVALIDDATA;
                skip_bits(&gb, 16);
            }
        }
        if (get_bits_left(&gb) >= 2 && get_bits1(&gb)) {
            static const int rates[] = {0, 24, 25, 30, 50, 60, 48, 72};
            float rate = 0;
            if (get_bits1(&gb)) {
                if (get_bits_left(&gb) >= 16)
                    rate = (get_bits(&gb, 16) + 1) / 32.0f;
            } else if (get_bits_left(&gb) >= 12) {
                int nr = get_bits(&gb, 8);
                int dr = get_bits(&gb, 4);
                if (nr < FF_ARRAY_ELEMS(rates) && (dr == 1 || dr == 2))
                    rate = rates[nr] * 1000.0f / (999 + dr);
            }
            if (rate >= 1 && rate <= 240)
                *fps = rate;
        }
    }
    if (*fps <= 0 && avctx->framerate.den > 0)
        *fps = av_q2d(avctx->framerate);
    if (!(*fps > 0 && *fps <= 240) || avctx->pkt_timebase.num <= 0 || avctx->pkt_timebase.den <= 0)
        return AVERROR(ENOSYS);
    v->step = FFMAX(1, av_rescale_q(1, av_inv_q(av_d2q(*fps, 100000)), avctx->pkt_timebase));
    ff_AMediaFormat_setBuffer(format, "csd-0", (void *)seq, size);
    return 0;
}

/* Frame coding mode precedes PTYPE on interlaced sequences. Field pairs
 * use the high bit of FPTYPE. B and BI pictures never delay a reference. */
static int felzy_vc1_b_picture(FelzyVC1 *v, const AVPacket *pkt)
{
    const uint8_t *start = felzy_vc1_start(pkt->data, pkt->size, 0x0d);
    unsigned bits;
    if (!start || start + 4 == pkt->data + pkt->size)
        return AVERROR_INVALIDDATA;
    bits = start[4];
    if (v->interlaced) {
        if ((bits & 0xc0) == 0xc0)
            return !!(bits & 0x20);
        bits = (bits << ((bits & 0x80) ? 2 : 1)) & 0xff;
    }
    return (bits & 0xc0) == 0x80 || (bits & 0xf0) == 0xe0;
}

static void felzy_vc1_release(FelzyVC1 *v, int count, int64_t next)
{
    AVPacket *last = &v->packets[count - 1];
    if (v->decode_order > 0) {
        int64_t step = last->duration > 0 ? last->duration : v->step;
        if (next == AV_NOPTS_VALUE || next <= last->pts ||
            next > av_sat_add64(last->pts, 4 * v->step))
            next = av_sat_add64(last->pts, step);
        v->packets[0].pts = next;
    }
    v->ready = count;
}

/* mpv's V_MS/VFW/FOURCC demuxer supplies DTS only. Delay a reference
 * until the next one tells us its presentation time. Some muxers already
 * wrote presentation order, detectable by a backwards first B timestamp.
 * Never change real PTS or packet order. Keep state across EAGAIN only. */
static int felzy_vc1_packet(AVCodecContext *avctx, FelzyVC1 *v, AVPacket *out)
{
    while (!v->ready) {
        AVPacket *pkt = &v->packets[v->count];
        int ret = ff_decode_get_packet(avctx, pkt);
        if (ret == AVERROR_EOF && v->count) {
            felzy_vc1_release(v, v->count, AV_NOPTS_VALUE);
            break;
        }
        if (ret < 0)
            return ret;
        v->count++;
        if (pkt->pts != AV_NOPTS_VALUE) {
            if (v->count > 1)
                felzy_vc1_release(v, v->count - 1, AV_NOPTS_VALUE);
            v->ready = v->count;
            continue;
        }
        if (pkt->dts == AV_NOPTS_VALUE)
            goto invalid;
        pkt->pts = pkt->dts;
        ret = felzy_vc1_b_picture(v, pkt);
        if (ret < 0)
            goto invalid;
        if (v->decode_order < 0 || (ret && v->count == 1)) {
            v->ready = v->count;
        } else if (!ret && v->count > 1) {
            felzy_vc1_release(v, v->count - 1, pkt->pts);
        } else if (ret && !v->decode_order) {
            v->decode_order = pkt->pts < v->packets[0].pts ? -1 : 1;
            if (v->decode_order < 0)
                v->ready = v->count;
        }
        if (!v->ready && v->count == FF_ARRAY_ELEMS(v->packets))
            goto invalid;
    }
    av_packet_move_ref(out, &v->packets[0]);
    for (int i = 1; i < v->count; i++)
        av_packet_move_ref(&v->packets[i - 1], &v->packets[i]);
    v->count--;
    v->ready--;
    return 0;

invalid:
    felzy_vc1_clear(v);
    return AVERROR_INVALIDDATA;
}
#endif
