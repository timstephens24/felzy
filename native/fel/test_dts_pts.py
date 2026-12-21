"""Run the patched mpv audio timestamp function with synthetic frame sequences."""

from pathlib import Path
import subprocess
import sys
import tempfile


source = Path(sys.argv[1]).read_text()
start = source.index("static void correct_audio_pts(")
function = source[start:source.index("\n}", start) + 2]
test = r"""
#include <assert.h>
#include <math.h>
#include <stdbool.h>
#include <string.h>
#define MP_NOPTS_VALUE (-1e20)
#define MP_STATS(...) ((void)0)
#define MP_WARN(...) ((void)0)
#define mp_mutex_lock(...) ((void)0)
#define mp_mutex_unlock(...) ((void)0)
struct mp_aframe { double pts, len; };
struct params { const char *codec; };
struct header { bool missing_timestamps; };
struct priv {
    double pts, play_dir;
    bool pts_reset;
    struct params *codec;
    struct header *header;
};
#define mp_aframe_get_pts(f) ((f)->pts)
#define mp_aframe_duration(f) ((f)->len)
#define mp_aframe_set_pts(f, t) ((f)->pts = (t))
""" + function + r"""
static void check(struct priv *p, double pts, double expected) {
    struct mp_aframe frame = {pts, 512.0 / 48000};
    correct_audio_pts(p, &frame);
    assert(fabs(frame.pts - expected) < 1e-8);
}
int main(void) {
    struct params params = {"dts"};
    struct header header = {false};
    struct priv p = {.pts = MP_NOPTS_VALUE, .play_dir = 1,
                     .codec = &params, .header = &header};
    check(&p, 10, 10);
    for (int i = 0; i < 40; i++)
        check(&p, p.pts - 0.075, p.pts);
    check(&p, p.pts + 0.0005, p.pts);
    check(&p, 11, 11);
    check(&p, 10.9, 10.9);
    check(&p, p.pts - 0.005, p.pts - 0.005);
    p.pts = MP_NOPTS_VALUE;
    check(&p, 10.85, 10.85);
    check(&p, 25, 25);
    assert(p.pts_reset);
    params.codec = "aac";
    check(&p, 24.95, 24.95);
    params.codec = "dts";
    p.play_dir = -1;
    p.pts = -10;
    check(&p, 10.02, -(10.02 + 512.0 / 48000));
}
"""
with tempfile.TemporaryDirectory() as tmp:
    exe = Path(tmp) / "test_dts_pts"
    subprocess.run(["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-x", "c",
                    "-", "-lm", "-o", exe], input=test, text=True, check=True)
    subprocess.run([exe], check=True)
