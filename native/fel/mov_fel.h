/* SPDX-License-Identifier: GPL-3.0-or-later
 * Indexed, unencrypted P7 dual-track MP4s with an explicit vdep relationship.
 * Included by mov.c. No inferred relationships or cross-seek packet queues.
 */
#include "libavutil/dovi_meta.h"

#define MOV_FEL_MAX_AU (16 * 1024 * 1024)

static int mov_fel_length_size(const AVCodecParameters *par)
{
    return par->extradata_size >= 23 && par->extradata[0] == 1 ?
           (par->extradata[21] & 3) + 1 : 0;
}

static int mov_fel_next_offset(const MOVStreamContext *sc, unsigned *group, unsigned *sample, int *offset)
{
    *offset = 0;
    if (!sc->ctts_count) return 1;
    /* sample_offsets is an optional open-GOP seek cache; normal MP4s may
     * never build it. Walk the authoritative composition table once instead. */
    while (*group < sc->tts_count && *sample >= sc->tts_data[*group].count) {
        *sample -= sc->tts_data[*group].count;
        (*group)++;
    }
    if (*group >= sc->tts_count) return 0;
    *offset = sc->tts_data[*group].offset;
    (*sample)++;
    return 1;
}

static int mov_fel_aligned(AVStream *bl, AVStream *el)
{
    MOVStreamContext *b = bl->priv_data, *e = el->priv_data;
    FFStream *bi = ffstream(bl), *ei = ffstream(el);
    int count = bi->nb_index_entries;
    unsigned bg = 0, eg = 0, bs = 0, es = 0;
    if (count <= 0 || count != ei->nb_index_entries ||
        (unsigned)count != b->sample_count || (unsigned)count != e->sample_count ||
        (b->ctts_count && !b->tts_data) ||
        (e->ctts_count && !e->tts_data)) return 0;
    for (int i = 0; i < count; i++) {
        int bo, eo;
        int64_t bp, ep;
        if (!mov_fel_next_offset(b, &bg, &bs, &bo) || !mov_fel_next_offset(e, &eg, &es, &eo)) return 0;
        bp = b->ctts_count ? av_sat_add64(bi->index_entries[i].timestamp, av_sat_add64(b->dts_shift, bo)) : bi->index_entries[i].timestamp;
        ep = e->ctts_count ? av_sat_add64(ei->index_entries[i].timestamp, av_sat_add64(e->dts_shift, eo)) : ei->index_entries[i].timestamp;
        if (av_compare_ts(bi->index_entries[i].timestamp, bl->time_base,
                          ei->index_entries[i].timestamp, el->time_base) ||
            av_compare_ts(bp, bl->time_base, ep, el->time_base)) return 0;
    }
    return 1;
}

static int mov_fel_setup(AVFormatContext *s)
{
    MOVContext *mov = s->priv_data;
    if (!(s->pb->seekable & AVIO_SEEKABLE_NORMAL) || mov->trex_count) return 0;
    for (unsigned i = 0; i < s->nb_streams; i++) {
        AVStream *el = s->streams[i], *bl = NULL;
        MOVStreamContext *e = el->priv_data, *b;
        const AVPacketSideData *sd;
        AVDOVIDecoderConfigurationRecord *cfg, *copy;
        int references = 0;
        if (!e->fel_vdep_id || el->codecpar->codec_id != AV_CODEC_ID_HEVC ||
            el->codecpar->codec_type != AVMEDIA_TYPE_VIDEO) continue;
        sd = av_packet_side_data_get(el->codecpar->coded_side_data, el->codecpar->nb_coded_side_data, AV_PKT_DATA_DOVI_CONF);
        if (!sd || sd->size < sizeof(*cfg)) continue;
        cfg = (AVDOVIDecoderConfigurationRecord *)sd->data;
        if (cfg->dv_profile != 7 || !cfg->el_present_flag || !cfg->rpu_present_flag || cfg->bl_present_flag) continue;
        for (unsigned j = 0; j < s->nb_streams; j++) {
            MOVStreamContext *sc = s->streams[j]->priv_data;
            if ((unsigned)s->streams[j]->id == e->fel_vdep_id) bl = s->streams[j];
            if (sc->fel_vdep_id == e->fel_vdep_id) references++;
        }
        if (!bl || bl == el || references != 1 || bl->codecpar->codec_type != AVMEDIA_TYPE_VIDEO ||
            bl->codecpar->codec_id != AV_CODEC_ID_HEVC) continue;
        b = bl->priv_data;
        if (b->fel_el_index || b->stsd_count != 1 || e->stsd_count != 1 ||
            b->pb != s->pb || e->pb != s->pb ||
            b->cenc.default_encrypted_sample || e->cenc.default_encrypted_sample ||
            av_packet_side_data_get(bl->codecpar->coded_side_data, bl->codecpar->nb_coded_side_data, AV_PKT_DATA_DOVI_CONF) ||
            !mov_fel_length_size(bl->codecpar) || !mov_fel_length_size(el->codecpar) ||
            !mov_fel_aligned(bl, el)) {
            av_log(s, AV_LOG_WARNING, "[felzy-mp4] Unsupported or unaligned vdep tracks; leaving base-layer playback unchanged\n");
            continue;
        }
        copy = av_memdup(sd->data, sd->size);
        if (!copy) return AVERROR(ENOMEM);
        copy->bl_present_flag = 1;
        if (!av_packet_side_data_add(&bl->codecpar->coded_side_data, &bl->codecpar->nb_coded_side_data,
                                     AV_PKT_DATA_DOVI_CONF, (uint8_t *)copy, sd->size, 0)) {
            av_free(copy); return AVERROR(ENOMEM);
        }
        b->fel_el_index = el->index + 1;
        e->fel_base_index = bl->index + 1;
        /* This is a dependency, not a separately selectable video. */
        el->codecpar->codec_type = AVMEDIA_TYPE_DATA;
        av_log(s, AV_LOG_INFO, "[felzy-mp4] Paired P7 vdep tracks: BL=%d EL=%d (%d aligned access units)\n",
               bl->id, el->id, ffstream(bl)->nb_index_entries);
    }
    return 0;
}

/* Count first, then write. The output uses the BL track's length width so the
 * existing HEVC MP4-to-Annex-B filter can process the combined access unit. */
static int mov_fel_nal(uint8_t *dst, int *used, int length_size, const uint8_t *nal, unsigned size)
{
    unsigned type, wrap, out_size;
    if (size < 2 || size > MOV_FEL_MAX_AU) return AVERROR_INVALIDDATA;
    type = (nal[0] >> 1) & 63;
    wrap = type != 62 && type != 63 ? 2 : 0;
    out_size = size + wrap;
    if ((length_size < 4 && out_size >= (1U << (8 * length_size))) ||
        out_size > (unsigned)(MOV_FEL_MAX_AU - length_size) || *used < 0 ||
        (unsigned)*used > MOV_FEL_MAX_AU - length_size - out_size) return AVERROR_INVALIDDATA;
    if (dst) {
        for (int i = 0; i < length_size; i++) dst[*used + i] = out_size >> (8 * (length_size - i - 1));
        if (wrap) { dst[*used + length_size] = 0x7e; dst[*used + length_size + 1] = 1; }
        memcpy(dst + *used + length_size + wrap, nal, size);
    }
    *used += length_size + out_size;
    return 0;
}

static int mov_fel_payload(uint8_t *dst, int *used, int bl_length, int el_length,
                           const AVCodecParameters *el, const AVPacket *pkt, int config)
{
    const uint8_t *data = el->extradata;
    size_t size = el->extradata_size, pos = 23;
    int ret;
    if (config) {
        unsigned arrays = data[22];
        while (arrays--) {
            unsigned type, count;
            if (size - pos < 3) return AVERROR_INVALIDDATA;
            type = data[pos++] & 63;
            count = AV_RB16(data + pos); pos += 2;
            while (count--) {
                unsigned n;
                if (size - pos < 2) return AVERROR_INVALIDDATA;
                n = AV_RB16(data + pos); pos += 2;
                if (n < 2 || n > size - pos) return AVERROR_INVALIDDATA;
                if (type >= 32 && type <= 34 &&
                    (ret = mov_fel_nal(dst, used, bl_length, data + pos, n)) < 0) return ret;
                pos += n;
            }
        }
    }
    pos = 0; data = pkt->data; size = pkt->size;
    while (pos < size) {
        unsigned n = 0;
        if (size - pos < (size_t)el_length) return AVERROR_INVALIDDATA;
        for (int i = 0; i < el_length; i++) n = (n << 8) | data[pos++];
        if (n < 2 || n > size - pos) return AVERROR_INVALIDDATA;
        if ((ret = mov_fel_nal(dst, used, bl_length, data + pos, n)) < 0) return ret;
        pos += n;
    }
    return 0;
}

static int mov_fel_merge(AVFormatContext *s, AVStream *bl, AVPacket *pkt)
{
    MOVStreamContext *b = bl->priv_data;
    AVStream *el;
    MOVStreamContext *e;
    AVIndexEntry *entry;
    AVPacket enhancement = {0}, merged = {0};
    int index = b->current_sample - 1, count, used, ret, bl_length, el_length;
    if (!b->fel_el_index) return 0;
    el = s->streams[b->fel_el_index - 1]; e = el->priv_data;
    if (index < 0 || index >= ffstream(el)->nb_index_entries) return AVERROR_INVALIDDATA;
    entry = &ffstream(el)->index_entries[index];
    /* Complete DTS/PTS alignment was verified before publishing this pair.
     * These nonfragmented, single-description sample tables are immutable. */
    if (av_compare_ts(entry->timestamp, el->time_base, pkt->dts, bl->time_base) ||
        entry->size <= 0 || entry->size > MOV_FEL_MAX_AU || pkt->size > MOV_FEL_MAX_AU) return AVERROR_INVALIDDATA;
    /* Every MOV packet seeks to its indexed sample. Leave the shared AVIO at
     * the EL sample's end, avoiding a needless backwards network seek. */
    if (avio_seek(e->pb, entry->pos, SEEK_SET) != entry->pos) return AVERROR(EIO);
    ret = av_get_packet(e->pb, &enhancement, entry->size);
    if (ret != entry->size) { ret = ret < 0 ? ret : AVERROR_INVALIDDATA; goto done; }
    bl_length = mov_fel_length_size(bl->codecpar); el_length = mov_fel_length_size(el->codecpar);
    count = pkt->size;
    ret = mov_fel_payload(NULL, &count, bl_length, el_length, el->codecpar, &enhancement, pkt->flags & AV_PKT_FLAG_KEY);
    if (ret < 0) goto done;
    if ((ret = av_new_packet(&merged, count)) < 0) goto done;
    if ((ret = av_packet_copy_props(&merged, pkt)) < 0) goto done;
    memcpy(merged.data, pkt->data, pkt->size);
    used = pkt->size;
    ret = mov_fel_payload(merged.data, &used, bl_length, el_length, el->codecpar, &enhancement, pkt->flags & AV_PKT_FLAG_KEY);
    if (ret < 0) goto done;
    av_packet_unref(pkt); av_packet_move_ref(pkt, &merged);
done:
    av_packet_unref(&enhancement); av_packet_unref(&merged);
    return ret;
}
