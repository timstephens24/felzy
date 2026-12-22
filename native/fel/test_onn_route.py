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
test = r"""
#include <assert.h>
#include <stdbool.h>
#include <string.h>
#define PROP_VALUE_MAX 92
enum { AF_FORMAT_S_DTS, AF_FORMAT_S_DTSHD, ROUTE_BITSTREAM };
static const char *board = "jarvis2", *maker = "onn";
static int support = ROUTE_BITSTREAM;
static struct { int ENCODING_IEC61937; } AudioFormat = {1};
static int __system_property_get(const char *key, char *value) {
    strcpy(value, !strcmp(key, "ro.product.device") ? board : maker);
    return strlen(value);
}
#define AudioTrack_routeSupport(a,f,r,c) support
""" + device + r"""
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
int main(void) {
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
