"""Check the Android IEC startup gates from the patched mpv sources."""
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(sys.argv[1]) / "player"
video = (root / "video.c").read_text(encoding="utf8")
audio = (root / "audio.c").read_text(encoding="utf8")
gates = video[video.index("    // Give the audio synchronizer"):]
gates = gates[:gates.index("    mpctx->time_frame -=")]
offset = audio[audio.index("    // A small initial offset"):]
offset = offset[:offset.index("    if (pts != MP_NOPTS_VALUE")]
test = r"""
#include <assert.h>
#include <stdbool.h>
#include <string.h>
enum { STATUS_SYNCING, STATUS_READY, STATUS_PLAYING };
enum { PCM, AF_FORMAT_S_AC3, AF_FORMAT_S_EAC3, TRUEHD, AF_FORMAT_S_DTS, DTSHD };
#define MP_NOPTS_VALUE -1e90
static bool onn, early_display;
#define ao_early_dolby_display() early_display
enum { PL_COLOR_TRC_PQ = 16, PL_COLOR_PRIM_BT_2020 = 9 };
static struct { struct { int transfer, primaries; struct { float max_luma; } hdr; } color; } params, *p = &params;
#define AF_FORMAT_S_DTSHD DTSHD
#define af_fmt_is_pcm(f) ((f) == PCM)
#define ao_is_onn_4k_pro() onn
struct mp_chmap { int x; };
static struct chain { double iec_first_pull, ao_startup_preroll_until; int *ao; bool dts_hd_start; } chain;
static struct picture { double pts; } picture;
static struct context {
    int shown_vframes, video_status, audio_status;
    bool paused, hrseek_active;
    struct chain *ao_chain;
    int *ao;
    double video_speed, delay, video_pts;
    struct picture *next_frames[1];
} ctx;
static struct codec { int dv_profile; } video_codec = {8};
static struct stream { struct codec *codec; } stream = {&video_codec};
static struct track { struct stream *stream; } track = {&stream};
static struct { bool is_sparse; struct track *track; } vc = {.track=&track};
static struct { bool untimed, initial_audio_sync; double audio_delay; } options;
static struct driver { const char *name; } driver = {"mediacodec"};
static struct { struct driver *driver; } out = {&driver};
static int result, codec;
#define ao_get_name(a) "audiotrack"
#define ao_get_format(a,r,f,c) (*(r) = codec == AF_FORMAT_S_DTS ? 48000 : 192000, (void)(c), *(f) = *(a))
#define mp_time_sec() 10.0
#define ao_get_delay(a) 1.0
#define mp_set_timeout(m,t) result = 2
#define mp_wakeup_core(m) result = 1
static void check(void) {
    struct context *mpctx = &ctx;
    __typeof__(out) *vo = &out;
    __typeof__(options) *opts = &options;
    __typeof__(vc) *vo_c = &vc;
    result = 0;
""" + gates + r"""
}
static void adjust(double pts, double apts) {
    struct context *mpctx = &ctx;
    struct chain *ao_c = &chain;
""" + offset + r"""
}
int main(void) {
    options.initial_audio_sync = true;
    for (codec = PCM; codec <= DTSHD; codec++) {
        chain = (struct chain){0, 12, &codec};
        ctx = (struct context){.ao_chain=&chain, .ao=&codec, .video_speed=1, .next_frames={&picture}};
        ctx.hrseek_active = true;
        check(); assert(!result);
        ctx.hrseek_active = false;
        check();
        assert(result == (codec == AF_FORMAT_S_AC3 || codec == AF_FORMAT_S_EAC3 || codec == AF_FORMAT_S_DTS));
    }
    early_display = true;
    codec = AF_FORMAT_S_AC3;
    check(); assert(result == 1);
    ctx.video_status = STATUS_SYNCING;
    params.color.transfer = PL_COLOR_TRC_PQ;
    check(); assert(!result);
    params.color.transfer = 0;
    params.color.primaries = PL_COLOR_PRIM_BT_2020;
    params.color.hdr.max_luma = 1000;
    check(); assert(!result);
    codec = AF_FORMAT_S_EAC3;
    check(); assert(!result);
    video_codec.dv_profile = 0;
    check(); assert(result == 1);
    ctx.video_status = STATUS_SYNCING;
    video_codec.dv_profile = 8;
    early_display = false;
    onn = true;
    codec = AF_FORMAT_S_EAC3;
    check(); assert(!result);
    for (int profile = 0; profile <= 7; profile++) {
        ctx.video_status = STATUS_SYNCING;
        video_codec.dv_profile = profile;
        check(); assert(result == 1);
    }
    ctx.video_status = STATUS_SYNCING;
    vc.track = NULL;
    check(); assert(result == 1);
    vc.track = &track;
    video_codec.dv_profile = 8;
    for (codec = AF_FORMAT_S_AC3; codec <= AF_FORMAT_S_DTS; codec++) {
        ctx.video_status = STATUS_SYNCING;
        check(); assert(result == (codec == AF_FORMAT_S_AC3 || codec == AF_FORMAT_S_DTS));
    }
    chain.ao_startup_preroll_until = 0;
    for (codec = PCM; codec <= DTSHD; codec++) {
        ctx.hrseek_active = true;
        ctx.shown_vframes = 1;
        check(); assert(!result);
        ctx.shown_vframes = 0;
        ctx.video_status = STATUS_SYNCING;
        check(); assert(result == (codec == PCM || codec == AF_FORMAT_S_DTS));
        ctx.hrseek_active = false;
        ctx.video_status = STATUS_SYNCING;
        check();
        assert(result == (codec == PCM || codec == AF_FORMAT_S_DTS || codec == DTSHD));
    }
    ctx.audio_status = STATUS_PLAYING;
    chain.iec_first_pull = 10.15;
    check(); assert(result == 2);
    ctx.paused = true;
    check(); assert(!result);
    ctx.paused = false;
    chain.iec_first_pull = 10.03;
    check(); assert(!result);
    chain.iec_first_pull = -1;
    adjust(0, 0.042);
    assert(ctx.delay == 0.042);
    adjust(0, 0.2);
    assert(chain.iec_first_pull == 0 && ctx.delay == 0.042);
    ctx.audio_status = STATUS_PLAYING;
    ctx.delay = 1;
    chain.iec_first_pull = 10.1;
    check(); assert(result == 2);
    chain.iec_first_pull = 10;
    check(); assert(result == 0);
}
"""
with tempfile.TemporaryDirectory() as tmp:
    binary = Path(tmp) / "first-frame"
    subprocess.run(["cc", "-std=c11", "-Wall", "-Werror", "-x", "c", "-", "-o", str(binary)],
                   input=test, text=True, check=True)
    subprocess.run([str(binary)], check=True)
