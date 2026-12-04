import type { CustomPaperConfig } from "../types/notes";

const TARGET_W = 1240;
const TARGET_H = 1754;

interface CachedPaperEntry {
  rawCanvas: HTMLCanvasElement;
  balancedCanvas: HTMLCanvasElement;
}

const paperCanvasCache = new Map<string, CachedPaperEntry>();

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Loads an image URL and renders it cleanly onto a 1240x1754 A4 canvas,
 * preserving full page framing (cover-crop if aspect ratio is close, or
 * fitted onto paper-matched background if very wide/tall).
 */
async function loadNormalizedPaperCanvas(
  imageDataUrl: string
): Promise<HTMLCanvasElement> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Could not load custom paper image."));
    el.src = imageDataUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = TARGET_W;
  canvas.height = TARGET_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const iw = img.naturalWidth || TARGET_W;
  const ih = img.naturalHeight || TARGET_H;
  const targetRatio = TARGET_W / TARGET_H;
  const imgRatio = iw / ih;

  ctx.fillStyle = "#f9f8f3";
  ctx.fillRect(0, 0, TARGET_W, TARGET_H);

  // If image is portrait / near A4, cover-fill cleanly so no borders appear.
  // If landscape, fit width cleanly and extend paper edge tone if needed.
  const useCover = Math.abs(imgRatio - targetRatio) < 0.35;
  const scale = useCover
    ? Math.max(TARGET_W / iw, TARGET_H / ih)
    : Math.min(TARGET_W / iw, TARGET_H / ih);

  const dw = iw * scale;
  const dh = ih * scale;
  const dx = (TARGET_W - dw) / 2;
  const dy = (TARGET_H - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);

  return canvas;
}

/**
 * Generates an illumination-balanced copy of the uploaded blank page photo
 * by estimating a smooth 2D local paper brightness field and gently lifting
 * uneven camera shadows while keeping ruled lines and texture intact.
 */
function buildBalancedCanvas(rawCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = TARGET_W;
  out.height = TARGET_H;
  const outCtx = out.getContext("2d");
  if (!outCtx) return rawCanvas;

  // Compute smooth low-frequency background illumination map on a tiny grid
  const gridW = 31;
  const gridH = 44;
  const small = document.createElement("canvas");
  small.width = gridW;
  small.height = gridH;
  const sctx = small.getContext("2d");
  if (!sctx) {
    outCtx.drawImage(rawCanvas, 0, 0);
    return out;
  }
  sctx.drawImage(rawCanvas, 0, 0, gridW, gridH);
  const gridData = sctx.getImageData(0, 0, gridW, gridH).data;

  // Smooth the illumination grid slightly with a 3x3 max/percentile bias
  // so thin ruled lines don't darken the estimated paper illumination.
  const illumCanvas = document.createElement("canvas");
  illumCanvas.width = gridW;
  illumCanvas.height = gridH;
  const ictx = illumCanvas.getContext("2d");
  if (ictx) {
    const outImg = ictx.createImageData(gridW, gridH);
    for (let y = 0; y < gridH; y++) {
      for (let x = 0; x < gridW; x++) {
        let maxR = 0;
        let maxG = 0;
        let maxB = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = clamp(x + dx, 0, gridW - 1);
            const ny = clamp(y + dy, 0, gridH - 1);
            const idx = (ny * gridW + nx) * 4;
            maxR = Math.max(maxR, gridData[idx]);
            maxG = Math.max(maxG, gridData[idx + 1]);
            maxB = Math.max(maxB, gridData[idx + 2]);
          }
        }
        const outIdx = (y * gridW + x) * 4;
        outImg.data[outIdx] = maxR;
        outImg.data[outIdx + 1] = maxG;
        outImg.data[outIdx + 2] = maxB;
        outImg.data[outIdx + 3] = 255;
      }
    }
    ictx.putImageData(outImg, 0, 0);
  }

  // Upscale smooth illumination map to full size
  const fullIllum = document.createElement("canvas");
  fullIllum.width = TARGET_W;
  fullIllum.height = TARGET_H;
  const fctx = fullIllum.getContext("2d");
  const rctx = rawCanvas.getContext("2d");
  if (!fctx || !rctx) {
    outCtx.drawImage(rawCanvas, 0, 0);
    return out;
  }
  fctx.imageSmoothingEnabled = true;
  fctx.drawImage(illumCanvas, 0, 0, TARGET_W, TARGET_H);

  const rawImg = rctx.getImageData(0, 0, TARGET_W, TARGET_H);
  const illImg = fctx.getImageData(0, 0, TARGET_W, TARGET_H);
  const resImg = outCtx.createImageData(TARGET_W, TARGET_H);

  const src = rawImg.data;
  const ill = illImg.data;
  const dst = resImg.data;

  // Target warm-white archival paper luminance (246, 244, 239)
  const targetR = 246;
  const targetG = 244;
  const targetB = 239;
  const strength = 0.72;

  for (let i = 0; i < src.length; i += 4) {
    const ir = Math.max(85, ill[i]);
    const ig = Math.max(85, ill[i + 1]);
    const ib = Math.max(85, ill[i + 2]);

    const normR = clamp((src[i] * targetR) / ir, 0, 255);
    const normG = clamp((src[i + 1] * targetG) / ig, 0, 255);
    const normB = clamp((src[i + 2] * targetB) / ib, 0, 255);

    dst[i] = Math.round(src[i] * (1 - strength) + normR * strength);
    dst[i + 1] = Math.round(src[i + 1] * (1 - strength) + normG * strength);
    dst[i + 2] = Math.round(src[i + 2] * (1 - strength) + normB * strength);
    dst[i + 3] = 255;
  }

  outCtx.putImageData(resImg, 0, 0);
  return out;
}

export async function prepareCustomPaperCanvases(
  imageDataUrl: string
): Promise<CachedPaperEntry> {
  const existing = paperCanvasCache.get(imageDataUrl);
  if (existing) return existing;

  const rawCanvas = await loadNormalizedPaperCanvas(imageDataUrl);
  const balancedCanvas = buildBalancedCanvas(rawCanvas);
  const entry = { rawCanvas, balancedCanvas };

  if (paperCanvasCache.size > 4) {
    const firstKey = paperCanvasCache.keys().next().value;
    if (firstKey) paperCanvasCache.delete(firstKey);
  }
  paperCanvasCache.set(imageDataUrl, entry);
  return entry;
}

export function getCachedCustomPaperCanvas(
  imageDataUrl: string,
  autoBalance: boolean
): HTMLCanvasElement | null {
  const entry = paperCanvasCache.get(imageDataUrl);
  if (!entry) return null;
  return autoBalance ? entry.balancedCanvas : entry.rawCanvas;
}

/**
 * Automatically detects horizontal ruled lines, spacing, top margin,
 * vertical margin line (left margin), and right page boundary from a
 * blank notebook or exam sheet image.
 */
export async function detectCustomPaperGeometry(
  file: File
): Promise<CustomPaperConfig> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });

  // Resize huge camera uploads cleanly to max 1650px height while keeping sharp line detail
  const normalizedDataUrl = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const iw = img.naturalWidth || TARGET_W;
      const ih = img.naturalHeight || TARGET_H;
      const scale = Math.min(1, 1754 / Math.max(iw, ih));
      if (scale >= 0.98 && file.size < 1.2 * 1024 * 1024) {
        resolve(rawDataUrl);
        return;
      }
      const c = document.createElement("canvas");
      c.width = Math.round(iw * scale);
      c.height = Math.round(ih * scale);
      const cx = c.getContext("2d");
      if (!cx) {
        resolve(rawDataUrl);
        return;
      }
      cx.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.9));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });

  const entry = await prepareCustomPaperCanvases(normalizedDataUrl);
  // Analyze at 0.5x scale (620 x 877) for fast, crisp line detection
  const aw = 620;
  const ah = 877;
  const work = document.createElement("canvas");
  work.width = aw;
  work.height = ah;
  const wctx = work.getContext("2d");
  if (!wctx) {
    return {
      imageDataUrl: normalizedDataUrl,
      fileName: file.name,
      topMargin: 162,
      leftMargin: 156,
      rightMargin: 82,
      lineHeight: 48,
      autoBalanceLighting: true,
      detectedNote: "Default margins applied.",
    };
  }

  wctx.drawImage(entry.balancedCanvas, 0, 0, aw, ah);
  const { data } = wctx.getImageData(0, 0, aw, ah);

  // 1. Horizontal ruled-line darkness signal across middle horizontal strip
  const rowLum = new Float32Array(ah);
  const scanXStart = Math.round(aw * 0.22);
  const scanXEnd = Math.round(aw * 0.85);
  const scanSpan = scanXEnd - scanXStart;

  for (let y = 0; y < ah; y++) {
    let sum = 0;
    for (let x = scanXStart; x < scanXEnd; x++) {
      const idx = (y * aw + x) * 4;
      sum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }
    rowLum[y] = sum / scanSpan;
  }

  // High-pass filter rowLum to isolate thin horizontal ruled lines
  const lineSignal = new Float32Array(ah);
  for (let y = 4; y < ah - 4; y++) {
    let localMean = 0;
    for (let k = -4; k <= 4; k++) localMean += rowLum[y + k];
    localMean /= 9;
    lineSignal[y] = Math.max(0, localMean - rowLum[y]);
  }

  // Estimate dominant spacing between 15px and 42px (30px..84px in 1240x1754)
  let bestLag = 24; // 48px at full res
  let bestAutoScore = 0;
  const minLag = 15;
  const maxLag = 42;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let y = 55; y < ah - 55 - lag; y++) {
      score += lineSignal[y] * lineSignal[y + lag];
    }
    if (score > bestAutoScore) {
      bestAutoScore = score;
      bestLag = lag;
    }
  }

  // Refine best phase offset (0..bestLag-1) where ruled lines sit
  let bestPhase = 0;
  let bestPhaseScore = -1;
  for (let phase = 0; phase < bestLag; phase++) {
    let score = 0;
    for (let y = 60 + phase; y < ah - 55; y += bestLag) {
      const peak = Math.max(
        lineSignal[y - 1] || 0,
        lineSignal[y] || 0,
        lineSignal[y + 1] || 0
      );
      score += peak;
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestPhase = phase;
    }
  }

  // Average signal strength to verify whether the page actually has ruled lines
  let meanSignal = 0;
  for (let y = 60; y < ah - 60; y++) meanSignal += lineSignal[y];
  meanSignal /= ah - 120;

  const hasClearRules = bestPhaseScore / Math.max(1, (ah - 115) / bestLag) > meanSignal * 1.8 && meanSignal > 0.35;

  let detectedLineHeight = hasClearRules ? bestLag * 2 : 48;
  detectedLineHeight = clamp(Math.round(detectedLineHeight), 28, 76);

  // Locate first ruled line below top margin (>= 45px in 0.5x = 90px full res)
  let detectedTopMargin = 162;
  if (hasClearRules) {
    const candidates: Array<{ y: number; strength: number }> = [];
    for (let y = 40 + bestPhase; y < ah * 0.32; y += bestLag) {
      const s = Math.max(
        lineSignal[y - 1] || 0,
        lineSignal[y] || 0,
        lineSignal[y + 1] || 0
      );
      candidates.push({ y, strength: s });
    }
    const strongThreshold =
      candidates.reduce((a, c) => a + c.strength, 0) /
      Math.max(1, candidates.length) *
      0.55;
    const firstValid =
      candidates.find((c) => c.y >= 58 && c.strength >= strongThreshold) ||
      candidates[0];
    if (firstValid) {
      detectedTopMargin = clamp(Math.round(firstValid.y * 2), 80, 340);
    }
  }

  // 2. Detect vertical red/pink margin line or left border in left 35% of page
  let detectedLeftMargin = 152;
  let bestRedScore = 0;
  let redMarginX = -1;
  const colYStart = Math.round(ah * 0.2);
  const colYEnd = Math.round(ah * 0.8);
  const colSpan = colYEnd - colYStart;

  for (let x = 24; x < Math.round(aw * 0.35); x++) {
    let redDiff = 0;
    let darkness = 0;
    for (let y = colYStart; y < colYEnd; y += 2) {
      const idx = (y * aw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      redDiff += Math.max(0, r - b * 0.9 - g * 0.1);
      darkness += Math.max(0, 235 - (0.299 * r + 0.587 * g + 0.114 * b));
    }
    const avgRed = redDiff / (colSpan / 2);
    const avgDark = darkness / (colSpan / 2);
    const combined = avgRed * 1.8 + avgDark * 0.35;
    if (combined > bestRedScore && avgRed > 8) {
      bestRedScore = combined;
      redMarginX = x;
    }
  }

  if (redMarginX > 0) {
    detectedLeftMargin = clamp(Math.round(redMarginX * 2 + 22), 70, 340);
  }

  // 3. Detect right dark edge/shadow so text wraps inside page boundary
  let detectedRightMargin = 82;
  for (let x = aw - 10; x > aw * 0.78; x--) {
    let lumSum = 0;
    for (let y = colYStart; y < colYEnd; y += 4) {
      const idx = (y * aw + x) * 4;
      lumSum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }
    const meanEdgeLum = lumSum / (colSpan / 4);
    if (meanEdgeLum > 165) {
      const edgePxFromRight = (aw - x) * 2;
      detectedRightMargin = clamp(edgePxFromRight + 46, 56, 260);
      break;
    }
  }

  return {
    imageDataUrl: normalizedDataUrl,
    fileName: file.name,
    topMargin: detectedTopMargin,
    leftMargin: detectedLeftMargin,
    rightMargin: detectedRightMargin,
    lineHeight: detectedLineHeight,
    autoBalanceLighting: true,
    detectedNote: hasClearRules
      ? `Detected ~${detectedLineHeight}px ruled spacing${redMarginX > 0 ? " and vertical margin line" : ""}.`
      : "Unruled or faint paper detected; applied clean writing margins.",
  };
}
