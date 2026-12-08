/* SwirlBlend: plain-JS WebGL2 silk-swirl shader background (with 2D canvas fallback),
   matched to Alice's indigo/violet/pink palette.
   Usage: SwirlBlend(hostElement, opts) -> returns a stop() function. */
(function () {
  const VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform float uTime;
uniform float uAspect;
uniform vec2 uMouse;
uniform float uSpeed;
uniform float uLight;
uniform vec3 uBase;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.02 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  vec2 p = (uv - 0.5) * vec2(max(uAspect, 1.0), 1.0);
  vec2 m = (uMouse - 0.5) * vec2(max(uAspect, 1.0), 1.0);
  float t = uTime * uSpeed;

  // Gentle swirl around center + soft cursor attraction
  float r = length(p);
  float angle = 0.65 * sin(r * 2.1 - t * 0.45) + 0.35 * cos(p.x * 1.4 + t * 0.3);
  float c = cos(angle), s = sin(angle);
  vec2 sp = mat2(c, -s, s, c) * p;
  sp += (p - m) * (0.08 * exp(-dot(p - m, p - m) * 2.6));

  // Nested domain warping for fluid silk folds
  vec2 q = vec2(
    fbm(sp * 1.45 + vec2(t * 0.14, -t * 0.11)),
    fbm(sp * 1.45 + vec2(-t * 0.12 + 4.1, t * 0.15 + 1.8))
  );
  vec2 w = vec2(
    fbm(sp * 1.85 + 2.4 * q + vec2(1.7, 9.2) + 0.18 * t),
    fbm(sp * 1.85 + 2.4 * q + vec2(8.3, 2.8) - 0.15 * t)
  );
  float f = fbm(sp * 1.65 + 2.1 * w);

  // Silk ribbon bands + specular sheen along fold ridges
  float ribbon = 0.5 + 0.5 * sin((sp.x * 2.2 + w.x * 3.8 + q.y * 2.6 - t * 0.45) * 2.1);
  float sheen = pow(clamp(1.0 - abs(sin((w.x - w.y + f) * 4.2)), 0.0, 1.0), 4.0);

  vec3 col = mix(uC0, uC1, smoothstep(0.15, 0.85, q.x));
  col = mix(col, uC2, smoothstep(0.22, 0.88, f));
  col = mix(col, uC3, smoothstep(0.35, 0.95, ribbon * 0.72 + w.y * 0.38));

  // Add luminous silk highlight and subtle grain
  col += (uLight > 0.5 ? -0.05 : 0.14) * sheen * mix(uC1, uC3, 0.5);

  // Soft radial vignette toward theme background so hero text stays crisp
  float glowMask = smoothstep(1.25, 0.12, length((uv - vec2(0.5, 0.46)) * vec2(1.15, 1.55)));
  float strength = mix(0.26, 0.62, glowMask) * (uLight > 0.5 ? 0.42 : 0.68);
  vec3 finalCol = mix(uBase, col, strength);

  // Micro-dither to prevent 8-bit banding
  finalCol += (hash(gl_FragCoord.xy + fract(t)) - 0.5) * 0.012;
  outColor = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
}`;

  function hexToVec3(hex) {
    const h = String(hex || "").replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map(x => x + x).join("") : h, 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function themePalette(opts) {
    const light = typeof opts.light === "boolean" ? opts.light : document.documentElement.dataset.theme === "light";
    const colors = Array.isArray(opts.colors) && opts.colors.length >= 4
      ? opts.colors
      : light
        ? ["#6366f1", "#818cf8", "#a855f7", "#ec4899"]
        : ["#2563eb", "#6366f1", "#7c3aed", "#db2777"];
    const base = opts.base || (light ? "#ffffff" : "#090b16");
    return { light: light ? 1 : 0, base: hexToVec3(base), c: colors.slice(0, 4).map(hexToVec3) };
  }

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function SwirlBlend(host, opts = {}) {
    if (!host) return () => {};
    host.innerHTML = "";
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;";
    host.appendChild(canvas);

    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const speed = typeof opts.speed === "number" ? opts.speed : 0.42;
    const interactive = opts.interactive !== false;
    const mouse = { x: 0.5, y: 0.45, tx: 0.5, ty: 0.45 };

    const onMove = e => {
      if (!interactive) return;
      const r = host.getBoundingClientRect();
      if (!r.width || !r.height) return;
      mouse.tx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      mouse.ty = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
    };
    if (interactive) window.addEventListener("pointermove", onMove, { passive: true });

    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
    if (!gl) {
      // Graceful 2D fallback
      const ctx = canvas.getContext("2d");
      let raf = 0, alive = true;
      const draw2d = now => {
        if (!alive || !ctx) return;
        const r = host.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.floor(r.width * dpr));
        const h = Math.max(1, Math.floor(r.height * dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const light = document.documentElement.dataset.theme === "light";
        const t = (now || 0) * 0.0005 * speed;
        ctx.fillStyle = light ? "#ffffff" : "#090b16";
        ctx.fillRect(0, 0, w, h);
        const blobs = [
          { x: 0.35 + 0.14 * Math.sin(t), y: 0.45 + 0.12 * Math.cos(t * 1.2), c: light ? "rgba(99,102,241,0.18)" : "rgba(37,99,235,0.34)" },
          { x: 0.65 + 0.14 * Math.cos(t * 0.9), y: 0.42 + 0.14 * Math.sin(t * 1.1), c: light ? "rgba(124,58,237,0.16)" : "rgba(124,58,237,0.34)" },
          { x: 0.50 + 0.16 * Math.sin(t * 0.7 + 2), y: 0.55 + 0.10 * Math.cos(t * 0.8), c: light ? "rgba(219,39,119,0.12)" : "rgba(219,39,119,0.24)" }
        ];
        for (const b of blobs) {
          const g = ctx.createRadialGradient(b.x * w, b.y * h, 0, b.x * w, b.y * h, Math.max(w, h) * 0.48);
          g.addColorStop(0, b.c);
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
        if (!reduced) raf = requestAnimationFrame(draw2d);
      };
      if (reduced) draw2d(0);
      else raf = requestAnimationFrame(draw2d);
      return () => {
        alive = false;
        if (raf) cancelAnimationFrame(raf);
        if (interactive) window.removeEventListener("pointermove", onMove);
      };
    }

    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) return () => {};
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return () => {};

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.useProgram(prog);

    const loc = {
      time: gl.getUniformLocation(prog, "uTime"),
      aspect: gl.getUniformLocation(prog, "uAspect"),
      mouse: gl.getUniformLocation(prog, "uMouse"),
      speed: gl.getUniformLocation(prog, "uSpeed"),
      light: gl.getUniformLocation(prog, "uLight"),
      base: gl.getUniformLocation(prog, "uBase"),
      c0: gl.getUniformLocation(prog, "uC0"),
      c1: gl.getUniformLocation(prog, "uC1"),
      c2: gl.getUniformLocation(prog, "uC2"),
      c3: gl.getUniformLocation(prog, "uC3")
    };

    let alive = true, raf = 0, w = 1, h = 1;
    const resize = () => {
      const r = host.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = Math.max(1, Math.floor(r.width * dpr));
      h = Math.max(1, Math.floor(r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
    };
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(host);
    window.addEventListener("resize", resize);
    resize();

    const start = performance.now();
    const frame = now => {
      if (!alive) return;
      mouse.x += (mouse.tx - mouse.x) * 0.06;
      mouse.y += (mouse.ty - mouse.y) * 0.06;

      const pal = themePalette(opts);
      gl.useProgram(prog);
      gl.uniform1f(loc.time, (now - start) * 0.001);
      gl.uniform1f(loc.aspect, w / Math.max(1, h));
      gl.uniform2f(loc.mouse, mouse.x, mouse.y);
      gl.uniform1f(loc.speed, speed);
      gl.uniform1f(loc.light, pal.light);
      gl.uniform3fv(loc.base, pal.base);
      gl.uniform3fv(loc.c0, pal.c[0]);
      gl.uniform3fv(loc.c1, pal.c[1]);
      gl.uniform3fv(loc.c2, pal.c[2]);
      gl.uniform3fv(loc.c3, pal.c[3]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (!reduced) raf = requestAnimationFrame(frame);
    };

    if (reduced) frame(start);
    else raf = requestAnimationFrame(frame);

    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      if (ro) ro.disconnect();
      window.removeEventListener("resize", resize);
      if (interactive) window.removeEventListener("pointermove", onMove);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }

  window.SwirlBlend = SwirlBlend;
})();
