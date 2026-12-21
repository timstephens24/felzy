/* SPDX-License-Identifier: GPL-3.0-or-later
 * Optional Fire TV AV chroma protocol v1. The descriptor owns the session.
 * https://github.com/signde/firetv-passthrough/blob/main/docs/CHROMA-INTERFACE.md
 */
#ifndef FELZY_MEDIACODEC_CHROMA_H
#define FELZY_MEDIACODEC_CHROMA_H

#include <fcntl.h>
#include <stdint.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#ifdef __ANDROID__
#include <sys/system_properties.h>
#endif

typedef struct FelzyChroma {
    int pending, in_band, dolby_vision;
    int fd_plus_one; /* MediaCodec private data starts zeroed. */
    uint8_t request[8];
} FelzyChroma;

static void felzy_chroma_prepare(FelzyChroma *c, int width, int height,
                                 int format, int progressive, int location)
{
    if (!progressive || format != 1 || width < 3200 || width > 4096 ||
        height < 240 || height > 2160 || ((width | height) & 1) ||
        (location != 255 && (unsigned)location > 5))
        return;

    c->request[0] = 1;
    c->request[1] = location;
    c->request[4] = width;
    c->request[5] = width >> 8;
    c->request[6] = height;
    c->request[7] = height >> 8;
    c->pending = 1;
}

static int felzy_chroma_available(void)
{
    char device[PROP_VALUE_MAX] = {0};
    struct stat st;
    return __system_property_get("ro.product.device", device) > 0 &&
           !strcmp(device, "gazelle") && !lstat("/dev/ftav_chroma", &st) &&
           S_ISCHR(st.st_mode);
}

/* Only the shared device advertises support. Native FEL can be provided
 * independently, e.g. by Tesseract VP. Never retry on a busy decoder. */
static void felzy_chroma_start(FelzyChroma *c, int native_fel)
{
    int fd;

    if (!c->pending)
        return;
    c->pending = 0;
    if (c->dolby_vision && (c->request[1] < 2 || c->request[1] == 255))
        return;
    if (!felzy_chroma_available())
        return;

    c->request[2] = c->dolby_vision ? (native_fel ? 4 : 0) : 2;
    fd = open("/dev/ftav_chroma", O_WRONLY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0)
        return;
    if (write(fd, c->request, sizeof(c->request)) == sizeof(c->request))
        c->fd_plus_one = fd + 1;
    else
        close(fd);
}

static void felzy_chroma_close(FelzyChroma *c)
{
    if (c->fd_plus_one)
        close(c->fd_plus_one - 1);
    memset(c, 0, sizeof(*c));
}
#endif
