//!HOOK MAIN
//!BIND HOOKED
//!DESC Felzy edge-limited sharpening

vec4 hook() {
    vec4 center = HOOKED_tex(HOOKED_pos);
    vec3 blur = (HOOKED_texOff(vec2(-1, 0)).rgb + HOOKED_texOff(vec2(1, 0)).rgb
               + HOOKED_texOff(vec2(0, -1)).rgb + HOOKED_texOff(vec2(0, 1)).rgb) * 0.25;
    vec3 detail = clamp((center.rgb - blur) * 0.7, vec3(-0.055), vec3(0.055));
    return vec4(center.rgb + detail, center.a);
}
