/* SPDX-License-Identifier: GPL-3.0-or-later
 * Exercise real Choreographer callbacks after closing loader references.
 * Does not open a compositor, EL decoder or /dev/dvfel playback session.
 */
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <unistd.h>

int main(void)
{
    for (int i = 0; i < 3; i++) {
        void *lib = dlopen("libfelzy_dvfel.so", RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE);
        int64_t (*snap)(int64_t);
        Dl_info info;
        if (!lib) { fprintf(stderr, "%s\n", dlerror()); return 1; }
        *(void **)(&snap) = dlsym(lib, "dvfp_snap_present_ns");
        if (!snap) return 2;
        snap(0); /* Starts the real process-lifetime VsyncTracker. */
        usleep(200000);
        dlclose(lib);
        usleep(250000); /* Multiple callbacks after closing the reference. */
        if (!dladdr((void *)snap, &info)) return 3;
        snap(0);
        printf("PASS: cycle %d, vsync callback code remains live after dlclose\n", i + 1);
    }
    return 0;
}
