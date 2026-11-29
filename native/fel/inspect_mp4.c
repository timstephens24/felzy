/* SPDX-License-Identifier: GPL-3.0-or-later
 * Read-only device regression probe. No MediaCodec, compositor or root use.
 * Hashes BL NALs, unwrapped EL NALs and RPUs separately to compare demuxers.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <inttypes.h>
#include <dlfcn.h>
#include "libavformat/avformat.h"
#include "libavutil/dovi_meta.h"
#include "libavutil/hash.h"

int main(int argc, char **argv)
{
    AVFormatContext *s = NULL;
    AVPacket *pkt = av_packet_alloc();
    struct AVHashContext *hash[3] = {0};
    unsigned counts[3] = {0}, packets = 0, paired = 0;
    int ret, base = -1, videos = 0, profile = 0;
    if (argc < 2 || !pkt) return 2;
    for (int i = 0; i < 3; i++) if (av_hash_alloc(&hash[i], "sha256") < 0) return 2;
    for (int i = 0; i < 3; i++) av_hash_init(hash[i]);
    if ((ret = avformat_open_input(&s, argv[1], NULL, NULL)) < 0) goto done;
    if ((ret = avformat_find_stream_info(s, NULL)) < 0) goto done;
    for (unsigned i = 0; i < s->nb_streams; i++) {
        AVCodecParameters *par = s->streams[i]->codecpar;
        if (par->codec_type == AVMEDIA_TYPE_VIDEO && par->codec_id == AV_CODEC_ID_HEVC) {
            videos++;
            if (base < 0) base = i;
        }
    }
    if (base < 0) { ret = -1; goto done; }
    const AVPacketSideData *sd = av_packet_side_data_get(s->streams[base]->codecpar->coded_side_data,
        s->streams[base]->codecpar->nb_coded_side_data, AV_PKT_DATA_DOVI_CONF);
    if (sd) profile = ((AVDOVIDecoderConfigurationRecord *)sd->data)->dv_profile;
    if (argc > 2) {
        double seconds = atof(argv[2]);
        ret = av_seek_frame(s, base, seconds / av_q2d(s->streams[base]->time_base), AVSEEK_FLAG_BACKWARD);
        if (ret < 0) goto done;
    }
    while ((ret = av_read_frame(s, pkt)) >= 0) {
        AVCodecParameters *par = s->streams[pkt->stream_index]->codecpar;
        if (par->codec_type == AVMEDIA_TYPE_VIDEO && par->codec_id == AV_CODEC_ID_HEVC) {
            int ls = par->extradata_size >= 23 ? (par->extradata[21] & 3) + 1 : 0;
            size_t pos = 0;
            int has_el = 0, has_rpu = 0;
            if (!ls) { ret = -2; goto done; }
            while (pos < (size_t)pkt->size) {
                unsigned size = 0, type;
                const uint8_t *nal;
                int channel;
                if ((size_t)pkt->size - pos < (size_t)ls) { ret = -3; goto done; }
                for (int i = 0; i < ls; i++) size = (size << 8) | pkt->data[pos++];
                if (size < 2 || size > pkt->size - pos) { ret = -4; goto done; }
                nal = pkt->data + pos; pos += size;
                type = (nal[0] >> 1) & 63;
                channel = type == 62 ? 2 : type == 63 || pkt->stream_index != base ? 1 : 0;
                if (type == 63) { if (size < 4) { ret = -5; goto done; } nal += 2; size -= 2; }
                av_hash_update(hash[channel], nal, size); counts[channel]++;
                has_el |= channel == 1; has_rpu |= channel == 2;
            }
            if (pkt->stream_index == base) { packets++; paired += has_el && has_rpu; }
        }
        av_packet_unref(pkt);
    }
    if (ret == AVERROR_EOF) ret = 0;
done:
    printf("result=%d videos=%d baseProfile=%d packets=%u paired=%u\n", ret, videos, profile, packets, paired);
    for (int i = 0; i < 3; i++) {
        uint8_t value[65]; av_hash_final_hex(hash[i], value, sizeof(value));
        printf("%s nals=%u sha256=%s\n", (const char *[]) {"BL", "EL", "RPU"}[i], counts[i], value);
        av_hash_freep(&hash[i]);
    }
    av_packet_free(&pkt); avformat_close_input(&s);
    /* Prove a callback address stays mapped after the last dlclose, as the
     * compositor intentionally keeps its detached VsyncTracker for the process.
     * Availability checks do not start a playback or open an EL decoder. */
    if (argc > 3) {
        void *lib = dlopen("libfelzy_dvfel.so", RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE);
        if (!lib) return 3;
        void *symbol = dlsym(lib, "dvfp_api_version");
        dlclose(lib);
        Dl_info info;
        if (!symbol || !dladdr(symbol, &info)) return 4;
        printf("PASS: FEL companion callback code remains mapped after dlclose\n");
    }
    return ret < 0;
}
