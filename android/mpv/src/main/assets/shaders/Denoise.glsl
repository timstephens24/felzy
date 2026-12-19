//!HOOK MAIN
//!BIND HOOKED
//!DESC Felzy edge-preserving spatial denoise

vec4 hook() {
    vec4 center = HOOKED_tex(HOOKED_pos);
    vec3 sum = center.rgb;
    float total = 1.0;
    for (int y = -1; y <= 1; ++y) {
        for (int x = -1; x <= 1; ++x) {
            if (x == 0 && y == 0) continue;
            vec3 tap = HOOKED_tex(HOOKED_pos + vec2(float(x), float(y)) * HOOKED_pt).rgb;
            vec3 delta = tap - center.rgb;
            float weight = exp2(-350.0 * dot(delta, delta)) * (x*y == 0 ? 1.0 : 0.6);
            sum += tap * weight;
            total += weight;
        }
    }
    return vec4(sum / total, center.a);
}
