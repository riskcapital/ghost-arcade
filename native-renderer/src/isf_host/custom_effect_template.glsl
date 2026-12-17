#version 450
layout(location = 0) in vec2 ghost_uv_in;
layout(location = 0) out vec4 ghost_out;
layout(set = 0, binding = 0) uniform texture2D ghost_src;
layout(set = 0, binding = 1) uniform sampler ghost_smp;
layout(set = 0, binding = 2, std140) uniform GhostFx {
  vec4 ghost_res_time;
  vec4 ghost_effect;
  vec4 ghost_reserved[4];
  vec4 ghost_source_rect;
  vec4 ghost_slots[16];
};
vec2 vUv;
vec4 ghost_frag_color;
vec4 ghost_frag_coord;
const int uTexture = 0;
vec2 uResolution;
float uTime;
float uAmount;
vec3 uColor;
vec4 ghost_sample(vec2 uv) {
  vec2 t = clamp(vec2(uv.x, 1.0 - uv.y), vec2(0.0), vec2(1.0));
  vec2 halfTexel = vec2(0.5) / vec2(textureSize(sampler2D(ghost_src, ghost_smp), 0));
  vec2 lo = ghost_source_rect.xy + halfTexel;
  vec2 hi = ghost_source_rect.xy + ghost_source_rect.zw - halfTexel;
  vec2 mapped = clamp(ghost_source_rect.xy + t * ghost_source_rect.zw, lo, hi);
  return textureLod(sampler2D(ghost_src, ghost_smp), mapped, 0.0);
}
vec4 ghost_texture2D(int s, vec2 uv) { return ghost_sample(uv); }
vec4 ghost_texture2D(int s, vec2 uv, float bias) { return ghost_sample(uv); }
vec4 ghost_texture2DLod(int s, vec2 uv, float lod) { return ghost_sample(uv); }








void ghost_user_main() {
  vec4 src = ghost_texture2D(uTexture, vUv);
  
  vec3 tinted = mix(src.rgb, src.rgb * uColor, uAmount);
  ghost_frag_color = vec4(clamp(tinted, 0.0, 1.0), src.a);
}

void main() {
  vUv = vec2(ghost_uv_in.x, 1.0 - ghost_uv_in.y);
  ghost_frag_coord = vec4(vUv * ghost_res_time.xy, 0.5, 1.0);
  ghost_frag_color = vec4(0.0);
  uResolution = ghost_slots[0].xy;
  uTime = ghost_slots[1].x;
  uAmount = ghost_slots[2].x;
  uColor = ghost_slots[3].xyz;
  ghost_user_main();
  vec4 src = ghost_sample(vUv);
  ghost_out = clamp(mix(src, ghost_frag_color, clamp(ghost_effect.z, 0.0, 1.0)), vec4(0.0), vec4(1.0));
}
