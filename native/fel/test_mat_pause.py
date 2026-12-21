"""Verify the Android pause carrier against the pinned FFmpeg muxer."""

from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile


mpv = Path(sys.argv[1])
muxer = Path(sys.argv[2]).read_text(encoding="utf-8")
driver = (mpv / "audio/out/ao_audiotrack.c").read_text(encoding="utf-8")
clock = (mpv / "audio/out/buffer.c").read_text(encoding="utf-8")


def function(source, signature):
    start = source.index(signature)
    return source[start:source.index("\n}", start) + 2]


def marker(name):
    data = muxer.split(f"mat_{name}_code[", 1)[1].split("{", 1)[1].split("}", 1)[0]
    # IEC 61937 transports big-endian MAT words in little-endian order.
    raw = bytes(int(value, 16) for value in re.findall(r"0x[0-9a-fA-F]+", data))
    return b"".join(raw[i:i+2][::-1] for i in range(0, len(raw), 2))


expected = bytearray(61440)
struct.pack_into("<4H", expected, 0, 0xf872, 0x4e1f, 0x16, 61424)
for offset, name in [(8, "start"), (8 + 30708, "middle"), (8 + 61424 - 16, "end")]:
    code = marker(name)
    assert code
    expected[offset:offset+len(code)] = code

test = """
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#define AF_FORMAT_S_TRUEHD 1
#define MPMAX(a,b) ((a) > (b) ? (a) : (b))
struct buffer_state { int lock; int64_t end_time_ns; };
struct ao { int stream_silence, format; struct buffer_state *buffer_state; };
static void mp_mutex_lock(int *lock) { assert(!*lock); *lock = 1; }
static void mp_mutex_unlock(int *lock) { assert(*lock); *lock = 0; }
static int64_t mp_time_ns(void) { return 1000000000; }
static const char *ao_get_name(struct ao *ao) { return "audiotrack"; }
""" + function(driver, "static void fill_empty_dtshd(") + "\n" + function(driver, "static void fill_empty_mat(") + "\n" + function(
    clock, "void ao_report_mat_end("
) + "\n" + function(clock, "int64_t ao_mat_lead(") + """
int main(void) {
    for (int subtype = 0; subtype <= 5; ++subtype) {
        const uint8_t last[] = {0x72, 0xf8, 0x1f, 0x4e, 0x11, subtype, 0xfe, 0xff};
        uint8_t silence[32] = {0};
        fill_empty_dtshd(silence, last);
        const uint8_t expected[32] = {0x72, 0xf8, 0x1f, 0x4e, 0x11, subtype, 24, 0,
                                      0, 1, 0, 0, 0, 0, 0, 0, 0xfe, 0xfe, 0, 0};
        assert(!memcmp(silence, expected, sizeof(silence)));
    }
    struct buffer_state state = {0};
    struct ao ao = {0, AF_FORMAT_S_TRUEHD, &state};
    ao_report_mat_end(&ao, 1040000000);
    assert(!state.end_time_ns && !ao_mat_lead(&ao));
    ao.stream_silence = 1;
    ao_report_mat_end(&ao, 1040000000);
    assert(ao_mat_lead(&ao) == 40000000);
    ao_report_mat_end(&ao, 1060000000);
    assert(ao_mat_lead(&ao) == 60000000 && !state.lock);
    ao.format = 0;
    assert(!ao_mat_lead(&ao));
    uint8_t burst[61440 + 2] = {0};
    burst[0] = burst[61441] = 42;
    fill_empty_mat(burst + 1);
    assert(burst[0] == 42 && burst[61441] == 42);
    return fwrite(burst + 1, 1, 61440, stdout) == 61440 ? 0 : 1;
}
"""
with tempfile.TemporaryDirectory() as tmp:
    exe = Path(tmp) / "test_mat_pause"
    subprocess.run(["cc", "-std=c11", "-x", "c", "-", "-o", exe],
                   input=test, text=True, check=True)
    assert subprocess.check_output([exe]) == expected
