#include <jni.h>
#include <cstring>
#include "dvfelplay/include/dvfelplay.h"

extern "C" JNIEXPORT jboolean JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_available(JNIEnv*, jobject) {
  return dvfp_available() != 0;
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_open(JNIEnv*, jobject, jint w, jint h) {
  return reinterpret_cast<jlong>(dvfp_open(w, h, DVFP_MODE_FEL));
}

// Input and output share the codec's direct buffer. Copy back only after filtering.
// The SC2/Gazelle library preserves the original P7 RPU and queues native UVM EL images.
extern "C" JNIEXPORT jint JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_filter(JNIEnv* env, jobject, jlong handle,
    jobject buffer, jint offset, jint size, jlong pts) {
  auto* base = static_cast<uint8_t*>(env->GetDirectBufferAddress(buffer));
  const auto capacity = env->GetDirectBufferCapacity(buffer);
  auto* h = reinterpret_cast<dvfp*>(handle);
  if (!base || !h || offset < 0 || size < 0 || offset + int64_t(size) > capacity) return -1;
  const uint8_t* out = nullptr;
  size_t length = 0;
  if (dvfp_filter(h, base + offset, size, &out, &length) < 0 || length > size_t(capacity - offset)) {
    dvfp_drop(h);
    return -1;
  }
  memmove(base + offset, out, length);
  dvfp_commit(h, pts);
  return static_cast<jint>(length);
}

extern "C" JNIEXPORT void JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_flush(JNIEnv*, jobject, jlong h) {
  dvfp_flush(reinterpret_cast<dvfp*>(h));
}
extern "C" JNIEXPORT void JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_close(JNIEnv*, jobject, jlong h) {
  dvfp_close(reinterpret_cast<dvfp*>(h));
}
