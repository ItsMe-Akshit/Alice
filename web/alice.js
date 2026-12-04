/* ============================================================================
   Alice clip studio — a canvas editor whose preview IS the export.
   Every frame is drawn once by renderFrame() at 1080x1920. The preview shows
   that same canvas scaled down, so what you see is what gets recorded.
   ========================================================================== */
(() => {
"use strict";

/* ---------------------------------------------------------------- constants */
const W = 1080, H = 1920;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const clone = o => JSON.parse(JSON.stringify(o));

const canvas = $("#stage");
const ctx = canvas.getContext("2d", { alpha: false });
const video = $("#src");
const music = $("#music");

const FONTS = ["Fraunces", "Bricolage Grotesque", "Anton", "Archivo Black", "Bebas Neue", "Syne",
  "Rubik Mono One", "Playfair Display", "DM Serif Display", "Space Grotesk", "Inter", "Poppins",
  "Manrope", "Sora", "Outfit", "Caveat", "Permanent Marker", "Lobster", "Righteous", "Monoton"];

const ANIM_LABEL = { pop: "Pop", typewriter: "Typewriter", wave: "Wave", shake: "Shake", pulse: "Pulse",
  bounce: "Bounce", fade: "Fade", slide: "Slide", karaoke: "Karaoke", none: "Still" };

/* ---------------------------------------------------------------- state */
function blankLayer(text = "Your hook", over = {}) {
  return {
    id: "L" + Math.random().toString(36).slice(2, 8),
    text, font: "Fraunces", weight: 900, size: 110, color: "#ffffff",
    x: 50, y: 32, align: "center", letter: 0, line: 1.15,
    oOn: true, oW: 8, oColor: "#120f16",
    gOn: false, gColor: "#ff4f8b",
    shOn: false, shColor: "#000000",
    boxOn: false, boxColor: "#ff4f8b",
    gradOn: false, gradA: "#ffd166", gradB: "#ff4f8b",
    anim: "pop", animDur: 0.6, start: 0, end: 3, visible: true,
    ...over
  };
}

let S = {
  theme: "ink",
  project: "Untitled clip",
  videoName: "",
  duration: 0,
  trimStart: 0, trimEnd: 0,
  fit: "blur", filter: "none", zoom: "none", zoomAmount: 1.10, vignette: 0, trans: "fade",
  pbOn: false, pbColor: "#ff4f8b", pbH: 10,
  musicName: "", musicVol: 0.35, muteVideo: false, previewVol: 1,
  layers: [blankLayer("Your hook", { start: 0, end: 3 })],
  selected: 0,
  logo: blankLogo()
};

function blankLogo(over) {
  return {
    id: "", x: 50, y: 12, w: 22, rotation: 0, opacity: 1,
    border: { on: false, color: "#ffffff", px: 4, radius: 16 },
    shadow: false, range: { mode: "all", start: 0, end: 0 }, safe: true,
    ...over
  };
}

function cleanLogo(L) {
  const copy = { ...blankLogo(), ...(L || {}) };
  delete copy._bb;
  delete copy._snap;
  copy.border = { ...blankLogo().border, ...(copy.border || {}) };
  copy.range = { ...blankLogo().range, ...(copy.range || {}) };
  return copy;
}

let logoImg = null;          // the picture itself, once loaded
let logoMeta = null;         // {id, w, h}: the picture's own size, used to keep its shape
let logoPicked = false;      // the logo is the thing being moved, so its handles and guides show
let logoSrc = "";
let LOGOS = [];              // this person's uploaded logos
let brandApplyAll = false;   // the Brand kit setting: put this logo on every new clip

let dirty = true;
let playing = false;
let exporting = false;
let thumbToken = 0;
let bgCanvas = null;
let keepTrim = false;   // set when a saved project or .json is opened: its trim and times must survive

/* ---------------------------------------------------------------- helpers */
const clipLen = () => Math.max(0.1, S.trimEnd - S.trimStart);
const currentT = () => clamp(video.currentTime - S.trimStart, 0, clipLen());

function fmt(t) {
  t = Math.max(0, Number(t) || 0);
  const m = Math.floor(t / 60);
  const s = t % 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
}

function toast(msg, bad = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.toggle("bad", !!bad);
  el.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("on"), 3200);
}

function roundRect(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/* ---------------------------------------------------------------- theme */
function setTheme(name, save = true) {
  S.theme = name;
  document.documentElement.dataset.theme = name;
  $$("[data-theme-set]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.themeSet === name)));
  const light = name === "paper";
  $$("img[data-logo-dark]").forEach(img => {
    const src = img.getAttribute(light ? "data-logo-light" : "data-logo-dark");
    if (src && img.getAttribute("src") !== src) img.setAttribute("src", src);
  });
  if (save) { try { localStorage.setItem("alice.theme.v1", name); } catch {} }
}

function restoreTheme() {
  let t = "ink";
  try { t = localStorage.getItem("alice.theme.v1") || "ink"; } catch {}
  if (!["ink", "paper", "neon", "sunset"].includes(t)) t = "ink";
  setTheme(t, false);
}

/* ---------------------------------------------------------------- media */
function showMedia() {
  const el = $("#mediaInfo");
  if (!S.duration) { el.innerHTML = "<span>No video loaded</span>"; return; }
  el.innerHTML = `<span class="dot"></span><b title="${esc(S.videoName)}">${esc(S.videoName || "video")}</b><span>${fmt(S.duration)}</span>`;
}

function syncTrimBounds() {
  const d = Math.max(0.1, S.duration || 0.1);
  ["#trimStart", "#trimEnd"].forEach(sel => {
    const el = $(sel); el.min = 0; el.max = d; el.step = 0.05; el.disabled = !S.duration;
  });
  // A project saved on another machine has trim times but no video yet: keep them
  // until the video is picked again, rather than flattening them to zero.
  if (!S.duration) return;
  S.trimStart = clamp(S.trimStart, 0, Math.max(0, d - 0.1));
  S.trimEnd = clamp(S.trimEnd, S.trimStart + 0.1, d);
}

function updateTrimUI() {
  syncTrimBounds();
  const d = Math.max(0.1, S.duration || 0.1);
  if (S.duration) {
    $("#trimStart").value = S.trimStart;
    $("#trimEnd").value = S.trimEnd;
  }
  $("#trimRead").textContent = S.duration
    ? `${fmt(S.trimStart)} – ${fmt(S.trimEnd)}  (${fmt(S.trimEnd - S.trimStart)})`
    : "Load a video to set the trim";
  const fill = $("#trimFill");
  if (fill) {
    if (!S.duration) { fill.style.width = "0%"; }
    else {
      fill.style.left = `${(S.trimStart / d) * 100}%`;
      fill.style.width = `${Math.max(0.5, ((S.trimEnd - S.trimStart) / d) * 100)}%`;
    }
  }
  $("#scrub").disabled = !S.duration;
}

function seekTo(t) {
  return new Promise(resolve => {
    let done = false;
    const finish = () => { if (done) return; done = true; video.removeEventListener("seeked", finish); clearTimeout(timer); resolve(); };
    const timer = setTimeout(finish, 1500);
    video.addEventListener("seeked", finish);
    try { video.currentTime = clamp(t, 0, S.duration || video.duration || 0); } catch { finish(); }
  });
}

function drawCover(g, src, dw, dh, zoom = 1) {
  const sw = src.videoWidth || 16, sh = src.videoHeight || 9;
  const s = Math.max(dw / sw, dh / sh) * zoom;
  const w = sw * s, h = sh * s;
  g.drawImage(src, (dw - w) / 2, (dh - h) / 2, w, h);
}

function drawContain(g, src, dw, dh, zoom = 1) {
  const sw = src.videoWidth || 16, sh = src.videoHeight || 9;
  const s = Math.min(dw / sw, dh / sh) * zoom;
  const w = sw * s, h = sh * s;
  g.drawImage(src, (dw - w) / 2, (dh - h) / 2, w, h);
}

async function makeThumbs() {
  const token = ++thumbToken;
  const strip = $("#thumbs");
  strip.innerHTML = "";
  if (!S.duration) { strip.classList.add("blank"); return; }
  strip.classList.remove("blank");
  const was = video.currentTime;
  const n = 8;
  for (let i = 0; i < n; i++) {
    if (token !== thumbToken) return;
    await seekTo((i + 0.5) / n * S.duration);
    const c = document.createElement("canvas");
    c.width = 96; c.height = 170;
    const g = c.getContext("2d");
    g.fillStyle = "#000"; g.fillRect(0, 0, 96, 170);
    try { drawCover(g, video, 96, 170); } catch {}
    strip.appendChild(c);
  }
  if (token === thumbToken) await seekTo(was);
}

function loadSource(url, name) {
  const sameName = !!name && name === S.videoName;
  S.videoName = name || "video";
  S.duration = 0;
  // Opening the same file again (or a project saved for it) keeps the trim; a different file starts fresh.
  keepTrim = keepTrim || sameName;
  if (!keepTrim) { S.trimStart = 0; S.trimEnd = 0; }
  showMedia();
  updateTrimUI();
  video.src = url;
  video.load();
}

function pickFile(file) {
  if (!file) return;
  if (file.type && !file.type.startsWith("video/")) { toast("That file is not a video.", true); return; }
  const url = URL.createObjectURL(file);
  loadSource(url, file.name);
  toast("Video loaded. Trim it, then add text.");
}

/* ---------------------------------------------------------------- render: video */
function cssFilter() {
  switch (S.filter) {
    case "vivid": return "saturate(1.38) contrast(1.08)";
    case "bw": return "grayscale(1) contrast(1.12)";
    case "warm": return "sepia(.18) saturate(1.18) hue-rotate(-8deg)";
    case "cool": return "hue-rotate(14deg) saturate(1.05) brightness(1.02)";
    case "retro": return "sepia(.34) contrast(1.12) saturate(.85)";
    default: return "none";
  }
}

function zoomAt(t, dur) {
  const amt = S.zoomAmount;
  let z = 1;
  if (S.zoom === "slow" || S.zoom === "both") z *= 1 + (amt - 1) * clamp(t / Math.max(0.1, dur), 0, 1);
  if (S.zoom === "punch" || S.zoom === "both") {
    const ph = t % 7;
    z *= 1 + (amt - 1) * 0.75 * Math.max(0, 1 - ph / 0.85);
  }
  return z;
}

function riseOffset(t, dur) {
  if (S.trans !== "rise") return 0;
  const inn = 1 - Math.min(1, t / 0.45);
  const out = Math.min(1, Math.max(0, (t - (dur - 0.45)) / 0.45));
  const e = x => 1 - Math.pow(1 - x, 3);
  return 110 * (1 - e(1 - inn)) + 110 * e(out);
}

function drawVideo(t, z) {
  if (!video.videoWidth) return;
  if (S.fit === "blur") {
    if (!bgCanvas) { bgCanvas = document.createElement("canvas"); bgCanvas.width = 270; bgCanvas.height = 480; }
    const g = bgCanvas.getContext("2d");
    g.clearRect(0, 0, 270, 480);
    drawCover(g, video, 270, 480, 1.12 * z);
    ctx.save();
    ctx.filter = `${cssFilter()} blur(13px) brightness(.62) saturate(1.1)`;
    ctx.drawImage(bgCanvas, -40, -60, W + 80, H + 120);
    ctx.restore();
    ctx.save();
    ctx.filter = cssFilter();
    drawContain(ctx, video, W, H, z);
    ctx.restore();
  } else if (S.fit === "cover") {
    ctx.save(); ctx.filter = cssFilter(); drawCover(ctx, video, W, H, z); ctx.restore();
  } else {
    ctx.save(); ctx.filter = cssFilter(); drawContain(ctx, video, W, H, z); ctx.restore();
  }
}

function drawScanlines() {
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,.055)";
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  ctx.fillStyle = "rgba(255,255,255,.03)";
  ctx.fillRect(0, (performance.now() / 40) % H, W, 90);
  ctx.restore();
}

function drawVignette() {
  const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.22, W / 2, H / 2, H * 0.74);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${S.vignette})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function drawTransition(t, dur) {
  if (S.trans === "fade") {
    const a = Math.max(1 - Math.min(1, t / 0.5), Math.min(1, Math.max(0, (t - (dur - 0.5)) / 0.5)));
    if (a > 0) { ctx.fillStyle = `rgba(0,0,0,${a})`; ctx.fillRect(0, 0, W, H); }
  } else if (S.trans === "flash") {
    const a = Math.max(1 - Math.min(1, t / 0.28), Math.min(1, Math.max(0, (t - (dur - 0.28)) / 0.28))) * 0.9;
    if (a > 0) { ctx.fillStyle = `rgba(255,255,255,${a})`; ctx.fillRect(0, 0, W, H); }
  }
}

function drawProgress(t, dur) {
  const h = clamp(S.pbH, 4, 40);
  const m = 40;
  const y = H - h - 40;
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,.24)";
  roundRect(ctx, m, y, W - m * 2, h, h / 2); ctx.fill();
  ctx.fillStyle = S.pbColor;
  roundRect(ctx, m, y, Math.max(h, (W - m * 2) * clamp(t / Math.max(0.1, dur), 0, 1)), h, h / 2); ctx.fill();
  ctx.restore();
}

function drawEmpty() {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#160707");
  g.addColorStop(1, "#240b0b");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.fillStyle = "rgba(255,26,26,.16)";
  ctx.beginPath(); ctx.arc(W / 2, H * 0.38, 260, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#f7f0f0";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = "900 150px Fraunces, Georgia, serif";
  ctx.fillText("Alice", W / 2, H * 0.42);
  ctx.font = "500 34px 'Space Grotesk', sans-serif";
  ctx.fillStyle = "rgba(247,240,240,.62)";
  ctx.fillText("drop a video to begin", W / 2, H * 0.50);
  ctx.fillStyle = "rgba(247,240,240,.32)";
  ctx.font = "400 24px 'Space Grotesk', sans-serif";
  ctx.fillText("9:16 · 1080 × 1920", W / 2, H * 0.90);
  ctx.restore();
}

/* ---------------------------------------------------------------- render: text */
function layerFont(L) {
  return `${L.weight} ${L.size}px "${L.font}", ${L.font === "Fraunces" || L.font === "Playfair Display" || L.font === "DM Serif Display" ? "Georgia, serif" : "Arial, sans-serif"}`;
}

function measureLine(L, text) {
  const base = ctx.measureText(text).width;
  return base + Math.max(0, text.length - 1) * L.letter;
}

function wrapLines(L) {
  const maxW = W - 120;
  const out = [];
  for (const para of String(L.text || "").split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push({ text: "", width: 0 }); continue; }
    let cur = "";
    for (const word of words) {
      const test = cur ? cur + " " + word : word;
      if (cur && measureLine(L, test) > maxW) { out.push({ text: cur, width: measureLine(L, cur) }); cur = word; }
      else cur = test;
    }
    if (cur) out.push({ text: cur, width: measureLine(L, cur) });
  }
  if (!out.length) out.push({ text: "", width: 0 });
  return out;
}

function layoutText(L) {
  const lines = wrapLines(L);
  const lh = L.size * L.line;
  const blockH = lh * lines.length;
  const maxW = Math.max(1, ...lines.map(l => l.width));
  const glyphs = [];
  let gi = 0, wordBase = 0;
  lines.forEach((line, li) => {
    let x0;
    if (L.align === "left") x0 = -maxW / 2;
    else if (L.align === "right") x0 = maxW / 2 - line.width;
    else x0 = -line.width / 2;
    let x = x0;
    let word = -1, inWord = false;
    const y = -blockH / 2 + lh * (li + 0.5);
    for (const ch of line.text) {
      const cw = ctx.measureText(ch).width;
      if (/\s/.test(ch)) { inWord = false; x += cw + L.letter; continue; }
      if (!inWord) { word++; inWord = true; }
      glyphs.push({ ch, x: x + cw / 2, y, li, i: gi++, word: wordBase + word });
      x += cw + L.letter;
    }
    wordBase += word + 1;
  });
  return { lines, lh, blockH, maxW, glyphs };
}

function animState(L, local, dur) {
  const d = Math.max(0.12, L.animDur || 0.6);
  const p = clamp(local / d, 0, 1);
  const q = clamp((dur - local) / d, 0, 1);
  const out = { alpha: 1, scale: 1, dx: 0, dy: 0, charY: null };
  const easeOut = x => 1 - Math.pow(1 - x, 3);
  switch (L.anim) {
    case "fade": out.alpha = Math.min(p, q); break;
    case "pop": {
      const e = easeOut(p);
      out.scale = 0.42 + 0.58 * e + Math.sin(p * Math.PI) * 0.14;
      out.alpha = Math.min(1, p * 2.2);
      break;
    }
    case "slide": out.dy = (1 - easeOut(p)) * 130; out.alpha = Math.min(1, p * 1.6); break;
    case "pulse": out.scale = 1 + 0.045 * Math.sin(local * 4.4); break;
    case "shake": {
      out.dx = Math.sin(local * 37) * 7 + Math.sin(local * 61) * 3;
      out.dy = Math.cos(local * 43) * 5;
      break;
    }
    case "bounce": out.charY = i => -Math.abs(Math.sin(local * 3.6 + i * 0.32)) * 26; break;
    case "wave": out.charY = i => Math.sin(local * 4.2 + i * 0.52) * 18; break;
    default: break;
  }
  return out;
}

function drawLayer(L, t, dur) {
  if (L.visible === false || t < L.start - 0.001 || t > L.end + 0.001) { L._bb = null; return; }
  const local = t - L.start;
  const a = animState(L, local, dur);
  ctx.save();
  ctx.font = layerFont(L);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const layout = layoutText(L);
  const scale = a.scale;
  const cx = (L.x / 100) * W + a.dx;
  const cy = (L.y / 100) * H + a.dy;
  const pad = 26;
  L._bb = {
    x: cx - (layout.maxW / 2 + pad) * scale,
    y: cy - (layout.blockH / 2 + pad) * scale,
    w: (layout.maxW + pad * 2) * scale,
    h: (layout.blockH + pad * 2) * scale
  };

  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.globalAlpha = clamp(a.alpha, 0, 1);

  /* highlight boxes sit behind the words, one per line */
  if (L.boxOn) {
    ctx.save();
    ctx.fillStyle = L.boxColor;
    ctx.globalAlpha *= 0.92;
    layout.lines.forEach((line, li) => {
      if (!line.width) return;
      let x0;
      if (L.align === "left") x0 = -layout.maxW / 2;
      else if (L.align === "right") x0 = layout.maxW / 2 - line.width;
      else x0 = -line.width / 2;
      const y = -layout.blockH / 2 + layout.lh * (li + 0.5);
      roundRect(ctx, x0 - 24, y - layout.lh / 2 + 6, line.width + 48, layout.lh - 12, 12);
      ctx.fill();
    });
    ctx.restore();
  }

  let gradient = null;
  if (L.gradOn) {
    gradient = ctx.createLinearGradient(0, -layout.blockH / 2, 0, layout.blockH / 2);
    gradient.addColorStop(0, L.gradA);
    gradient.addColorStop(1, L.gradB);
  }
  const fill = gradient || L.color;

  const total = layout.glyphs.length;
  const reveal = L.anim === "typewriter"
    ? Math.floor(clamp(local / Math.max(0.15, L.animDur), 0, 1) * total)
    : total;
  const words = layout.glyphs.length ? Math.max(...layout.glyphs.map(g => g.word)) + 1 : 1;
  const activeWord = L.anim === "karaoke"
    ? Math.min(words - 1, Math.floor(clamp(local / Math.max(0.1, L.end - L.start), 0, 0.999) * words))
    : -1;

  for (const g of layout.glyphs) {
    if (g.i >= reveal) continue;
    let x = g.x, y = g.y;
    if (a.charY) y += a.charY(g.i);
    ctx.save();
    ctx.translate(x, y);

    if (L.oOn) {
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(1, L.oW) * 2;
      ctx.strokeStyle = L.oColor;
      ctx.strokeText(g.ch, 0, 0);
    }
    if (L.shOn) {
      ctx.shadowColor = L.shColor;
      ctx.shadowBlur = 14;
      ctx.shadowOffsetX = 7;
      ctx.shadowOffsetY = 9;
    }
    if (L.gOn) {
      ctx.shadowColor = L.gColor;
      ctx.shadowBlur = 30;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    ctx.fillStyle = g.word === activeWord ? (L.gOn ? L.gColor : "#ffe066") : fill;
    ctx.fillText(g.ch, 0, 0);

    /* a second, crisp pass keeps the letters solid under a glow */
    if (L.gOn) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = g.word === activeWord ? L.gColor : fill;
      ctx.fillText(g.ch, 0, 0);
    }
    ctx.restore();
  }
  ctx.restore();
}

/* ---------------------------------------------------------------- the brand logo
   Drawn on the same 1080x1920 canvas as everything else, with the same numbers the server uses for the FFmpeg
   overlay (position and width as percentages of the frame), so the preview is what gets exported. */
function logoBox() {
  const L = S.logo;
  if (!L || !L.id || !logoMeta) return null;
  const w = (L.w / 100) * W;
  const h = w * (logoMeta.h / Math.max(1, logoMeta.w));
  const cx = (L.x / 100) * W, cy = (L.y / 100) * H;
  return { cx, cy, w, h, x: cx - w / 2, y: cy - h / 2 };
}

function logoVisibleAt(t) {
  const r = S.logo.range || {};
  return r.mode !== "custom" || (t >= r.start - 0.001 && t <= r.end + 0.001);
}

function drawLogo(t) {
  S.logo._bb = null;
  const box = logoBox();
  if (!box || !logoImg || !logoImg.complete || !logoImg.naturalWidth) return;
  if (!logoVisibleAt(t)) return;
  const L = S.logo, b = L.border || {};
  const px = b.on ? Math.max(0, b.px) : 0;
  const radius = b.on ? Math.max(0, b.radius) : 0;
  S.logo._bb = { x: box.x - px, y: box.y - px, w: box.w + px * 2, h: box.h + px * 2 };

  ctx.save();
  ctx.translate(box.cx, box.cy);
  ctx.rotate((L.rotation || 0) * Math.PI / 180);
  ctx.globalAlpha = clamp(L.opacity ?? 1, 0, 1);

  if (L.shadow) {
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.45)";
    ctx.shadowBlur = Math.max(10, box.w * 0.06);
    ctx.shadowOffsetY = Math.max(6, box.w * 0.02);
    ctx.fillStyle = "#000";
    roundRect(ctx, -box.w / 2 - px, -box.h / 2 - px, box.w + px * 2, box.h + px * 2, radius + px);
    ctx.fill();
    ctx.restore();
  }
  if (b.on) {
    ctx.fillStyle = b.color || "#ffffff";
    roundRect(ctx, -box.w / 2 - px, -box.h / 2 - px, box.w + px * 2, box.h + px * 2, radius + px);
    ctx.fill();
  }
  ctx.save();
  roundRect(ctx, -box.w / 2, -box.h / 2, box.w, box.h, radius);
  ctx.clip();
  ctx.drawImage(logoImg, -box.w / 2, -box.h / 2, box.w, box.h);
  ctx.restore();
  ctx.restore();

  if (logoPicked) drawLogoChrome(box);
}

function drawLogoChrome(box) {
  const b = S.logo.border || {}, px = b.on ? Math.max(0, b.px) : 0;
  const x = box.x - px, y = box.y - px, w = box.w + px * 2, h = box.h + px * 2;
  ctx.save();
  ctx.strokeStyle = "#ff4f8b";
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 8]);
  ctx.strokeRect(x, y, w, h);
  ctx.setLineDash([]);
  ctx.fillStyle = "#ff4f8b";
  for (const [hx, hy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
    ctx.beginPath(); ctx.arc(hx, hy, 13, 0, Math.PI * 2); ctx.fill();
  }
  ctx.beginPath(); ctx.moveTo(box.cx, y); ctx.lineTo(box.cx, y - 46); ctx.stroke();
  ctx.beginPath(); ctx.arc(box.cx, y - 56, 13, 0, Math.PI * 2); ctx.fill();
  if (S.logo._snap && S.logo._snap.length) {
    ctx.strokeStyle = "#4ade80";
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 10]);
    for (const [kind, v] of S.logo._snap) {
      ctx.beginPath();
      if (kind === "v") { ctx.moveTo((v / 100) * W, 0); ctx.lineTo((v / 100) * W, H); }
      else { ctx.moveTo(0, (v / 100) * H); ctx.lineTo(W, (v / 100) * H); }
      ctx.stroke();
    }
  }
  ctx.restore();
  drawSafeZone();
}

function drawSafeZone() {
  if (!S.logo.safe) return;
  const top = H * 0.10, bottom = H * 0.86, right = W * 0.84;
  ctx.save();
  ctx.strokeStyle = "rgba(255,79,139,.55)";
  ctx.lineWidth = 2;
  ctx.setLineDash([16, 12]);
  ctx.beginPath();
  ctx.moveTo(0, top); ctx.lineTo(W, top);
  ctx.moveTo(0, bottom); ctx.lineTo(W, bottom);
  ctx.moveTo(right, 0); ctx.lineTo(right, H);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(255,79,139,.10)";
  ctx.fillRect(0, 0, W, top);
  ctx.fillRect(0, bottom, W, H - bottom);
  ctx.fillRect(right, 0, W - right, H);
  ctx.fillStyle = "rgba(255,255,255,.85)";
  ctx.font = "600 26px Sora, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Kept clear by Shorts, TikTok and Reels", W / 2, top - 16);
  ctx.restore();
}

function logoUnsafe() {
  const bb = S.logo._bb;
  if (!bb) return false;
  return bb.y < H * 0.10 || bb.y + bb.h > H * 0.86 || bb.x + bb.w > W * 0.84;
}

function renderFrame(t) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = "none";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);

  if (!S.duration || !video.videoWidth) { drawEmpty(); return; }

  const dur = clipLen();
  const z = zoomAt(t, dur);
  const dy = riseOffset(t, dur);

  ctx.save();
  ctx.translate(0, dy);
  drawVideo(t, z);
  ctx.restore();

  if (S.filter === "retro") drawScanlines();
  if (S.vignette > 0) drawVignette();
  drawTransition(t, dur);
  drawLogo(t);

  for (const L of S.layers) drawLayer(L, t, dur);
  if (S.pbOn) drawProgress(t, dur);
}

/* ---------------------------------------------------------------- transport */
function setPlayIcon() {
  const b = $("#btnPlay");
  b.innerHTML = playing
    ? '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" stroke="none"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/></svg>';
  b.setAttribute("aria-label", playing ? "Pause" : "Play");
}

async function startPlay() {
  if (!S.duration) { toast("Load a video first.", true); return; }
  if (video.currentTime < S.trimStart + 0.01 || video.currentTime >= S.trimEnd - 0.05) video.currentTime = S.trimStart;
  try {
    await video.play();
    if (music.src) { music.currentTime = clamp(currentT(), 0, Math.max(0, music.duration || 0)); music.play().catch(() => {}); }
    playing = true;
    setPlayIcon();
  } catch (e) {
    toast("The browser stopped playback. Press play again.", true);
  }
}

function stopPlay() {
  playing = false;
  video.pause();
  music.pause();
  setPlayIcon();
  dirty = true;
}

function updateTransport() {
  const t = S.duration ? currentT() : 0;
  $("#timecode").textContent = `${fmt(t)} / ${fmt(S.duration ? clipLen() : 0)}`;
  const s = $("#scrub");
  if (document.activeElement !== s) s.value = S.duration ? Math.round((t / clipLen()) * 1000) : 0;
}

function rafLoop() {
  if (playing && !exporting) {
    if (video.currentTime >= S.trimEnd - 0.02) {
      video.currentTime = S.trimStart;
      if (music.src) music.currentTime = 0;
    }
    renderFrame(currentT());
    updateTransport();
  } else if (dirty && !exporting) {
    renderFrame(currentT());
    dirty = false;
    updateTransport();
  }
  requestAnimationFrame(rafLoop);
}

/* ---------------------------------------------------------------- trim controls */
function bindTrim() {
  $("#trimStart").addEventListener("input", e => {
    S.trimStart = Math.min(num(e.target.value), S.trimEnd - 0.1);
    updateTrimUI();
    if (!playing) { video.currentTime = S.trimStart; dirty = true; }
    save();
  });
  $("#trimEnd").addEventListener("input", e => {
    S.trimEnd = Math.max(num(e.target.value), S.trimStart + 0.1);
    updateTrimUI();
    if (!playing) { video.currentTime = Math.max(S.trimStart, S.trimEnd - 0.1); dirty = true; }
    save();
  });
  $("#btnFullRange").addEventListener("click", () => {
    S.trimStart = 0; S.trimEnd = S.duration || 0.1;
    updateTrimUI(); dirty = true; save();
  });
  $("#scrub").addEventListener("input", e => {
    if (!S.duration) return;
    const t = (num(e.target.value) / 1000) * clipLen();
    video.currentTime = S.trimStart + t;
    dirty = true;
    updateTransport();
  });
  $("#btnPlay").addEventListener("click", () => { playing ? stopPlay() : startPlay(); });
  $("#volQuick").addEventListener("input", e => { S.previewVol = num(e.target.value, 1); applyPreviewVolume(); save(); });
}

function applyPreviewVolume() {
  const pv = clamp(S.previewVol, 0, 1);
  video.volume = pv;
  // Once the audio graph exists the gains drive the mix, so the element volume stays out of the way.
  music.volume = musGain ? 1 : clamp(S.musicVol * pv, 0, 1);
  if (musGain) musGain.gain.value = clamp(S.musicVol * pv, 0, 1);
  if (vidGain) vidGain.gain.value = S.muteVideo ? 0 : 1;
  $("#volQuick").value = S.previewVol;
  $("#previewVol").value = S.previewVol;
  $("#prevVolVal").textContent = Math.round(S.previewVol * 100) + "%";
}

/* ---------------------------------------------------------------- layer UI */
function selectedLayer() { return S.layers[S.selected] || null; }

function renderLayerList() {
  const box = $("#layersList");
  box.innerHTML = S.layers.map((L, i) => `
    <div class="layer ${i === S.selected ? "on" : ""}" data-i="${i}" role="button" tabindex="0" aria-label="Layer ${i + 1}: ${esc(L.text || "empty")}">
      <span class="swatch"></span>
      <div class="txt"><b>${esc(L.text || "Empty layer")}</b><small>${fmt(L.start)} – ${fmt(L.end)} · ${esc(ANIM_LABEL[L.anim] || L.anim)}</small></div>
      <div class="acts">
        <button data-a="up" title="Move up" aria-label="Move layer up">↑</button>
        <button data-a="down" title="Move down" aria-label="Move layer down">↓</button>
        <button data-a="dup" title="Duplicate" aria-label="Duplicate layer">⧉</button>
        <button data-a="del" title="Delete" aria-label="Delete layer">✕</button>
      </div>
    </div>`).join("");
}

function syncLayerPanel() {
  const L = selectedLayer();
  const panel = $("#layerPanel");
  $$("[data-lk]", panel).forEach(el => {
    const k = el.dataset.lk;
    el.disabled = !L;
    if (!L) return;
    if (el.type === "checkbox") el.checked = !!L[k];
    else el.value = L[k] ?? "";
  });
  $$("[data-align]").forEach(b => { b.disabled = !L; b.setAttribute("aria-pressed", String(!!L && L.align === b.dataset.align)); });
  $("#btnSpanAll").disabled = !L;
  $("#btnSyncPlayhead").disabled = !L;
  $("#btnAddSticker").disabled = false;
}

function selectLayer(i) {
  if (i < 0 || i >= S.layers.length) return;
  S.selected = i;
  syncLayerPanel();
  renderLayerList();
  dirty = true;
}

function addLayer(text, over = {}) {
  const at = S.duration ? clamp(currentT(), 0, Math.max(0, clipLen() - 0.2)) : 0;
  const end = S.duration ? clamp(at + 2.5, at + 0.4, clipLen()) : 3;
  const L = blankLayer(text, { start: at, end, ...over });
  S.layers.push(L);
  S.selected = S.layers.length - 1;
  syncLayerPanel();
  renderLayerList();
  dirty = true;
  save();
  $("#lText").focus();
  $("#lText").select();
}

function deleteLayer(i) {
  if (S.layers.length <= 1) { toast("Keep at least one layer. Clear its text instead.", true); return; }
  S.layers.splice(i, 1);
  S.selected = clamp(S.selected, 0, S.layers.length - 1);
  syncLayerPanel();
  renderLayerList();
  dirty = true;
  save();
}

function readLayerControl(el) {
  if (el.type === "checkbox") return el.checked;
  if (el.type === "number" || el.type === "range") return num(el.value);
  return el.value;
}

function bindLayerPanel() {
  const panel = $("#layerPanel");
  panel.addEventListener("input", e => {
    const el = e.target.closest("[data-lk]");
    if (!el) return;
    const L = selectedLayer();
    if (!L) return;
    const k = el.dataset.lk;
    L[k] = readLayerControl(el);
    if (k === "start" || k === "end") {
      L.start = clamp(L.start, 0, Math.max(0, (S.duration || 3) - 0.05));
      L.end = clamp(L.end, L.start + 0.05, S.duration || 3);
      if (el.dataset.lk === "start" && L.end < L.start + 0.05) L.end = L.start + 0.05;
    }
    if (k === "font") ensureFont(L.font, L.weight);
    if (k === "weight") ensureFont(L.font, L.weight);
    if (k === "text") renderLayerList();
    dirty = true;
    save();
  });
  panel.addEventListener("change", e => {
    const el = e.target.closest("[data-lk]");
    if (!el) return;
    const L = selectedLayer();
    if (!L) return;
    if (el.type === "number") {
      const k = el.dataset.lk;
      el.value = L[k];
    }
    renderLayerList();
  });

  $$("[data-align]").forEach(b => b.addEventListener("click", () => {
    const L = selectedLayer(); if (!L) return;
    L.align = b.dataset.align;
    $$("[data-align]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    dirty = true; save();
  }));

  $("#btnAddLayer").addEventListener("click", () => addLayer("Your hook"));
  $("#btnAddSticker").addEventListener("click", () => {
    const icons = ["✨", "🔥", "😂", "💀", "👑", "💥", "🎯", "👀", "🫡", "💸"];
    const ic = icons[Math.floor(Math.random() * icons.length)];
    const at = currentT();
    const end = Math.max(at + 0.4, Math.min(clipLen() || 2.2, at + 2.2));
    addLayer(ic, { font: "Inter", weight: 400, size: 170, y: 62, oOn: false, anim: "bounce", start: at, end });
  });

  $("#btnSpanAll").addEventListener("click", () => {
    const L = selectedLayer(); if (!L) return;
    L.start = 0; L.end = clipLen(); syncLayerPanel(); renderLayerList(); dirty = true; save();
  });
  $("#btnSyncPlayhead").addEventListener("click", () => {
    const L = selectedLayer(); if (!L) return;
    L.start = clamp(currentT(), 0, Math.max(0, clipLen() - 0.2));
    L.end = clamp(L.start + (L.end - L.start || 2.5), L.start + 0.3, clipLen());
    syncLayerPanel(); renderLayerList(); dirty = true; save();
  });

  $("#layersList").addEventListener("click", e => {
    const row = e.target.closest(".layer");
    if (!row) return;
    const i = Number(row.dataset.i);
    const act = e.target.closest("[data-a]")?.dataset.a;
    if (act === "up" && i > 0) { [S.layers[i - 1], S.layers[i]] = [S.layers[i], S.layers[i - 1]]; S.selected = i - 1; }
    else if (act === "down" && i < S.layers.length - 1) { [S.layers[i + 1], S.layers[i]] = [S.layers[i], S.layers[i + 1]]; S.selected = i + 1; }
    else if (act === "dup") { const copy = clone(S.layers[i]); copy.id = "L" + Math.random().toString(36).slice(2, 8); copy.y = clamp(copy.y + 6, 5, 95); S.layers.splice(i + 1, 0, copy); S.selected = i + 1; }
    else if (act === "del") { deleteLayer(i); return; }
    else S.selected = i;
    syncLayerPanel(); renderLayerList(); dirty = true; save();
  });
  $("#layersList").addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.target.click(); }
  });
}

/* ---------------------------------------------------------------- drag on preview */
let drag = null;

function canvasPoint(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}

function bindDrag() {
  const logoHandle = p => {
    const bb = S.logo._bb;
    if (!bb || !S.logo.id) return null;
    const corners = {nw: [bb.x, bb.y], ne: [bb.x + bb.w, bb.y], sw: [bb.x, bb.y + bb.h], se: [bb.x + bb.w, bb.y + bb.h]};
    for (const [k, [x, y]] of Object.entries(corners)) if (Math.hypot(p.x - x, p.y - y) < 30) return k;
    if (Math.hypot(p.x - (bb.x + bb.w / 2), p.y - (bb.y - 56)) < 34) return "rot";
    if (p.x >= bb.x - 12 && p.x <= bb.x + bb.w + 12 && p.y >= bb.y - 12 && p.y <= bb.y + bb.h + 12) return "move";
    return null;
  };

  canvas.addEventListener("pointerdown", e => {
    if (!S.duration) return;
    const p = canvasPoint(e);
    const t = currentT();
    const lh = logoHandle(p);
    if (lh) {
      logoPicked = true;
      S.selected = -1;
      syncLayerPanel(); renderLayerList(); syncLogoPanel();
      drag = { id: e.pointerId, kind: "logo", mode: lh, bb: { ...S.logo._bb },
               from: { x: p.x, y: p.y }, logo: JSON.parse(JSON.stringify(S.logo)) };
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    const hit = [...S.layers].reverse().find(L =>
      L.visible !== false && t >= L.start && t <= L.end && L._bb &&
      p.x >= L._bb.x - 12 && p.x <= L._bb.x + L._bb.w + 12 &&
      p.y >= L._bb.y - 12 && p.y <= L._bb.y + L._bb.h + 12);
    if (!hit) { logoPicked = false; dirty = true; return; }
    logoPicked = false;
    S.selected = S.layers.indexOf(hit);
    syncLayerPanel(); renderLayerList();
    drag = { id: e.pointerId, kind: "layer", L: hit, dx: p.x - (hit.x / 100) * W, dy: p.y - (hit.y / 100) * H };
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  canvas.addEventListener("pointermove", e => {
    if (!drag || e.pointerId !== drag.id) return;
    const p = canvasPoint(e);
    if (drag.kind === "logo") {
      if (drag.mode === "move") {
        const nx = drag.logo.x + ((p.x - drag.from.x) / W) * 100;
        const ny = drag.logo.y + ((p.y - drag.from.y) / H) * 100;
        const snapped = snapLogo(clamp(nx, 0, 100), clamp(ny, 0, 100));
        S.logo.x = snapped.x; S.logo.y = snapped.y;
      } else if (drag.mode === "rot") {
        const cx = drag.bb.x + drag.bb.w / 2, cy = drag.bb.y + drag.bb.h / 2;
        let a = Math.atan2(p.y - cy, p.x - cx) * 180 / Math.PI + 90;
        while (a > 180) a -= 360;
        while (a < -180) a += 360;
        S.logo.rotation = Math.round(a);
      } else {
        const cx = drag.bb.x + drag.bb.w / 2;
        S.logo.w = clamp((Math.abs(p.x - cx) * 2 / W) * 100, 4, 80);
      }
      syncLogoPanel();
      dirty = true;
      return;
    }
    drag.L.x = clamp(((p.x - drag.dx) / W) * 100, 2, 98);
    drag.L.y = clamp(((p.y - drag.dy) / H) * 100, 2, 98);
    $("#lX").value = Math.round(drag.L.x);
    $("#lY").value = Math.round(drag.L.y);
    dirty = true;
  });

  const end = e => {
    if (!drag) return;
    drag = null;
    S.logo._snap = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
    save();
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
}

/* Snap the logo to the middle and the thirds, so a watermark lines up with the rest of the frame. */
function snapLogo(x, y) {
  const tol = 1.5, lines = [];
  for (const v of [50, 33.33, 66.67]) {
    if (Math.abs(x - v) < tol) { x = v; lines.push(["v", v]); }
    if (Math.abs(y - v) < tol) { y = v; lines.push(["h", v]); }
  }
  S.logo._snap = lines;
  return { x, y };
}

/* ---------------------------------------------------------------- brand logo panel */
const LOGO_POS = [["tl", 12, 12], ["tc", 50, 10], ["tr", 88, 12],
                  ["ml", 12, 50], ["mc", 50, 50], ["mr", 88, 50],
                  ["bl", 12, 88], ["bc", 50, 88], ["br", 88, 88]];

function loadLogoImage(id) {
  if (!id) { logoImg = null; logoMeta = null; logoSrc = ""; dirty = true; return; }
  if (logoSrc === id && logoImg) return;
  const im = new Image();
  im.onload = () => {
    logoImg = im;
    logoMeta = { id, w: im.naturalWidth || 1, h: im.naturalHeight || 1 };
    dirty = true;
    syncLogoPanel();
  };
  im.onerror = () => { logoImg = null; logoMeta = null; toast("That logo could not be loaded.", true); };
  im.src = `/api/logos/${encodeURIComponent(id)}/file`;
  logoSrc = id;
}

function renderLogoGrid() {
  const box = $("#logoGrid");
  if (!box) return;
  box.innerHTML = LOGOS.length
    ? LOGOS.map(l => `<button type="button" class="logoItem ${l.id === S.logo.id ? "on" : ""}" data-logo="${esc(l.id)}" title="${esc(l.name)}${l.default ? " (default)" : ""}" aria-pressed="${l.id === S.logo.id}">
        ${l.default ? '<span class="lgdef">★</span>' : ""}<img src="/api/logos/${esc(l.id)}/file" alt="${esc(l.name)}"></button>`).join("")
    : `<div class="logoEmpty">No logos yet. Upload a PNG, JPG, WebP or SVG (up to 5 MB).</div>`;
}

async function loadLogos() {
  try {
    const r = await fetch("/api/logos", { headers: { Accept: "application/json" } });
    if (r.status === 401) { location.href = "/login"; return; }
    if (!r.ok) throw new Error("logos");
    const d = await r.json();
    LOGOS = d.logos || [];
    brandApplyAll = !!(d.brand && d.brand.apply_all);
    renderLogoGrid();
    if (!S.logo.id && d.brand && d.brand.logo && d.brand.logo.id) {
      S.logo = blankLogo(d.brand.logo);          // the Brand kit's default, until this project chooses its own
      loadLogoImage(S.logo.id);
      syncLogoPanel();
    }
  } catch {
    const box = $("#logoGrid");
    if (box) box.innerHTML = `<div class="logoEmpty">The logo library could not be loaded. Reload the page to try again.</div>`;
  }
}

function syncLogoPanel() {
  const on = !!S.logo.id;
  $("#lgRemove").disabled = !on;
  $("#lgDefault").disabled = !on;
  $("#lgSaveBrand").disabled = !on;
  $$("#logoPanel input, #logoPanel select, #logoPanel button[data-lgpos]").forEach(el => {
    if (el.id !== "logoFile") el.disabled = !on && el.id !== "lgSafe";
  });
  $("#logoFile").disabled = false;
  $("#lgW").value = S.logo.w;
  $("#lgRot").value = S.logo.rotation;
  $("#lgOpacity").value = Math.round(S.logo.opacity * 100);
  $("#lgOpacityVal").textContent = Math.round(S.logo.opacity * 100) + "%";
  $("#lgBorderOn").checked = !!S.logo.border.on;
  $("#lgBorderColor").value = S.logo.border.color || "#ffffff";
  $("#lgBorderPx").value = S.logo.border.px;
  $("#lgRadius").value = S.logo.border.radius;
  $("#lgShadow").checked = !!S.logo.shadow;
  $("#lgSafe").checked = !!S.logo.safe;
  $("#lgApplyAll").checked = brandApplyAll;
  $("#lgRange").value = S.logo.range.mode;
  $("#lgStart").value = S.logo.range.start;
  $("#lgEnd").value = S.logo.range.end || S.duration || 0;
  $("#lgRangeBox").style.display = S.logo.range.mode === "custom" ? "" : "none";
  $$("[data-lgpos]").forEach(b => b.setAttribute("aria-pressed", "false"));
  const warn = $("#lgWarn");
  if (warn) {
    const bad = on && logoUnsafe();
    warn.hidden = !bad;
    warn.textContent = bad ? "This logo sits where Shorts, TikTok and Reels put their buttons and captions. Move it inside the dashed area." : "";
  }
  renderLogoGrid();
}

function logoChanged() {
  dirty = true;
  save();
  syncLogoPanel();
}

function bindLogo() {
  $("#logoGrid").addEventListener("click", e => {
    const b = e.target.closest("[data-logo]");
    if (!b) return;
    S.logo = blankLogo({ ...S.logo, id: b.dataset.logo });
    logoPicked = true;
    loadLogoImage(S.logo.id);
    logoChanged();
  });

  $("#logoFile").addEventListener("change", async e => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toast("That logo is larger than 5 MB.", true); return; }
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(f.type)) { toast("Use a PNG, JPG, WebP or SVG image.", true); return; }
    const fd = new FormData();
    fd.append("file", f);
    fd.append("name", f.name.replace(/\.[^.]+$/, ""));
    setSaveState("Uploading…");
    try {
      const r = await fetch("/api/logos", { method: "POST", body: fd, headers: { "Sec-Fetch-Site": "same-origin" } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.detail || "The logo could not be uploaded.");
      LOGOS = d.logos || LOGOS;
      S.logo = blankLogo({ ...S.logo, id: d.logo.id });
      logoPicked = true;
      loadLogoImage(S.logo.id);
      logoChanged();
      setSaveState("Saved ✓", "ok");
      toast(d.logo.mime === "image/svg+xml"
        ? "SVG added. This editor exports it, but automatic clips need a PNG version."
        : "Logo added.");
    } catch (err) {
      setSaveState("Not saved", "bad");
      toast(err.message || "The logo could not be uploaded.", true);
    }
  });

  $("#lgDefault").addEventListener("click", async () => {
    if (!S.logo.id) return;
    try {
      const r = await fetch(`/api/logos/${encodeURIComponent(S.logo.id)}/default`, { method: "POST", headers: { "Sec-Fetch-Site": "same-origin" } });
      if (!r.ok) throw new Error("That logo could not be made the default.");
      const d = await fetch("/api/logos").then(x => x.json());
      LOGOS = d.logos || LOGOS;
      renderLogoGrid();
      toast("Default logo set.");
    } catch (err) { toast(err.message, true); }
  });

  $("#lgRemove").addEventListener("click", () => {
    S.logo = blankLogo({ safe: S.logo.safe });
    logoImg = null; logoMeta = null; logoSrc = "";
    logoPicked = false;
    logoChanged();
  });

  const bindRange = (id, key, scale = 1) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("input", () => {
      const v = num(el.value);
      if (key === "w") S.logo.w = clamp(v, 4, 80);
      else if (key === "rotation") S.logo.rotation = clamp(v, -180, 180);
      else if (key === "opacity") S.logo.opacity = clamp(v / 100, 0, 1);
      else if (key === "border.px") S.logo.border.px = clamp(v, 0, 40);
      else if (key === "border.radius") S.logo.border.radius = clamp(v, 0, 120);
      else if (key === "range.start") S.logo.range.start = Math.max(0, v);
      else if (key === "range.end") S.logo.range.end = Math.max(0, v);
      logoChanged();
    });
  };
  bindRange("#lgW", "w");
  bindRange("#lgRot", "rotation");
  bindRange("#lgOpacity", "opacity");
  bindRange("#lgBorderPx", "border.px");
  bindRange("#lgRadius", "border.radius");
  bindRange("#lgStart", "range.start");
  bindRange("#lgEnd", "range.end");

  $("#lgBorderOn").addEventListener("change", e => { S.logo.border.on = e.target.checked; logoChanged(); });
  $("#lgBorderColor").addEventListener("input", e => { S.logo.border.color = e.target.value; logoChanged(); });
  $("#lgShadow").addEventListener("change", e => { S.logo.shadow = e.target.checked; logoChanged(); });
  $("#lgSafe").addEventListener("change", e => { S.logo.safe = e.target.checked; logoChanged(); });
  $("#lgRange").addEventListener("change", e => {
    S.logo.range.mode = e.target.value;
    if (e.target.value === "custom" && !S.logo.range.end) S.logo.range.end = Math.max(0.5, S.duration || 3);
    logoChanged();
  });

  $$("[data-lgpos]").forEach(b => b.addEventListener("click", () => {
    const p = LOGO_POS.find(x => x[0] === b.dataset.lgpos);
    if (!p) return;
    S.logo.x = p[1]; S.logo.y = p[2];
    logoPicked = true;
    logoChanged();
  }));

  $("#lgApplyAll").addEventListener("change", e => { brandApplyAll = e.target.checked; saveBrandKit(false); });

  $("#lgSaveBrand").addEventListener("click", () => saveBrandKit(true));
}

async function saveBrandKit(announce) {
  try {
    const r = await fetch("/api/brand-kit", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
      body: JSON.stringify({ logo: S.logo, apply_all: brandApplyAll })
    });
    if (!r.ok) throw new Error("The Brand kit could not be saved.");
    if (announce) toast("Saved to the Brand kit.");
  } catch (err) { toast(err.message, true); }
}

/* ---------------------------------------------------------------- appearance controls */
function bindAppearance() {
  const apply = () => { dirty = true; save(); };

  $("#fitSel").addEventListener("change", e => { S.fit = e.target.value; apply(); });
  $("#filterSel").addEventListener("change", e => { S.filter = e.target.value; apply(); });
  $("#zoomSel").addEventListener("change", e => { S.zoom = e.target.value; apply(); });
  $("#zoomAmt").addEventListener("input", e => { S.zoomAmount = num(e.target.value, 1.1); $("#zoomAmtVal").textContent = S.zoomAmount.toFixed(2) + "×"; apply(); });
  $("#vig").addEventListener("input", e => { S.vignette = num(e.target.value); $("#vigVal").textContent = Math.round(S.vignette * 100) + "%"; apply(); });
  $("#transSel").addEventListener("change", e => { S.trans = e.target.value; apply(); });
  $("#pbOn").addEventListener("change", e => { S.pbOn = e.target.checked; updatePbOpts(); apply(); });
  $("#pbColor").addEventListener("input", e => { S.pbColor = e.target.value; apply(); });
  $("#pbH").addEventListener("input", e => { S.pbH = num(e.target.value, 10); apply(); });
}

function updatePbOpts() {
  const on = $("#pbOn").checked;
  $("#pbOpts").style.opacity = on ? "1" : ".45";
  $$("#pbOpts input").forEach(i => i.disabled = !on);
}

/* ---------------------------------------------------------------- audio + export */
let audioCtx = null, destNode = null, vidGain = null, musGain = null, musicWired = false;
let recorder = null, chunks = [], exportExt = "webm", exportAborted = false;

function audioGraph() {
  if (audioCtx) return audioCtx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    audioCtx = new AC();
    destNode = audioCtx.createMediaStreamDestination();

    const vSrc = audioCtx.createMediaElementSource(video);
    vidGain = audioCtx.createGain();
    vSrc.connect(vidGain);
    vidGain.connect(destNode);
    vidGain.connect(audioCtx.destination);

    if (!musicWired) {
      const mSrc = audioCtx.createMediaElementSource(music);
      musGain = audioCtx.createGain();
      mSrc.connect(musGain);
      musGain.connect(destNode);
      musGain.connect(audioCtx.destination);
      musicWired = true;
    }
    return audioCtx;
  } catch {
    // Some browsers refuse to route an element through the audio graph. The clip still exports;
    // it just carries no sound. Better than no export at all.
    try { audioCtx?.close(); } catch {}
    audioCtx = null; destNode = null; vidGain = null; musGain = null; musicWired = false;
    return null;
  }
}

function supportedMime() {
  if (!("MediaRecorder" in window)) return null;
  const choices = [
    ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "mp4"],
    ["video/mp4;codecs=avc1.42E01E", "mp4"],
    ["video/mp4", "mp4"],
    ["video/webm;codecs=vp9,opus", "webm"],
    ["video/webm;codecs=vp9", "webm"],
    ["video/webm;codecs=vp8,opus", "webm"],
    ["video/webm;codecs=vp8", "webm"],
    ["video/webm", "webm"]
  ];
  for (const [mime, ext] of choices) {
    try { if (MediaRecorder.isTypeSupported(mime)) return { mime, ext }; } catch {}
  }
  return null;
}

function setExp(p, msg) {
  $("#expBar").style.width = `${Math.round(clamp(p, 0, 1) * 100)}%`;
  $("#expPct").textContent = `${Math.round(clamp(p, 0, 1) * 100)}%`;
  $("#expMsg").textContent = msg || "";
}

function safeName(s) {
  return (String(s || "clip").trim().replace(/[^\w\- ]+/g, "").replace(/\s+/g, "-").slice(0, 40)) || "clip";
}

function finishExport(err, blob, ext) {
  exporting = false;
  if (err) exportAborted = true;
  video.pause();
  music.pause();
  applyPreviewVolume();          // put the preview mix back the way the person had it
  $("#expOverlay").hidden = true;
  const r = recorder; recorder = null;
  if (r && r.state !== "inactive") { try { r.stop(); } catch {} }

  if (err) {
    $("#expResult").textContent = "Export failed: " + err.message;
    toast("Export failed: " + err.message, true);
    return;
  }
  if (!blob || !blob.size) {
    $("#expResult").textContent = "Export failed: the recorder produced an empty file.";
    toast("Export failed: empty file.", true);
    return;
  }
  const name = safeName(S.project) + "." + (ext || exportExt);
  const url = URL.createObjectURL(blob);
  const size = (blob.size / 1048576).toFixed(1) + " MB";
  $("#expResult").innerHTML = `<a href="${url}" download="${esc(name)}">Download ${esc(name)}</a> · ${size} · 1080×1920`;
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  toast("Exported " + size);
  dirty = true;
}

async function exportClip() {
  if (exporting) return;
  if (!S.duration) { toast("Load a video first.", true); return; }
  if (clipLen() < 0.5) { toast("The clip is too short. Pick at least half a second.", true); return; }
  const mime = supportedMime();
  if (!mime) { toast("This browser cannot record video. Use Chrome, Edge or Firefox.", true); return; }

  stopPlay();
  exporting = true;
  exportAborted = false;
  $("#expOverlay").hidden = false;
  $("#expResult").textContent = "";
  setExp(0, "Preparing the recorder…");

  let stream;
  try {
    const ac = audioGraph();
    if (ac) { try { await ac.resume(); } catch {} }
    if (vidGain) vidGain.gain.value = S.muteVideo ? 0 : 1;
    if (musGain) musGain.gain.value = S.musicVol;

    await seekTo(S.trimStart);
    renderFrame(0);

    stream = canvas.captureStream(30);
    if (ac && destNode) destNode.stream.getAudioTracks().forEach(t => stream.addTrack(t));

    chunks = [];
    exportExt = mime.ext;
    recorder = new MediaRecorder(stream, { mimeType: mime.mime, videoBitsPerSecond: 8000000 });
    recorder.ondataavailable = ev => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    recorder.onerror = () => finishExport(new Error("the recorder stopped unexpectedly"));
    recorder.onstop = () => {
      if (exportAborted) return;
      recorder = null;
      const type = mime.mime.split(";")[0];
      finishExport(null, new Blob(chunks, { type }), mime.ext);
    };
    recorder.start(250);

    if (music.src) { try { music.currentTime = 0; await music.play(); } catch {} }
    await video.play();

    const dur = clipLen();
    const started = performance.now();
    const step = () => {
      if (!exporting) return;
      const t = clamp(video.currentTime - S.trimStart, 0, dur);
      renderFrame(t);
      setExp(t / dur, `Recording ${t.toFixed(1)}s of ${dur.toFixed(1)}s — keep this tab visible`);
      if (t >= dur - 0.04 || video.ended) {
        video.pause();
        music.pause();
        const r = recorder;
        if (r && r.state !== "inactive") { try { r.stop(); } catch { finishExport(new Error("could not finish the file")); } }
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);

    setTimeout(() => {
      if (exporting && performance.now() - started > (dur + 12) * 1000) {
        finishExport(new Error("the export timed out"));
      }
    }, (dur + 12) * 1000);
  } catch (err) {
    finishExport(err instanceof Error ? err : new Error(String(err)));
  }
}

function cancelExport() {
  if (!exporting) return;
  exporting = false;
  exportAborted = true;
  video.pause();
  music.pause();
  applyPreviewVolume();
  const r = recorder; recorder = null;
  if (r && r.state !== "inactive") { try { r.stop(); } catch {} }
  $("#expOverlay").hidden = true;
  $("#expResult").textContent = "Export cancelled.";
  toast("Export cancelled.");
}

/* ---------------------------------------------------------------- projects */
function serialize() {
  return {
    v: 1,
    project: S.project,
    theme: S.theme,
    videoName: S.videoName,
    trimStart: S.trimStart, trimEnd: S.trimEnd,
    fit: S.fit, filter: S.filter, zoom: S.zoom, zoomAmount: S.zoomAmount,
    vignette: S.vignette, trans: S.trans,
    pbOn: S.pbOn, pbColor: S.pbColor, pbH: S.pbH,
    musicName: S.musicName, musicVol: S.musicVol, muteVideo: S.muteVideo,
    logo: cleanLogo(S.logo),
    layers: S.layers.map(L => {
      const copy = { ...L };
      delete copy._bb;
      return copy;
    })
  };
}

/* Every change is saved twice: in this browser straight away, and on the server a moment later, so the same
   project opens on another device. The little word next to Save says which of those has happened. */
let saveTimer = 0, draftTimer = 0, draftBusy = false, draftAgain = false, lastSavedAt = 0;

function setSaveState(text, kind = "") {
  const el = $("#saveState");
  if (!el) return;
  el.textContent = text || "";
  el.className = "savestate" + (kind ? " " + kind : "");
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem("alice.session.v1", JSON.stringify({ ...serialize(), _at: Date.now() })); } catch {}
    setSaveState("Saving…");
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => pushDraft(false), 2000);
  }, 350);
}

function pushDraft(keepalive) {
  clearTimeout(draftTimer);
  if (draftBusy) { draftAgain = true; return; }
  draftBusy = true;
  let body = "";
  try { body = JSON.stringify({ data: serialize() }); } catch { draftBusy = false; return; }
  fetch("/api/drafts/editor", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
    body,
    keepalive: !!keepalive
  }).then(r => {
    if (r.status === 401) { setSaveState("Signed out", "bad"); return; }
    if (!r.ok) throw new Error("save");
    lastSavedAt = Date.now();
    setSaveState("Saved ✓", "ok");
  }).catch(() => {
    setSaveState("Not saved", "bad");
  }).finally(() => {
    draftBusy = false;
    if (draftAgain) { draftAgain = false; pushDraft(false); }
  });
}

/* The server's copy is only used when it is newer than this browser's, which is how a project made on a laptop
   opens on a phone without the phone's older local copy winning. */
async function restoreDraft() {
  try {
    const r = await fetch("/api/drafts/editor", { headers: { Accept: "application/json" } });
    if (r.status === 401) { location.href = "/login"; return false; }
    if (!r.ok) return false;
    const d = await r.json();
    if (!d || !d.data || typeof d.data !== "object") return false;
    let localAt = 0;
    try { localAt = JSON.parse(localStorage.getItem("alice.session.v1") || "{}")._at || 0; } catch {}
    if (localAt && localAt > (Number(d.updated_at) || 0) * 1000) return false;
    const ok = applyProject(d.data);
    if (ok) setSaveState("Saved ✓", "ok");
    return ok;
  } catch { return false; }
}

function readStore(key) {
  try { return JSON.parse(localStorage.getItem(key) || "{}"); } catch { return {}; }
}

function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

function applyProject(obj) {
  if (!obj || typeof obj !== "object") return false;
  const pick = ["project", "theme", "videoName", "trimStart", "trimEnd", "fit", "filter", "zoom",
    "zoomAmount", "vignette", "trans", "pbOn", "pbColor", "pbH", "musicName", "musicVol", "muteVideo"];
  for (const k of pick) if (k in obj && obj[k] !== undefined) S[k] = obj[k];
  if (obj.logo && typeof obj.logo === "object") S.logo = blankLogo(obj.logo);
  if (Array.isArray(obj.layers) && obj.layers.length) {
    S.layers = obj.layers.map(L => ({ ...blankLayer(), ...L }));
  }
  S.selected = 0;
  keepTrim = true;                 // the project's trim and text times belong to the video it was made with
  setTheme(S.theme || "ink", false);
  loadLogoImage(S.logo.id);
  syncAll();
  save();
  return true;
}

function currentLook() {
  return { ...serialize(), project: S.project };
}

function applyPreset(data) {
  if (!data) return;
  const keys = ["fit", "filter", "zoom", "zoomAmount", "vignette", "trans", "pbOn", "pbColor", "pbH"];
  for (const k of keys) if (k in data) S[k] = data[k];
  if (Array.isArray(data.layers)) S.layers = data.layers.map(L => ({ ...blankLayer(), ...L }));
  S.selected = 0;
  syncAll(); save();
  toast("Preset applied.");
}

function ask(title, label, value, ok = "Save") {
  return new Promise(resolve => {
    const d = $("#askdlg");
    $("#askTitle").textContent = title;
    $("#askLabel").textContent = label;
    $("#askInput").value = value || "";
    $("#askOk").textContent = ok;
    const onClose = () => {
      d.removeEventListener("close", onClose);
      resolve(d.returnValue === "ok" ? $("#askInput").value.trim() : null);
    };
    d.addEventListener("close", onClose);
    d.showModal();
    setTimeout(() => { $("#askInput").focus(); $("#askInput").select(); }, 40);
  });
}

function listDialog(title, items, onPick, onDelete) {
  const d = $("#listdlg");
  $("#listTitle").textContent = title;
  const body = $("#listBody");
  let current = items;

  const render = () => {
    const keys = Object.keys(current);
    body.innerHTML = keys.length
      ? keys.sort().map(k => `
        <div class="pitem"><div><b>${esc(k)}</b><small>${new Date(current[k].at || Date.now()).toLocaleString()}</small></div>
          <button class="btn sm" data-pick="${esc(k)}">Open</button>
          <button class="btn sm ghost" data-del="${esc(k)}" aria-label="Delete">✕</button></div>`).join("")
      : `<p class="hint" style="margin:0">Nothing saved yet. Use the Save button in the top bar.</p>`;
  };

  $("#listClose").onclick = () => d.close();
  body.onclick = e => {
    const p = e.target.closest("[data-pick]"), x = e.target.closest("[data-del]");
    if (p) { d.close(); onPick(p.dataset.pick); }
    else if (x) { current = onDelete(x.dataset.del) || current; render(); }
  };
  render();
  d.showModal();
}

function bindProject() {
  $("#btnSave").addEventListener("click", async () => {
    const name = await ask("Save project", "Project name", S.project, "Save");
    if (!name) return;
    S.project = name;
    $("#projectName").value = name;
    const store = readStore("alice.projects.v1");
    store[name] = { at: Date.now(), data: serialize() };
    writeStore("alice.projects.v1", store);
    toast(`Saved “${name}”.`);
  });

  $("#btnLoad").addEventListener("click", () => {
    const store = readStore("alice.projects.v1");
    const open = name => {
      if (applyProject(store[name].data)) toast(`Opened “${name}”. Load its video again to preview and export.`);
    };
    const del = name => {
      const s = readStore("alice.projects.v1");
      delete s[name];
      writeStore("alice.projects.v1", s);
      toast("Project deleted.");
      return s;
    };
    listDialog("Saved projects", store, open, del);
  });

  $("#btnPreset").addEventListener("click", async () => {
    const store = readStore("alice.presets.v1");
    const choice = await new Promise(resolve => {
      const d = $("#listdlg");
      $("#listTitle").textContent = "Presets";
      const keys = Object.keys(store).sort();
      $("#listBody").innerHTML = `
        <button class="btn primary" id="presetSaveNew">Save the current look</button>
        ${keys.length ? keys.map(k => `<div class="pitem"><div><b>${esc(k)}</b><small>${new Date(store[k].at || Date.now()).toLocaleString()}</small></div><button class="btn sm" data-use="${esc(k)}">Apply</button><button class="btn sm ghost" data-rm="${esc(k)}" aria-label="Delete">✕</button></div>`).join("") : `<p class="hint" style="margin:0">No presets yet.</p>`}`;
      $("#listClose").onclick = () => { d.close(); resolve(null); };
      $("#listBody").onclick = e => {
        const use = e.target.closest("[data-use]")?.dataset.use;
        const rm = e.target.closest("[data-rm]")?.dataset.rm;
        if (use) { d.close(); resolve({ use }); }
        else if (rm) { const s = readStore("alice.presets.v1"); delete s[rm]; writeStore("alice.presets.v1", s); d.close(); resolve({ removed: true }); }
      };
      $("#presetSaveNew").onclick = () => { d.close(); resolve({ saveNew: true }); };
      d.showModal();
    });
    if (!choice) return;
    if (choice.removed) { toast("Preset deleted."); return; }
    if (choice.use) { applyPreset(store[choice.use]); return; }
    if (choice.saveNew) {
      const name = await ask("Save preset", "Preset name", "My look", "Save");
      if (!name) return;
      const s = readStore("alice.presets.v1");
      s[name] = { at: Date.now(), ...currentLook() };
      writeStore("alice.presets.v1", s);
      toast(`Preset “${name}” saved.`);
    }
  });

  $("#btnExportJson").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(serialize(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = safeName(S.project) + ".alice.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  });

  $("#importJson").addEventListener("change", async e => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (applyProject(data)) toast("Project imported. Load its video again to preview and export.");
      else toast("That file is not an Alice project.", true);
    } catch { toast("That file could not be read.", true); }
  });

  $("#projectName").addEventListener("input", e => { S.project = e.target.value; save(); });
}

/* ---------------------------------------------------------------- sync + init */
function syncAll() {
  $("#projectName").value = S.project;
  $("#fitSel").value = S.fit;
  $("#filterSel").value = S.filter;
  $("#zoomSel").value = S.zoom;
  $("#zoomAmt").value = S.zoomAmount;
  $("#zoomAmtVal").textContent = S.zoomAmount.toFixed(2) + "×";
  $("#vig").value = S.vignette;
  $("#vigVal").textContent = Math.round(S.vignette * 100) + "%";
  $("#transSel").value = S.trans;
  $("#pbOn").checked = !!S.pbOn;
  $("#pbColor").value = S.pbColor;
  $("#pbH").value = S.pbH;
  $("#musicVol").value = S.musicVol;
  $("#musicVolVal").textContent = Math.round(S.musicVol * 100) + "%";
  $("#muteVideo").checked = !!S.muteVideo;
  $("#previewVol").value = S.previewVol;
  updatePbOpts();
  updateTrimUI();
  showMedia();
  showMusic();
  syncLayerPanel();
  renderLayerList();
  syncLogoPanel();
  applyPreviewVolume();
  dirty = true;
}

function showMusic() {
  const el = $("#musicInfo");
  if (!S.musicName) { el.innerHTML = "<span>No music</span><button class='btn sm ghost' id='btnClearMusic' hidden>Remove</button>"; return; }
  el.innerHTML = `<span class="dot"></span><b title="${esc(S.musicName)}">${esc(S.musicName)}</b><button class="btn sm ghost" id="btnClearMusic">Remove</button>`;
  $("#btnClearMusic").addEventListener("click", () => {
    music.pause(); music.removeAttribute("src"); music.load();
    S.musicName = ""; showMusic(); save();
  });
}

function bindMedia() {
  $("#drop").addEventListener("dragover", e => { e.preventDefault(); $("#drop").classList.add("over"); });
  $("#drop").addEventListener("dragleave", () => $("#drop").classList.remove("over"));
  $("#drop").addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#fileInput").click(); }
  });
  $("#drop").addEventListener("drop", e => {
    e.preventDefault();
    $("#drop").classList.remove("over");
    const f = e.dataTransfer.files[0];
    if (f) pickFile(f);
  });
  $("#fileInput").addEventListener("change", e => { if (e.target.files[0]) pickFile(e.target.files[0]); e.target.value = ""; });

  $("#btnLoadUrl").addEventListener("click", () => {
    const u = $("#urlInput").value.trim();
    if (!u) return;
    loadSource(u, u.split("/").pop() || "video");
  });
  $("#urlInput").addEventListener("keydown", e => { if (e.key === "Enter") $("#btnLoadUrl").click(); });

  video.addEventListener("loadedmetadata", () => {
    const d = Number.isFinite(video.duration) ? video.duration : 0;
    S.duration = d;
    if (keepTrim) {
      // A saved project or an imported .json knows its own trim and text times: keep them, but never
      // past the end of the video that was just opened.
      keepTrim = false;
      S.trimEnd = clamp(S.trimEnd || d, 0.2, d);
      S.trimStart = clamp(S.trimStart || 0, 0, Math.max(0, S.trimEnd - 0.1));
    } else {
      S.trimStart = 0;
      S.trimEnd = d;
    }
    syncTrimBounds();
    if (S.duration) {
      S.layers.forEach(L => {
        if (L.end > S.duration) L.end = Math.max(0.2, S.duration);
        if (L.start > S.duration) L.start = Math.max(0, S.duration - 0.3);
        if (L.end <= L.start) L.end = Math.min(S.duration, L.start + 0.5);
      });
    }
    showMedia();
    updateTrimUI();
    syncLayerPanel();
    renderLayerList();
    dirty = true;
    makeThumbs();
    video.currentTime = 0;
    toast(`Ready: ${fmt(S.duration)} of video.`);
  });
  video.addEventListener("error", () => toast("That video could not be opened. Try an MP4 or WebM file.", true));
  video.addEventListener("seeked", () => { if (!playing) dirty = true; });

  $("#musicInput").addEventListener("change", e => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    music.src = URL.createObjectURL(f);
    S.musicName = f.name;
    music.volume = S.musicVol * S.previewVol;
    showMusic();
    save();
    toast("Music added. It loops under the clip.");
  });
  $("#musicVol").addEventListener("input", e => {
    S.musicVol = num(e.target.value);
    $("#musicVolVal").textContent = Math.round(S.musicVol * 100) + "%";
    applyPreviewVolume();
    if (musGain) musGain.gain.value = S.musicVol;
    save();
  });
  $("#muteVideo").addEventListener("change", e => {
    S.muteVideo = e.target.checked;
    if (vidGain) vidGain.gain.value = S.muteVideo ? 0 : 1;
    save();
  });
  $("#previewVol").addEventListener("input", e => { S.previewVol = num(e.target.value, 1); applyPreviewVolume(); save(); });
}

function ensureFont(name, weight = 900) {
  if (!FONTS.includes(name) || !document.fonts) return;
  try { document.fonts.load(`${weight} 64px "${name}"`).then(() => { dirty = true; }); } catch {}
}

/* The canvas never asks the browser for a font, so a font that is only used on the canvas may never
   be downloaded. Asking for all of them up front makes the preview show the real face, and keeps the
   export identical to the preview. */
function preloadFonts() {
  if (!document.fonts) return;
  Promise.all(FONTS.map(f => document.fonts.load(`900 64px "${f}"`).catch(() => {})))
    .then(() => { dirty = true; });
}

function bindTop() {
  $$("[data-theme-set]").forEach(b => b.addEventListener("click", () => setTheme(b.dataset.themeSet)));
  $("#btnExport").addEventListener("click", exportClip);
  $("#btnCancelExport").addEventListener("click", cancelExport);
  $("#listClose").addEventListener("click", () => $("#listdlg").close());
}

function restoreSession() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem("alice.session.v1") || "null"); } catch {}
  if (!data) return;
  const pick = ["project", "theme", "videoName", "trimStart", "trimEnd", "fit", "filter", "zoom",
    "zoomAmount", "vignette", "trans", "pbOn", "pbColor", "pbH", "musicName", "musicVol", "muteVideo", "previewVol"];
  for (const k of pick) if (k in data) S[k] = data[k];
  if (data.logo && typeof data.logo === "object") S.logo = blankLogo(data.logo);
  if (Array.isArray(data.layers) && data.layers.length) S.layers = data.layers.map(L => ({ ...blankLayer(), ...L }));
  S.selected = 0;
  loadLogoImage(S.logo.id);
}

function init() {
  restoreTheme();
  restoreSession();
  setTheme(S.theme || "ink", false);
  syncAll();
  bindTop();
  bindMedia();
  bindTrim();
  bindAppearance();
  bindLayerPanel();
  bindDrag();
  bindLogo();
  bindProject();
  setPlayIcon();
  renderFrame(0);
  requestAnimationFrame(rafLoop);

  loadLogos();
  restoreDraft();

  /* Leaving the page, or hiding the tab, is the last chance to save. The request is kept alive by the browser
     so a quick close does not lose the last few seconds of work. */
  const flush = () => { if (S.duration || S.layers.length) pushDraft(true); };
  window.addEventListener("pagehide", flush);
  window.addEventListener("beforeunload", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });

  if (!S.duration) {
    const f = S.videoName ? `Open “${S.videoName}” again to continue.` : "Drop a video on the left, then make it yours.";
    setTimeout(() => toast(f), 600);
  }
  document.fonts?.ready.then(() => { dirty = true; });
  preloadFonts();
}

init();
})();
