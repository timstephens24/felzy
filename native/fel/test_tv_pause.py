"""Exercise the Android TV keep-alive policy and carrier writer on the host."""

from pathlib import Path
import re
import subprocess
import sys
import tempfile


src = Path(sys.argv[1]).read_text(encoding="utf8")


def function(signature):
    start = src.index(signature)
    return src[start:src.index("\n}", start) + 2]


code = r"""
#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#define PROP_VALUE_MAX 92
#define MAT_BURST_SIZE 61440
enum { AF_FORMAT_S_AC3, AF_FORMAT_S_EAC3, AF_FORMAT_S_DTS, AF_FORMAT_S_TRUEHD,
       AF_FORMAT_S_DTSHD, AF_FORMAT_PCM };
enum { IEC61937_AC3=1, IEC61937_DTS1=11, IEC61937_DTS2=12, IEC61937_DTS3=13,
       IEC61937_DTSHD=17, IEC61937_EAC3=21, IEC61937_TRUEHD=22 };
static const uint8_t iec_preamble[] = {0x72,0xf8,0x1f,0x4e};
static const char *device, *product = "SEI804HM", *brand = "Homatics";
static struct { int ENCODING_IEC61937; } AudioFormat = {13};
struct ao { int format, samplerate; };
enum { ROUTE_UNKNOWN = -1, ROUTE_NONE, ROUTE_OFFLOAD, ROUTE_BITSTREAM };
static int support = ROUTE_BITSTREAM;
static int AudioTrack_routeSupport(struct ao *ao, int encoding, int rate, int mask) {
    assert(encoding == 13 && rate == ao->samplerate && mask == 12);
    return support;
}
static int __system_property_get(const char *key, char *out) {
    if (!strcmp(key, "ro.product.name")) strcpy(out, product);
    else if (!strcmp(key, "ro.product.brand")) strcpy(out, brand);
    else {
        assert(!strcmp(key, "ro.build.characteristics"));
        strcpy(out, device);
    }
    return strlen(out);
}
"""
for name in ("int iec_burst_bytes", "bool tv_audio_device",
             "bool homatics_carrier", "bool tv_pause_format", "void fill_tv_silence"):
    code += function("static " + name) + "\n"

units = re.findall(r"static const uint8_t silence_(?:ac3|eac3|dts)_\d+\[.*?\n};", src, re.S)
assert len(units) == 6
code += "\n".join(units)
code += r"""
static void check(int format, int type, int period, int count, const uint8_t *unit, int n) {
    uint8_t data[24577] = {0};
    data[period * count] = 0xaa;
    fill_tv_silence(data, period * count, format, unit, n);
    assert(data[period * count] == 0xaa);
    for (int i = 0; i < count; i++) {
        uint8_t *p = data + i * period;
        assert(!memcmp(p, iec_preamble, 4));
        assert(p[4] == type && p[5] == 0);
        assert((p[6] | p[7] << 8) == (type == 21 ? n : n * 8));
        for (int j = 0; j < n; j++) assert(p[8+j] == unit[j^1]);
        for (int j = 8+n; j < period; j++) assert(p[j] == 0);
    }
}
#define TEST(f,t,p,c,u) check(f,t,p,c,u,sizeof(u))
int main(void) {
    struct ao ao = {AF_FORMAT_S_AC3, 48000};
    for (int f = 0; f <= AF_FORMAT_PCM; f++) {
        ao.format = f;
        assert(homatics_carrier(&ao, 12) == (f == AF_FORMAT_S_AC3 || f == AF_FORMAT_S_DTS));
    }
    ao.format = AF_FORMAT_S_DTS;
    for (support = ROUTE_UNKNOWN; support < ROUTE_BITSTREAM; support++)
        assert(!homatics_carrier(&ao, 12));
    ao.samplerate = 44100;
    assert(!homatics_carrier(&ao, 12));
    ao.samplerate = 48000;
    product = "other";
    assert(!homatics_carrier(&ao, 12));
    product = "SEI804HM";
    brand = "other";
    assert(!homatics_carrier(&ao, 12));
    brand = "Homatics";
    AudioFormat.ENCODING_IEC61937 = 0;
    assert(!homatics_carrier(&ao, 12));
    device = "tv,nosdcard"; assert(tv_audio_device());
    device = "nosdcard,television"; assert(tv_audio_device());
    device = "tablet,notv"; assert(!tv_audio_device());
    device = ""; assert(!tv_audio_device());
    for (int raw = 0; raw <= 1; raw++) {
        assert(tv_pause_format(AF_FORMAT_S_DTS, 48000, raw));
        assert(tv_pause_format(AF_FORMAT_S_AC3, 48000, raw));
        assert(tv_pause_format(AF_FORMAT_S_EAC3, raw ? 48000 : 192000, raw));
        for (int f = 0; f <= AF_FORMAT_PCM; f++) {
            assert(!tv_pause_format(f, 44100, raw));
            if (f >= AF_FORMAT_S_TRUEHD) assert(!tv_pause_format(f, 48000, raw));
        }
    }
    TEST(AF_FORMAT_S_AC3, 1, 6144, 1, silence_ac3_20);
    TEST(AF_FORMAT_S_AC3, 1, 6144, 1, silence_ac3_51);
    TEST(AF_FORMAT_S_EAC3, 21, 24576, 1, silence_eac3_20);
    TEST(AF_FORMAT_S_EAC3, 21, 24576, 1, silence_eac3_51);
    for (int count = 1; count <= 4; count *= 2) {
        TEST(AF_FORMAT_S_DTS, 11, 2048, count, silence_dts_20);
        TEST(AF_FORMAT_S_DTS, 11, 2048, count, silence_dts_51);
    }
    uint8_t partial[128] = {0};
    fill_tv_silence(partial, 128, AF_FORMAT_S_DTS, silence_dts_51, sizeof(silence_dts_51));
    assert(!partial[0]);
}
"""
with tempfile.TemporaryDirectory() as tmp:
    exe = Path(tmp) / "tv_pause"
    subprocess.run(["cc", "-std=gnu11", "-Wall", "-Wextra", "-Werror", "-x", "c",
                    "-", "-o", exe], input=code, text=True, check=True)
    subprocess.run([exe], check=True)
