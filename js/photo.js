// 照片处理：抠图 → 抽象滤镜 → 立绘/头像。纯前端，无依赖。
export async function loadImage(file) {
  if (typeof createImageBitmap === 'function') {
    // 大图先缩再解码，避免手机内存吃紧
    if (file.size > 1.5 * 1024 * 1024) {
      try { return await createImageBitmap(file, { resizeHeight: 900, resizeQuality: 'medium' }); } catch {}
    }
    try { return await createImageBitmap(file); } catch {}
  }
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

const dist3 = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// ---------- 1. 抠图 + 裁成人物立绘 ----------
function blurGray(px, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    g[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        sum += g[ny * w + nx]; n++;
      }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

function edgeMap(gray, w, h) {
  const e = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -gray[i - w - 1] - 2 * gray[i - 1] - gray[i + w - 1]
        + gray[i - w + 1] + 2 * gray[i + 1] + gray[i + w + 1];
      const gy = -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1]
        + gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
      e[i] = Math.min(255, Math.hypot(gx, gy) / 4);
    }
  }
  return e;
}

// 边缘像素做 k-means，得到多个背景色
function bgClusters(samples, k = 3, iters = 8) {
  if (!samples.length) return [[255, 255, 255]];
  let cents = [];
  for (let i = 0; i < k; i++) cents.push(samples[Math.floor(samples.length * (i + 0.5) / k)].slice());
  for (let it = 0; it < iters; it++) {
    const buckets = cents.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
    for (const c of samples) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < cents.length; i++) {
        const d = (c[0] - cents[i][0]) ** 2 + (c[1] - cents[i][1]) ** 2 + (c[2] - cents[i][2]) ** 2;
        if (d < bd) { bd = d; bi = i; }
      }
      const bk = buckets[bi];
      bk.r += c[0]; bk.g += c[1]; bk.b += c[2]; bk.n++;
    }
    for (let i = 0; i < cents.length; i++) {
      const bk = buckets[i];
      if (bk.n) cents[i] = [bk.r / bk.n, bk.g / bk.n, bk.b / bk.n];
    }
  }
  return cents;
}

function morph(m, w, h, erode) {
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (erode) {
        out[i] = (m[i] && m[i - 1] && m[i + 1] && m[i - w] && m[i + w]) ? 1 : 0;
      } else {
        out[i] = (m[i] || m[i - 1] || m[i + 1] || m[i - w] || m[i + w]) ? 1 : 0;
      }
    }
  }
  return out;
}

function largestComponent(mask, w, h) {
  const comp = new Int32Array(w * h).fill(-1);
  let best = -1, bestN = 0, id = 0;
  const stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || comp[i] >= 0) continue;
    stack.push(i); comp[i] = id;
    let n = 0;
    while (stack.length) {
      const cur = stack.pop(); n++;
      const cx = cur % w, cy = (cur / w) | 0;
      if (cx + 1 < w) { const ni = cur + 1; if (mask[ni] && comp[ni] < 0) { comp[ni] = id; stack.push(ni); } }
      if (cx - 1 >= 0) { const ni = cur - 1; if (mask[ni] && comp[ni] < 0) { comp[ni] = id; stack.push(ni); } }
      if (cy + 1 < h) { const ni = cur + w; if (mask[ni] && comp[ni] < 0) { comp[ni] = id; stack.push(ni); } }
      if (cy - 1 >= 0) { const ni = cur - w; if (mask[ni] && comp[ni] < 0) { comp[ni] = id; stack.push(ni); } }
    }
    if (n > bestN) { bestN = n; best = id; }
    id++;
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = comp[i] === best ? 1 : 0;
  return { mask: out, size: bestN };
}

function fillHoles(mask, w, h) {
  // 从边界扩散「外部」，剩下的空区就是洞
  const outside = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) { stack.push(x, h * w - w + x); }
  for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop();
    if (outside[i] || mask[i]) continue;
    outside[i] = 1;
    const x = i % w, y = (i / w) | 0;
    if (x + 1 < w) stack.push(i + 1);
    if (x - 1 >= 0) stack.push(i - 1);
    if (y + 1 < h) stack.push(i + w);
    if (y - 1 >= 0) stack.push(i - w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = mask[i] || !outside[i] ? 1 : 0;
  return out;
}

// 纯像素算法：给 Node 侧测试复用
export function cutoutMaskFromPixels(px, w, h) {
  const gray = blurGray(px, w, h);
  const edge = edgeMap(gray, w, h);

  const band = Math.max(6, Math.round(Math.min(w, h) * 0.05));
  const samples = [];
  for (let x = 0; x < w; x += 2) for (let b = 0; b < band; b += 2) {
    const i = (b * w + x) * 4; samples.push([px[i], px[i + 1], px[i + 2]]);
  }
  for (let y = 0; y < h; y += 2) for (let b = 0; b < band; b += 2) {
    let i = (y * w + b) * 4; samples.push([px[i], px[i + 1], px[i + 2]]);
    i = (y * w + (w - 1 - b)) * 4; samples.push([px[i], px[i + 1], px[i + 2]]);
  }
  const bg = bgClusters(samples, 3);

  const bgDist = new Int32Array(w * h);
  for (let idx = 0; idx < w * h; idx++) {
    const i = idx * 4;
    let best = Infinity;
    for (const c of bg) {
      const d = Math.abs(px[i] - c[0]) + Math.abs(px[i + 1] - c[1]) + Math.abs(px[i + 2] - c[2]);
      if (d < best) best = d;
    }
    bgDist[idx] = best;
  }

  const cx = w * 0.5, cy = h * 0.6, rx = w * 0.42, ry = h * 0.56;
  const prior = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x - cx) / rx, ny = (y - cy) / ry;
      prior[y * w + x] = nx * nx + ny * ny <= 1 ? 1 : 0;
    }
  }

  const TOL = 84, EDGE_STOP = 95;
  const pass1 = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    pass1[i] = (bgDist[i] <= TOL && edge[i] <= EDGE_STOP && !prior[i]) ? 1 : 0;
  }
  const seeds = [];
  for (let x = 0; x < w; x++) { seeds.push(x); seeds.push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seeds.push(y * w); seeds.push(y * w + w - 1); }
  const flood = (passable, start) => {
    const seen = new Uint8Array(w * h);
    const stack = start.slice();
    while (stack.length) {
      const i = stack.pop();
      if (seen[i]) continue;
      seen[i] = 1;
      if (!passable[i]) continue;
      const x = i % w, y = (i / w) | 0;
      if (x + 1 < w) stack.push(i + 1);
      if (x - 1 >= 0) stack.push(i - 1);
      if (y + 1 < h) stack.push(i + w);
      if (y - 1 >= 0) stack.push(i - w);
    }
    const out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = seen[i] && passable[i] ? 1 : 0;
    return out;
  };

  const removed1 = flood(pass1, seeds);
  const pass2 = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    pass2[i] = (bgDist[i] <= TOL * 0.55 && edge[i] <= EDGE_STOP * 0.8 && prior[i]) ? 1 : 0;
  }
  const borderSeeds = [];
  for (let i = 0; i < w * h; i++) {
    if (!removed1[i]) continue;
    const x = i % w, y = (i / w) | 0;
    const nb = [];
    if (x + 1 < w) nb.push(i + 1);
    if (x - 1 >= 0) nb.push(i - 1);
    if (y + 1 < h) nb.push(i + w);
    if (y - 1 >= 0) nb.push(i - w);
    for (const n of nb) if (pass2[n]) borderSeeds.push(n);
  }
  const removed2 = borderSeeds.length ? flood(pass2, borderSeeds) : new Uint8Array(w * h);

  let mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = (removed1[i] || removed2[i]) ? 0 : 1;
  mask = largestComponent(mask, w, h).mask;
  mask = fillHoles(mask, w, h);
  mask = morph(mask, w, h, true);
  mask = morph(mask, w, h, false);
  mask = morph(mask, w, h, false);
  mask = largestComponent(mask, w, h).mask;
  let kept = 0;
  for (let i = 0; i < w * h; i++) if (mask[i]) kept++;
  return { mask, ratio: kept / (w * h) };
}

export async function cutoutPhoto(file, { maxH = 720 } = {}) {
  const img = await loadImage(file);
  const scale = Math.min(1, maxH / Math.max(img.height, 1));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const cv = canvasOf(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;

  const { mask, ratio } = cutoutMaskFromPixels(px, w, h);
  const cutoutOk = ratio > 0.03 && ratio < 0.97;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x, i = idx * 4;
      if (!cutoutOk) { px[i + 3] = 255; continue; }
      if (!mask[idx]) { px[i + 3] = 0; continue; }
      let soft = 0;
      if (x > 0 && !mask[idx - 1]) soft++;
      if (x < w - 1 && !mask[idx + 1]) soft++;
      if (y > 0 && !mask[idx - w]) soft++;
      if (y < h - 1 && !mask[idx + w]) soft++;
      px[i + 3] = soft >= 2 ? 130 : 255;
    }
  }
  ctx.putImageData(data, 0, 0);

  // 包围盒
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (px[(y * w + x) * 4 + 3] > 60) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  if (maxX <= minX || maxY <= minY) { minX = 0; minY = 0; maxX = w - 1; maxY = h - 1; }
  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * 0.05);
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
  const bw = maxX - minX + 1, bh = maxY - minY + 1;

  const targetH = 540;
  const targetW = Math.max(1, Math.round(bw * targetH / bh));
  const out = canvasOf(targetW, targetH);
  const octx = out.getContext('2d', { willReadFrequently: true });
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(cv, minX, minY, bw, bh, 0, 0, targetW, targetH);

  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < px.length; i += 16) {
    if (px[i + 3] < 80) continue;
    r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
  }
  n = n || 1;
  return {
    src: out, avgRgb: [r / n, g / n, b / n], bodyRatio: bh / bw,
    cutout: cutoutOk, width: w, height: h,
  };
}

// ---------- 1.5 从抠图里提取「脸 + 配色」，给通用模型用 ----------
export function makeCharacterArt(src) {
  const w = src.width, h = src.height;
  const ctx = src.getContext('2d', { willReadFrequently: true });
  const d = ctx.getImageData(0, 0, w, h).data;

  const bbox = () => {
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 40) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (x1 <= x0) return { x0: 0, y0: 0, x1: w - 1, y1: h - 1 };
    return { x0, y0, x1, y1 };
  };
  const b = bbox();
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;

  // 头部：包围盒顶部 30%，宽度取中部
  const headH = Math.max(24, Math.round(bh * 0.30));
  const headW = Math.max(24, Math.round(Math.min(bw, headH * 1.25)));
  const hx = Math.round(b.x0 + bw / 2 - headW / 2);
  const hy = b.y0;
  const face = canvasOf(192, 192);
  const fctx = face.getContext('2d');
  fctx.fillStyle = '#0a0c14';
  fctx.fillRect(0, 0, 192, 192);
  fctx.imageSmoothingQuality = 'high';
  const sx = Math.max(0, hx), sy = Math.max(0, hy);
  const sw = Math.min(headW, w - sx), sh = Math.min(headH, h - sy);
  fctx.drawImage(src, sx, sy, sw, sh, 0, 0, 192, 192);

  const avg = (x0, y0, x1, y1) => {
    let r = 0, g = 0, bl = 0, n = 0;
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y += 2) {
      for (let x = Math.max(0, x0); x < Math.min(w, x1); x += 2) {
        const i = (y * w + x) * 4;
        if (d[i + 3] < 100) continue;
        r += d[i]; g += d[i + 1]; bl += d[i + 2]; n++;
      }
    }
    if (!n) return [120, 140, 170];
    return [r / n, g / n, bl / n];
  };
  const rgbHex = (c) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

  const bodyRgb = avg(b.x0 + bw * 0.2, b.y0 + bh * 0.48, b.x0 + bw * 0.8, b.y0 + bh * 0.68);
  const hairRgb = avg(b.x0 + bw * 0.25, b.y0 + bh * 0.02, b.x0 + bw * 0.75, b.y0 + bh * 0.12);
  const skinRgb = avg(b.x0 + bw * 0.35, b.y0 + bh * 0.12, b.x0 + bw * 0.65, b.y0 + bh * 0.24);

  const boost = (c, sat = 1.25, lum = 0.9) => {
    const g = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    return c.map(v => (g + (v - g) * sat) * lum);
  };

  return {
    face: face.toDataURL('image/webp', 0.86).startsWith('data:image/webp')
      ? face.toDataURL('image/webp', 0.86) : face.toDataURL('image/png'),
    bodyColor: rgbHex(boost(bodyRgb)),
    hairColor: rgbHex(boost(hairRgb, 1.1, 0.75)),
    skinColor: rgbHex(boost(skinRgb, 1.1, 1.02)),
  };
}

// ---------- 2. 抽象滤镜：色阶压缩 + 高饱和 + 贴纸描边 ----------
export function abstractify(src, chaos = 0.6) {
  const w = src.width, h = src.height;
  const out = canvasOf(w, h);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const sat = 1 + chaos * 0.9;
  const con = 1.06 + chaos * 0.35;
  const levels = Math.max(4, Math.round(18 - chaos * 13));
  const step = 255 / (levels - 1);
  const mix = Math.min(1, Math.max(0, (chaos - 0.15) / 0.65));   // 低抽象度保留原图质感

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 10) continue;
    const or = d[i], og = d[i + 1], ob = d[i + 2];
    let r = or, g = og, b = ob;
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    r = gray + (r - gray) * sat;
    g = gray + (g - gray) * sat;
    b = gray + (b - gray) * sat;
    r = (r - 128) * con + 128;
    g = (g - 128) * con + 128;
    b = (b - 128) * con + 128;
    // 仅在需要时压色阶
    r = Math.round(Math.round(r / step) * step);
    g = Math.round(Math.round(g / step) * step);
    b = Math.round(Math.round(b / step) * step);
    d[i] = Math.round(or + (r - or) * mix);
    d[i + 1] = Math.round(og + (g - og) * mix);
    d[i + 2] = Math.round(ob + (b - ob) * mix);
  }
  ctx.putImageData(img, 0, 0);

  // 贴纸描边：向外扩 alpha，再画深色边
  const mask = ctx.getImageData(0, 0, w, h).data;
  const thick = Math.max(1, Math.round(1 + chaos * 2.4));
  const stroke = canvasOf(w, h);
  const sctx = stroke.getContext('2d');
  const sd = sctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (mask[i + 3] > 80) continue;
      let near = false;
      for (let dy = -thick; dy <= thick && !near; dy += Math.max(1, thick >> 1)) {
        for (let dx = -thick; dx <= thick; dx += Math.max(1, thick >> 1)) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          if (mask[(ny * w + nx) * 4 + 3] > 80) { near = true; break; }
        }
      }
      if (near) {
        sd.data[i] = 8; sd.data[i + 1] = 10; sd.data[i + 2] = 16;
        sd.data[i + 3] = 235;
      }
    }
  }
  sctx.putImageData(sd, 0, 0);

  const final = canvasOf(w, h);
  const fctx = final.getContext('2d');
  fctx.drawImage(stroke, 0, 0);
  fctx.drawImage(out, 0, 0);
  return final;
}

// ---------- 3. 生成立绘 + 头像 ----------
export function makeSprites(src, chaos = 0.6) {
  const art = abstractify(src, chaos);
  const spriteWebp = art.toDataURL('image/webp', 0.85);
  const sprite = spriteWebp.startsWith('data:image/webp') ? spriteWebp : art.toDataURL('image/png');

  const av = canvasOf(160, 160);
  const actx = av.getContext('2d');
  actx.fillStyle = '#0a0c14';
  actx.fillRect(0, 0, 160, 160);
  const srcH = Math.min(art.height * 0.52, art.height);
  const srcW = Math.min(art.width, srcH);
  actx.drawImage(art, (art.width - srcW) / 2, 0, srcW, srcH, 0, 0, 160, 160);
  return { sprite, avatar: av.toDataURL('image/png'), art };
}

export async function processPhoto(file, { chaos = 0.65 } = {}) {
  const cut = await cutoutPhoto(file);
  const sp = makeSprites(cut.src, chaos);
  const art = makeCharacterArt(cut.src);
  return {
    face: art.face,
    bodyColor: art.bodyColor, hairColor: art.hairColor, skinColor: art.skinColor,
    ...cut,
    sprite: sp.sprite,          // 游戏里的角色立绘（完整人物）
    avatar: sp.avatar,          // 卡牌/头像用原图
    bodyColor: art.bodyColor,
    hairColor: art.hairColor,
    skinColor: art.skinColor,
  };
}

// 兜底：抠图失败时直接缩放成一张图
export async function simpleSprite(file, maxH = 360) {
  const img = await loadImage(file);
  const scale = Math.min(1, maxH / Math.max(img.height, 1));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const cv = canvasOf(w, h);
  const ctx = cv.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const sp = makeSprites(cv, 0.5);
  return { src: cv, sprite: sp.sprite, avatar: sp.avatar, avgRgb: [128, 128, 128], bodyRatio: h / w, cutout: false };
}

export function fileToDataUrl(file) {
  return new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.readAsDataURL(file);
  });
}
