/* SPDX-License-Identifier: GPL-3.0-or-later */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "libavutil/intreadwrite.h"
#include "libavutil/mathematics.h"
#include "libavformat/avformat.h"
#include "libavformat/internal.h"
#include "libavformat/isom.h"
#include "mov_fel.h"

int main(void)
{
    (void)mov_fel_setup; (void)mov_fel_merge;
    uint8_t input[] = {0,0,0,3, 0x02,1,0x55, 0,0,0,3, 0x7c,1,0x66};
    uint8_t extra[23] = {1}, output[64] = {0};
    AVCodecParameters par = {.extradata = extra, .extradata_size = sizeof(extra)};
    AVPacket pkt = {.data = input, .size = sizeof(input)};
    int count = 0, used = 0;
    assert(!mov_fel_payload(NULL, &count, 4, 4, &par, &pkt, 1) && count == 16);
    assert(!mov_fel_payload(output, &used, 4, 4, &par, &pkt, 1) && used == count);
    assert(AV_RB32(output) == 5 && output[4] == 0x7e && output[5] == 1);
    assert(!memcmp(output + 6, input + 4, 3));
    assert(AV_RB32(output + 9) == 3 && !memcmp(output + 13, input + 11, 3));
    pkt.size--;
    used = 0; assert(mov_fel_payload(NULL, &used, 4, 4, &par, &pkt, 0) == AVERROR_INVALIDDATA);
    uint8_t wrapped[] = {0x7e,1,0x02,1};
    used = 0; assert(!mov_fel_nal(output, &used, 4, wrapped, sizeof(wrapped)) && used == 8 && AV_RB32(output) == 4);
    used = MOV_FEL_MAX_AU - 1;
    assert(mov_fel_nal(NULL, &used, 4, wrapped, sizeof(wrapped)) == AVERROR_INVALIDDATA);
    used = 0;
    assert(mov_fel_nal(NULL, &used, 4, wrapped, MOV_FEL_MAX_AU) == AVERROR_INVALIDDATA);
    extra[22] = 1;
    used = 0; pkt.size++;
    assert(mov_fel_payload(NULL, &used, 4, 4, &par, &pkt, 1) == AVERROR_INVALIDDATA);

    FFStream bl = {0}, el = {0};
    MOVStreamContext b = {0}, e = {0};
    AVIndexEntry bi[] = {{.timestamp=0}, {.timestamp=1000}}, ei[] = {{.timestamp=0}, {.timestamp=2000}};
    bl.pub.priv_data = &b; el.pub.priv_data = &e;
    bl.pub.time_base = (AVRational){1,24000}; el.pub.time_base = (AVRational){1,48000};
    bl.index_entries = bi; el.index_entries = ei;
    bl.nb_index_entries = el.nb_index_entries = b.sample_count = e.sample_count = 2;
    assert(mov_fel_aligned(&bl.pub, &el.pub));
    ei[1].timestamp++; assert(!mov_fel_aligned(&bl.pub, &el.pub)); ei[1].timestamp--;
    MOVTimeToSample offsets_b[] = {{.count=1,.offset=1000},{.count=1,.offset=0}};
    MOVTimeToSample offsets_e[] = {{.count=1,.offset=2000},{.count=1,.offset=0}};
    b.ctts_count = e.ctts_count = 1;
    b.tts_data = offsets_b; e.tts_data = offsets_e;
    b.tts_count = e.tts_count = 2;
    assert(mov_fel_aligned(&bl.pub, &el.pub));
    offsets_e[0].offset++; assert(!mov_fel_aligned(&bl.pub, &el.pub)); offsets_e[0].offset--;
    e.sample_count--; assert(!mov_fel_aligned(&bl.pub, &el.pub));
    puts("PASS: dual-track NAL wrapping, RPU preservation, bounds, malformed configuration, DTS/PTS alignment and missing samples");
    return 0;
}
