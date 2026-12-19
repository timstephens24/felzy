/* SPDX-License-Identifier: GPL-3.0-or-later */
#include <jni.h>
#include <dlfcn.h>
#include <stddef.h>

static int seek_handoff(int enabled)
{
    void *library = dlopen("libfelzy_dvfel.so", RTLD_NOW | RTLD_NOLOAD);
    if (!library) return 0;
    int (*handoff)(int) = NULL;
    *(void **)(&handoff) = dlsym(library, "dvfp_seek_handoff");
    const int result = handoff ? handoff(enabled) : 0;
    dlclose(library);
    return result;
}

JNIEXPORT jboolean JNICALL
Java_com_timstephens24_felzy_mpv_NativeFelControl_seekHandoffNative(JNIEnv *env, jobject self, jboolean enabled)
{
    (void)env; (void)self;
    return seek_handoff(enabled != JNI_FALSE) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jstring JNICALL
Java_com_timstephens24_felzy_mpv_NativeFelControl_playbackInfoNative(JNIEnv *env, jobject self)
{
    (void)self;
    void *library = dlopen("libfelzy_dvfel.so", RTLD_NOW | RTLD_NOLOAD);
    if (!library) return NULL;
    int (*snapshot)(char *, size_t) = NULL;
    *(void **)(&snapshot) = dlsym(library, "dvfp_playback_info");
    char buffer[512];
    jstring result = snapshot && snapshot(buffer, sizeof(buffer)) ? (*env)->NewStringUTF(env, buffer) : NULL;
    dlclose(library);
    return result;
}

JNIEXPORT jint JNICALL
Java_com_timstephens24_felzy_mpv_NativeFelControl_setEnabledNative(JNIEnv *env, jobject self, jboolean enabled)
{
    void *library;
    int (*set_enabled)(int);
    int result;
    (void)env; (void)self;
    if (enabled == JNI_FALSE) seek_handoff(0);
    library = dlopen("libavcodec.so", RTLD_NOW | RTLD_NOLOAD);
    if (!library) return -1;
    *(void **)(&set_enabled) = dlsym(library, "av_mediacodec_set_native_fel_enabled");
    result = set_enabled ? set_enabled(enabled != JNI_FALSE) : -1;
    dlclose(library);
    return result;
}

/* Capability query only. dvfp_available validates the versioned INFO ioctl for the detected board. */
JNIEXPORT jboolean JNICALL
Java_com_timstephens24_felzy_mpv_NativeFelControl_availableNative(JNIEnv *env, jobject self)
{
    (void)env; (void)self;
    void *library = dlopen("libfelzy_dvfel.so", RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE);
    if (!library) return JNI_FALSE;
    int (*available)(void) = NULL;
    *(void **)(&available) = dlsym(library, "dvfp_available");
    const int result = available ? available() : 0;
    dlclose(library);
    return result ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT jint JNICALL
Java_com_timstephens24_felzy_mpv_NativeFelControl_seekFrameReadyNative(JNIEnv *env, jobject self)
{
    (void)env; (void)self;
    void *library = dlopen("libfelzy_dvfel.so", RTLD_NOW | RTLD_NOLOAD);
    if (!library) return -1;
    int (*ready)(void) = NULL;
    *(void **)(&ready) = dlsym(library, "dvfp_seek_frame_ready");
    const int result = ready ? ready() : -1;
    dlclose(library);
    return result;
}
