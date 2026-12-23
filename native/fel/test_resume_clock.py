"""Exercise the actual mpv pull-resume critical section with a racing worker."""
from pathlib import Path
import subprocess
import sys
import tempfile

source = Path(sys.argv[1]).read_text(encoding="utf8")
start = source.index("void ao_set_paused(")
body = source[start:source.index("\n}", start) + 2]
test = r"""
#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
struct buffer_state {
    int lock;
    bool playing, paused, streaming, recover_pause, hw_paused;
    int prepause_state;
    int64_t queued_time_ns, end_time_ns;
};
struct ao {
    struct buffer_state *buffer_state;
    bool stream_silence, untimed;
    struct driver {
        bool write;
        bool (*set_pause)(struct ao *, bool);
        void (*start)(struct ao *);
        void (*reset)(struct ao *);
    } *driver;
};
static int64_t written;
static int64_t mp_time_ns(void) { return 4000000000LL; }
static void mp_mutex_lock(int *lock) { assert(!*lock); *lock = 1; }
static void mp_mutex_unlock(int *lock) { assert(*lock); *lock = 0; }
#define ao_is_playing(a) true
#define ao_drain(a) assert(false)
#define get_dev_state(a,b) assert(false)
#define ao_wakeup(a) ((void)0)
static bool resume(struct ao *ao, bool paused) {
    assert(!paused && !ao->buffer_state->lock);
    if (written)
        ao->buffer_state->end_time_ns = mp_time_ns() + written;
    return true;
}
""" + body + r"""
int main(void) {
    struct driver driver = {.set_pause=resume};
    for (int i = 0; i < 3; i++) {
        struct buffer_state state = {.paused=true, .playing=true, .hw_paused=true,
            .queued_time_ns=401000000, .end_time_ns=401000000};
        struct ao ao = {.buffer_state=&state, .driver=&driver};
        written = i == 0 ? 0 : i == 1 ? 526000000 : 300000000;
        ao_set_paused(&ao, false, false);
        assert(!state.lock && !state.paused && state.streaming);
        assert(state.end_time_ns == mp_time_ns() + (written ? written : state.queued_time_ns));
    }
}
"""
with tempfile.TemporaryDirectory() as tmp:
    binary = Path(tmp) / "resume"
    subprocess.run(["cc", "-std=c11", "-Wall", "-Werror", "-x", "c", "-", "-o", str(binary)],
                   input=test, text=True, check=True)
    subprocess.run([str(binary)], check=True)
