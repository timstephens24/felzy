#include <jni.h>
#include <cstring>
#include <vector>
#include <android/log.h>
#include "dvfelplay/include/dvfelplay.h"

extern "C" JNIEXPORT jboolean JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_available(JNIEnv*, jobject) {
  return dvfp_available() != 0;
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_open(JNIEnv*, jobject, jint w, jint h) {
  return reinterpret_cast<jlong>(dvfp_open(w, h, DVFP_MODE_FEL));
}

// Every HDR10+ SEI accepted by DvBitstreamSanitizer contains this T.35 country/provider
// identifier. A match still goes through the existing parser; a miss avoids copying and
// scanning an entire FEL picture in Kotlin before the native filter scans it again.
extern "C" JNIEXPORT jboolean JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_mayContainHdr10Plus(JNIEnv* env, jobject,
    jobject buffer, jint offset, jint size) {
  const auto* base = static_cast<const uint8_t*>(env->GetDirectBufferAddress(buffer));
  const auto capacity = env->GetDirectBufferCapacity(buffer);
  if (!base || offset < 0 || size < 0 || int64_t(offset) + size > capacity) return JNI_TRUE;
  static constexpr uint8_t provider[] = {0xb5, 0x00, 0x3c};
  return memmem(base + offset, size, provider, sizeof(provider)) != nullptr;
}

// Input and output share the codec's direct buffer. Copy back only after filtering.
// The SC2/Gazelle library preserves the original P7 RPU and queues native UVM EL images.
extern "C" JNIEXPORT jint JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_filter(JNIEnv* env, jobject, jlong handle,
    jobject buffer, jint offset, jint size, jbyteArray initialization) {
  auto* base = static_cast<uint8_t*>(env->GetDirectBufferAddress(buffer));
  const auto capacity = env->GetDirectBufferCapacity(buffer);
  auto* h = reinterpret_cast<dvfp*>(handle);
  if (!base || !h || offset < 0 || size < 0 || offset + int64_t(size) > capacity) return -1;
  const uint8_t* out = nullptr;
  size_t length = 0;
  std::vector<uint8_t> input;
  const auto prefixSize = env->GetArrayLength(initialization);
  const uint8_t* in = base + offset;
  size_t inputSize = size;
  if (prefixSize > 0) {
    input.resize(size_t(prefixSize) + size);
    env->GetByteArrayRegion(initialization, 0, prefixSize, reinterpret_cast<jbyte*>(input.data()));
    if (env->ExceptionCheck()) return -1;
    memcpy(input.data() + prefixSize, in, size);
    in = input.data();
    inputSize = input.size();
  }
  if (dvfp_filter(h, in, inputSize, &out, &length) < 0 || length > size_t(capacity - offset)) {
    dvfp_drop(h);
    return -1;
  }
  memmove(base + offset, out, length);
  return static_cast<jint>(length);
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_probeFel(JNIEnv* env, jobject,
    jobject buffer, jint offset, jint size) {
  const auto* base = static_cast<uint8_t*>(env->GetDirectBufferAddress(buffer));
  auto capacity = env->GetDirectBufferCapacity(buffer);
  if (!base || offset < 0 || size < 0 || offset + int64_t(size) > capacity) return false;
  dvfp_rpu_info info{};
  return dvfp_probe(base + offset, size, &info) == 0 && info.profile == 7 &&
      info.el_type == DVFP_EL_FEL && info.has_el;
}

// Probe the first extractor sample before configuring either playback route.
// dvfp_probe uses libdovi's parsed RPU header, not the container's P7 codec tag.
extern "C" JNIEXPORT jint JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_probeEnhancementLayer(JNIEnv* env, jobject,
    jbyteArray data, jint offset, jint size) {
  if (!data || offset < 0 || size <= 0) return DVFP_EL_NONE;
  const auto length = env->GetArrayLength(data);
  if (offset > length || size > length - offset) return DVFP_EL_NONE;
  std::vector<uint8_t> sample;
  try { sample.resize(size); } catch (...) { return DVFP_EL_NONE; }
  env->GetByteArrayRegion(data, offset, size, reinterpret_cast<jbyte*>(sample.data()));
  if (env->ExceptionCheck()) return DVFP_EL_NONE;
  dvfp_rpu_info info{};
  return dvfp_probe(sample.data(), sample.size(), &info) == 0 && info.profile == 7
      ? info.el_type : DVFP_EL_NONE;
}

extern "C" JNIEXPORT void JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_commit(JNIEnv*, jobject, jlong h, jlong pts) {
  dvfp_commit(reinterpret_cast<dvfp*>(h), pts);
}
extern "C" JNIEXPORT void JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_drop(JNIEnv*, jobject, jlong h) {
  dvfp_drop(reinterpret_cast<dvfp*>(h));
}

extern "C" JNIEXPORT void JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_flush(JNIEnv*, jobject, jlong h) {
  dvfp_flush(reinterpret_cast<dvfp*>(h));
}
extern "C" JNIEXPORT void JNICALL
Java_com_edde746_plezy_exoplayer_NativeFelBridge_close(JNIEnv*, jobject, jlong h) {
  dvfp_stats stats{};
  dvfp_get_stats(reinterpret_cast<dvfp*>(h), &stats);
  __android_log_print(ANDROID_LOG_INFO, "PlezyNativeFel", "Closing FEL: EL inputs=%llu outputs=%llu decoded=%llu overflow=%llu",
      (unsigned long long)stats.el_inputs, (unsigned long long)stats.el_outputs,
      (unsigned long long)stats.el_decoded, (unsigned long long)stats.el_overflow);
  dvfp_close(reinterpret_cast<dvfp*>(h));
}
