//!HOOK LUMA
//!BIND HOOKED
//!DESC Felzy FastUpscale
//!WHEN OUTPUT.w LUMA.w > OUTPUT.h LUMA.h > *

// Filter at source resolution before hardware bilinear enlargement.
vec4 hook() {
    vec4 center = HOOKED_tex(HOOKED_pos);
    float mean = 0.25 * (HOOKED_texOff(vec2(-1, 0)).r + HOOKED_texOff(vec2(1, 0)).r
                       + HOOKED_texOff(vec2(0, -1)).r + HOOKED_texOff(vec2(0, 1)).r);
    // Limit overshoot on high-contrast edges.
    float boost = clamp(0.8 * (center.r - mean), -0.045, 0.045);
    center.r = clamp(center.r + boost, 0.0, 1.0);
    return center;
}
