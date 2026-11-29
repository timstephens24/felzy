/* SPDX-License-Identifier: GPL-3.0-or-later */
#include <jni.h>
#include <dlfcn.h>

JNIEXPORT jint JNICALL
Java_com_edde746_plezy_mpv_NativeFelControl_setEnabledNative(JNIEnv *env, jobject self, jboolean enabled)
{
    void *library;
    int (*set_enabled)(int);
    int result;
    (void)env; (void)self;
    library = dlopen("libavcodec.so", RTLD_NOW | RTLD_NOLOAD);
    if (!library) return -1;
    *(void **)(&set_enabled) = dlsym(library, "av_mediacodec_set_native_fel_enabled");
    result = set_enabled ? set_enabled(enabled != JNI_FALSE) : -1;
    dlclose(library);
    return result;
}
