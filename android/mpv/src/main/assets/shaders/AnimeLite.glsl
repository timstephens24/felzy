//!HOOK LUMA
//!BIND HOOKED
//!DESC Felzy AnimeLite
//!WHEN OUTPUT.w LUMA.w > OUTPUT.h LUMA.h > *

// Filter at source resolution before hardware bilinear enlargement.
vec4 hook() {
    vec4 center = HOOKED_tex(HOOKED_pos);
    float mean = 0.25 * (HOOKED_texOff(vec2(-1, 0)).r + HOOKED_texOff(vec2(1, 0)).r
                       + HOOKED_texOff(vec2(0, -1)).r + HOOKED_texOff(vec2(0, 1)).r);
    // Reinforce dark ink strokes without adding a bright outline.
    float ink = smoothstep(0.015, 0.12, mean - center.r);
    float boost = -min(max(mean - center.r, 0.0) * 0.55, 0.068) * ink;
    center.r = clamp(center.r + boost, 0.0, 1.0);
    return center;
}
