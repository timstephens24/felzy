"""Compile the actual AudioTrack device and route checks against fake Android calls."""
from pathlib import Path
import subprocess
import sys
import tempfile

src = Path(sys.argv[1]).read_text(encoding="utf8")
device = src[src.index("bool ao_is_onn_4k_pro(void)\n{"):]
device = device[:device.index("\n}") + 2]
route = src[src.index("        if (raw_format && ao->format == AF_FORMAT_S_DTS &&"):]
route = route[:route.index("        if (raw_format && ao->format == AF_FORMAT_S_DTSHD")]
pcm = src[src.index("        if (p->onn_pcm &&"):]
pcm = pcm[:pcm.index("        delay +=")]
clock = src[src.index("static double pcm_project_delay("):]
clock = clock[:clock.index("\n}") + 2]
carrier = src[src.index("    if (p->onn_dts && !playhead"):]
carrier = carrier[:carrier.index("    return MPCLAMP")]
dolby = src[src.index("static bool fire_cube3(void)"):src.index("// Depth of the raw track")]
budget = src[src.index("        const int budget = ao->format"):].split(";", 1)[0]
test = r"""
#include <assert.h>
#include <stdbool.h>
#include <string.h>
#include <stdint.h>
#include <math.h>
#define MP_TIME_S_TO_NS(s) ((int64_t)((s) * 1e9))
struct priv {
    int64_t pcm_anchor_ns, pcm_project_ns;
    uint32_t pcm_anchor_frames, written_frames;
    bool timestamp_set;
};
""" + clock + r"""
#define PROP_VALUE_MAX 92
enum { AF_FORMAT_S_DTS, AF_FORMAT_S_DTSHD, ROUTE_BITSTREAM };
static const char *board = "jarvis2", *maker = "onn";
static const char *model = "", *product = "";
static int support = ROUTE_BITSTREAM;
static struct { int ENCODING_IEC61937; } AudioFormat = {1};
static int __system_property_get(const char *key, char *value) {
    strcpy(value, !strcmp(key, "ro.product.model") ? model :
                  !strcmp(key, "ro.product.name") ? product :
                  !strcmp(key, "ro.product.device") ? board : maker);
    return strlen(value);
}
#define AudioTrack_routeSupport(a,f,r,c) support
""" + device + dolby + r"""
#define AF_FORMAT_S_EAC3 99
#define raw_buffer_budget(format) 24576
static int queue_budget(int format) {
    struct track { int format; } t = {format}, *ao = &t;
""" + budget + r""";
    return budget;
}
static int raw(int format, int raw_format) {
    struct track { int format; } t = {format}, *ao = &t;
""" + route + r"""
    return raw_format;
}
static double provisional(bool onn, int retry, double pipeline) {
    struct state { bool onn_pcm; int timestamp_retry_ns; } state = {onn, retry}, *p = &state;
""" + pcm + r"""
    return pipeline;
}
static double burst(bool enabled, uint32_t written, uint32_t playhead) {
    struct track { int samplerate; } track = {48000}, *ao = &track;
    struct state { bool onn_dts; uint32_t written_frames; } state = {enabled, written}, *p = &state;
    double delay = 0;
""" + carrier + r"""
    return delay;
}
int main(void) {
    assert(!ao_early_dolby_display());
    product = "SEI804HM";
    assert(!ao_early_dolby_display());
    maker = "Homatics";
    assert(ao_early_dolby_display());
    assert(queue_budget(AF_FORMAT_S_EAC3) == 24576);
    maker = "Amazon";
    product = "gazelle";
    model = "AFTGAZL";
    assert(ao_early_dolby_display());
    assert(queue_budget(AF_FORMAT_S_EAC3) == 6144);
    assert(queue_budget(AF_FORMAT_S_DTS) == 24576);
    model = product = "";
    maker = "onn";
    assert(burst(true, 3848, 0) == 0.045);
    assert(burst(false, 3848, 0) == 0);
    assert(burst(true, 3848, 1) == 0);
    assert(burst(true, 24000, 0) == 0);
    struct priv p = {0};
    int64_t t = 1000000000;
    pcm_project_delay(&p, 48000, t, 0.048);
    p.written_frames = 24000;
    assert(fabs(pcm_project_delay(&p, 48000, t + 220000000, 0.290) - 0.346) < 1e-6);
    p.timestamp_set = true;
    assert(pcm_project_delay(&p, 48000, t + 240000000, 0.310) == 0.310);
    assert(!p.pcm_project_ns);
    p.timestamp_set = false;
    p.pcm_project_ns = t + 1240000000;
    p.pcm_anchor_ns += 1000000000;
    p.written_frames += 4800;
    assert(fabs(pcm_project_delay(&p, 48000, p.pcm_project_ns, 0.350) - 0.410) < 1e-6);
    struct priv discontinuity = p;
    assert(pcm_project_delay(&discontinuity, 48000, p.pcm_project_ns, 0.100) == 0.100);
    assert(!discontinuity.pcm_project_ns);
    p.written_frames += 24000;
    assert(pcm_project_delay(&p, 48000, p.pcm_project_ns + 500000000, 0.350) == 0.350);
    assert(!p.pcm_project_ns);
    assert(provisional(true, 0, 0.018) == 0.018 + 0.030);
    assert(provisional(false, 0, 0.018) == 0.018);
    assert(provisional(true, 1, 0.018) == 0.018);
    assert(provisional(true, 0, 0.030) == 0.030);
    assert(provisional(true, 0, -0.001) == -0.001);
    assert(!raw(AF_FORMAT_S_DTS, 7));
    assert(raw(AF_FORMAT_S_DTSHD, 7) == 7);
    for (support = -1; support < ROUTE_BITSTREAM; support++)
        assert(raw(AF_FORMAT_S_DTS, 7) == 7);
    AudioFormat.ENCODING_IEC61937 = 0;
    assert(raw(AF_FORMAT_S_DTS, 7) == 7);
    AudioFormat.ENCODING_IEC61937 = 1;
    board = "other";
    assert(raw(AF_FORMAT_S_DTS, 7) == 7);
    board = "jarvis2";
    maker = "";
    assert(raw(AF_FORMAT_S_DTS, 7) == 7);
}
"""
with tempfile.TemporaryDirectory() as tmp:
    binary = Path(tmp) / "route"
    subprocess.run(["cc", "-std=c11", "-Wall", "-Werror", "-x", "c", "-", "-o", str(binary)],
                   input=test, text=True, check=True)
    subprocess.run([str(binary)], check=True)
