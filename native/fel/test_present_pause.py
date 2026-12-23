"""Run the pinned MediaCodec presentation code without an Android device."""

from pathlib import Path
import subprocess
import sys
import tempfile


source = Path(sys.argv[1]).read_text(encoding="utf-8")
feedback = source[source.index("static void present_feedback("):]
feedback = feedback[:feedback.index("\n}") + 2]
stats = source[source.index("#define PRESENT_INTENTS"):source.index("static uint64_t present_failures")]
pause = source[source.index("static void set_paused(struct vo *vo, bool paused)"):]
# Exercise the no-OSD path without pulling in the Android OSD thread.
pause = pause[:pause.index("mp_mutex_lock(&p->osd.lock);")] + "}"
test = """
#include <assert.h>
#include <stdint.h>
#include <stdbool.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
""" + stats + """
struct priv {
    bool cur_synthetic;
    struct present_stats present;
    bool osd_threads_created;
    const char *present_source;
    int64_t queue_period;
    double cur_duration;
};
struct vo { struct priv *priv; int drops; };
struct release_target { int64_t now, timestamp, vsync; bool late; };
typedef struct { int64_t media_time_us, system_nano; } AVMediaCodecRendered;
typedef struct { AVMediaCodecRendered report; bool pending; } AVMediaCodecBuffer;
#define MP_VERBOSE(...) ((void)0)
#define MP_ARRAY_SIZE(a) (sizeof(a) / sizeof((a)[0]))
#define av_mediacodec_rendered_source(b) "jni"
#define av_mediacodec_buffer_get_pts(b) ((b)->report.media_time_us)
#define present_reports_on(p) true
#define vo_increment_drop_count(v, n) ((v)->drops += (n))
static int av_mediacodec_drain_rendered(AVMediaCodecBuffer *b,
                                      AVMediaCodecRendered *out, int capacity)
{
    if (!b->pending || capacity < 1)
        return 0;
    b->pending = false;
    *out = b->report;
    return 1;
}
""" + feedback + pause + """
int main(void)
{
    struct priv p = {0};
    struct vo vo = {&p};
    struct present_stats *s = &p.present;
    const int64_t frame = 40000000;
    present_reset(s);
    present_record(s, 0, frame, frame);
    present_record(s, 40000, 3 * frame, frame);
    set_paused(&vo, true);
    set_paused(&vo, false);
    present_record(s, 80000, 53 * frame, frame);
    present_record(s, 120000, 54 * frame, frame);
    present_record(s, 160000, 56 * frame, frame);
    // Delayed reports still count genuine long holds on both sides.
    assert(!present_observe(s, 0, frame, frame));
    assert(present_observe(s, 40000, 3 * frame, frame));
    assert(!present_observe(s, 80000, 53 * frame, frame));
    assert(!present_observe(s, 120000, 54 * frame, frame));
    assert(present_observe(s, 160000, 56 * frame, frame));
    assert(s->measured == 5 && s->missed == 2 && !s->unmatched);

    const int64_t period = 16683333;
    p.queue_period = period;
    p.cur_duration = period;
    set_paused(&vo, true);
    set_paused(&vo, false);
    // Every submission is late, but all 1,516 frames are shown on cadence.
    for (int i = 0; i < 1516; ++i) {
        int64_t t = (int64_t)(i + 300) * period;
        AVMediaCodecBuffer b = {{i * 16683, t}, true};
        present_feedback(&vo, &b, (struct release_target){.late=true, .now=t-1000}, 0);
    }
    assert(vo.drops == 0 && s->late == 1516 && s->untimed == 1516);
    // A two-refresh hold is measurable, but both frames were submitted.
    int64_t t = 1817 * period;
    AVMediaCodecBuffer b = {{30000000, t}, true};
    present_feedback(&vo, &b, (struct release_target){.late=true, .now=t-1000}, 0);
    assert(vo.drops == 0 && s->missed == 3);
    AVMediaCodecBuffer invalid = {{30016683, 0}, true};
    present_feedback(&vo, &invalid, (struct release_target){.late=true, .now=t+period}, 0);
    assert(vo.drops == 0 && s->unclocked == 1);
    // Normal timed submissions can also get irregular render timestamps.
    // A missing callback is inconclusive, even after its intent expires.
    present_reset(s);
    uint32_t prior_misses = s->missed;
    for (int i = 0; i < PRESENT_INTENTS + 4; ++i) {
        int64_t when = t + i * period;
        AVMediaCodecBuffer timed = {{i * 16683, when + (i ? period : 0)}, i < 2};
        present_feedback(&vo, &timed,
                         (struct release_target){.timestamp=when, .vsync=when}, 0);
    }
    assert(s->missed == prior_misses + 1 && s->overrun == 2 && vo.drops == 0);
    // Failed output submissions count even without feedback. A synthetic
    // redraw failure is not a lost source frame.
    present_feedback(&vo, &b, (struct release_target){.timestamp=t}, -1);
    assert(vo.drops == 1);
    p.cur_synthetic = true;
    present_feedback(&vo, &b, (struct release_target){0}, -1);
    assert(vo.drops == 1);
    p.cur_synthetic = false;
    present_feedback(&vo, &b, (struct release_target){.late=true}, -1);
    assert(vo.drops == 2 && s->missed == prior_misses + 1);
}
"""
with tempfile.TemporaryDirectory() as tmp:
    exe = Path(tmp) / "test_pause"
    subprocess.run(["cc", "-std=c11", "-x", "c", "-", "-lm", "-o", exe],
                   input=test, text=True, check=True)
    subprocess.run([exe], cwd=tmp, check=True)
