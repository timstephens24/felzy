/* SPDX-License-Identifier: GPL-3.0-or-later
 * Exercise protocol and descriptor lifetime without a kernel module. */
#define _DEFAULT_SOURCE
#include <assert.h>
#include <fcntl.h>
#include <stdint.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static int gazelle = 1, present = 1, writable = 1, result = 8;
static int opens, writes, closes;
static uint8_t message[8];

#define PROP_VALUE_MAX 92
static int fake_property(const char *key, char *value)
{
    assert(!strcmp(key, "ro.product.device"));
    strcpy(value, gazelle ? "gazelle" : "jarvis2");
    return (int)strlen(value);
}

static int fake_stat(const char *path, struct stat *st)
{
    assert(!strcmp(path, "/dev/ftav_chroma"));
    st->st_mode = S_IFCHR;
    return present ? 0 : -1;
}

static int fake_open(const char *path, int flags)
{
    assert(!strcmp(path, "/dev/ftav_chroma"));
    assert(flags == (O_WRONLY | O_CLOEXEC | O_NOFOLLOW));
    opens++;
    return writable ? 0 : -1; /* 0 is a valid descriptor. */
}

static ssize_t fake_write(int fd, const void *buf, size_t count)
{
    assert(fd == 0 && count == sizeof(message));
    memcpy(message, buf, count);
    writes++;
    return result;
}

static int fake_close(int fd)
{
    assert(fd == 0);
    closes++;
    return 0;
}

#define __system_property_get fake_property
#define lstat fake_stat
#define open fake_open
#define write fake_write
#define close fake_close
#include "mediacodec_chroma.h"

static void play(int dv, int fel, int loc, int flags)
{
    FelzyChroma c = {0};
    int prev = opens;
    const uint8_t expected[] = {1, loc, flags, 0, 0, 15, 112, 8};
    felzy_chroma_prepare(&c, 3840, 2160, 1, 1, loc);
    c.dolby_vision = dv;
    felzy_chroma_start(&c, fel);
    felzy_chroma_start(&c, fel);
    if (flags < 0) {
        assert(opens == prev && !c.fd_plus_one);
    } else {
        assert(opens == prev + 1 && c.fd_plus_one);
        assert(!memcmp(message, expected, sizeof(expected)));
    }
    felzy_chroma_close(&c);
    felzy_chroma_close(&c);
    assert(!c.fd_plus_one && closes == writes);
}

int main(void)
{
    FelzyChroma c = {0};
    felzy_chroma_prepare(&c, 1920, 1080, 1, 1, 2);
    felzy_chroma_prepare(&c, 3840, 2160, 1, 0, 2);
    felzy_chroma_prepare(&c, 3840, 2160, 2, 1, 2);
    felzy_chroma_prepare(&c, 3840, 2160, 1, 1, 6);
    felzy_chroma_prepare(&c, 3840, 2159, 1, 1, 2);
    assert(!c.pending);
    gazelle = 0;
    play(0, 0, 2, -1);
    gazelle = 1;
    present = 0;
    play(1, 1, 2, -1);
    present = 1;
    play(1, 0, 0, -1);
    play(1, 1, 255, -1);
    assert(!opens && !writes && !closes);

    /* Denied, busy/rate limited, short write. Never retry per frame. */
    for (int i = 0; i < 3; i++) {
        writable = i != 0;
        result = i == 2 ? 7 : -1;
        felzy_chroma_prepare(&c, 3840, 2160, 1, 1, 2);
        felzy_chroma_start(&c, 0);
        felzy_chroma_start(&c, 0);
        assert(!c.fd_plus_one && opens == i + 1 && writes == i && closes == i);
        felzy_chroma_close(&c);
    }
    result = 8;
    play(1, 1, 2, 4);
    play(1, 0, 2, 0);
    play(0, 0, 2, 2);
    play(0, 0, 0, 2);
    play(0, 0, 255, 2);
    play(1, 0, 5, 0);
    return 0;
}
