"""Run the pinned MediaCodec presentation code without an Android device."""

from pathlib import Path
import subprocess
import sys
import tempfile


source = Path(sys.argv[1]).read_text(encoding="utf-8")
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
""" + stats + """
struct priv { struct present_stats present; bool osd_threads_created; };
struct vo { struct priv *priv; };
""" + pause + """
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
}
"""
with tempfile.TemporaryDirectory() as tmp:
    exe = Path(tmp) / "test_pause"
    subprocess.run(["cc", "-std=c11", "-x", "c", "-", "-lm", "-o", exe],
                   input=test, text=True, check=True)
    subprocess.run([exe], cwd=tmp, check=True)
