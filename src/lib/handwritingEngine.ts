import type {
  CustomPaperConfig,
  DiagramSpec,
  HandwritingProfile,
  InkShade,
  NoteBlock,
  PaperGridOverride,
  PaperRenderOptions,
  PaperTemplateId,
  StyleFamily,
  TableSpec,
} from "../types/notes";
import { buildSketchySvgDiagram, resolveBodyInkHex } from "./sketchSvgEngine";
import { getCachedCustomPaperCanvas } from "./customPaperAnalyzer";

export const PAGE_WIDTH = 1240;
export const PAGE_HEIGHT = 1754;

export const INK_HEX: Record<InkShade, string> = {
  "classic-bic": "#1b3b82",
  "deep-royal": "#1d4ed8",
  "gel-navy": "#162447",
  "faded-ballpoint": "#355698",
};

export const HEADING_INK_HEX = "#1a1a1d";

const FONT_STYLE_MAP: Record<
  StyleFamily,
  { family: string; sizeMultiplier: number; trackingAdjust: number }
> = {
  "neat-print": { family: "'Patrick Hand', cursive", sizeMultiplier: 0.94, trackingAdjust: 0.3 },
  "airy-print": { family: "'Indie Flower', cursive", sizeMultiplier: 0.92, trackingAdjust: 0.4 },
  "compact-notes": {
    family: "'Architects Daughter', cursive",
    sizeMultiplier: 0.84,
    trackingAdjust: 0.15,
  },
  "rounded-print": {
    family: "'Gloria Hallelujah', cursive",
    sizeMultiplier: 0.82,
    trackingAdjust: 0.2,
  },
  "brisk-print": {
    family: "'Covered By Your Grace', cursive",
    sizeMultiplier: 0.96,
    trackingAdjust: 0.25,
  },
  "tall-condensed": {
    family: "'Give You Glory', cursive",
    sizeMultiplier: 0.95,
    trackingAdjust: -0.1,
  },
  "student-hybrid": { family: "'Caveat', cursive", sizeMultiplier: 1.12, trackingAdjust: -0.2 },
  "casual-script": { family: "'Kalam', cursive", sizeMultiplier: 0.93, trackingAdjust: 0.1 },
  "journal-script": {
    family: "'Nothing You Could Do', cursive",
    sizeMultiplier: 0.88,
    trackingAdjust: 0.15,
  },
  "rapid-lecture": { family: "'Reenie Beanie', cursive", sizeMultiplier: 1.14, trackingAdjust: -0.4 },
  "exam-rush": {
    family: "'Waiting for the Sunrise', cursive",
    sizeMultiplier: 0.94,
    trackingAdjust: -0.15,
  },
  "clean-pen": {
    family: "'Bad Script', cursive",
    sizeMultiplier: 0.86,
    trackingAdjust: 0.15,
  },
  "expressive-cursive": {
    family: "'Shadows Into Light', cursive",
    sizeMultiplier: 0.98,
    trackingAdjust: 0.45,
  },
  "fluid-ballpoint": {
    family: "'Marck Script', cursive",
    sizeMultiplier: 0.94,
    trackingAdjust: 0.05,
  },
  "everyday-cursive": {
    family: "'Cedarville Cursive', cursive",
    sizeMultiplier: 0.84,
    trackingAdjust: 0.1,
  },
  "flowing-cursive": {
    family: "'Homemade Apple', cursive",
    sizeMultiplier: 0.72,
    trackingAdjust: -0.25,
  },
};

export interface PageGeometry {
  topMargin: number;
  bottomMargin: number;
  leftMargin: number;
  rightMargin: number;
  lineHeight: number;
  marginLineX: number | null;
}

export function getPageGeometry(
  template: PaperTemplateId,
  customPaper?: CustomPaperConfig,
  gridOverride?: PaperGridOverride
): PageGeometry {
  if (template === "custom-photo" && customPaper) {
    return {
      topMargin: customPaper.topMargin,
      bottomMargin: 106,
      leftMargin: customPaper.leftMargin,
      rightMargin: customPaper.rightMargin,
      lineHeight: customPaper.lineHeight,
      marginLineX: null,
    };
  }
  const applyOverride = (base: PageGeometry): PageGeometry => {
    if (!gridOverride) return base;
    return {
      ...base,
      topMargin: gridOverride.topMargin,
      leftMargin: gridOverride.leftMargin,
      rightMargin: gridOverride.rightMargin,
      lineHeight: gridOverride.lineHeight,
    };
  };
  switch (template) {
    case "spiral-college":
      return applyOverride({
        topMargin: 158,
        bottomMargin: 112,
        leftMargin: 176,
        rightMargin: 78,
        lineHeight: 42,
        marginLineX: 150,
      });
    case "exam-sheet":
      return applyOverride({
        topMargin: 224,
        bottomMargin: 114,
        leftMargin: 154,
        rightMargin: 80,
        lineHeight: 46,
        marginLineX: 128,
      });
    case "dot-grid":
      return applyOverride({
        topMargin: 136,
        bottomMargin: 108,
        leftMargin: 120,
        rightMargin: 96,
        lineHeight: 46,
        marginLineX: null,
      });
    case "plain-a4":
    case "custom-photo":
      return applyOverride({
        topMargin: 128,
        bottomMargin: 108,
        leftMargin: 114,
        rightMargin: 96,
        lineHeight: 46,
        marginLineX: null,
      });
    case "classic-ruled":
    default:
      return applyOverride({
        topMargin: 162,
        bottomMargin: 112,
        leftMargin: 156,
        rightMargin: 82,
        lineHeight: 48,
        marginLineX: 130,
      });
  }
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

let cachedGrainCanvas: HTMLCanvasElement | null = null;

function getPaperGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (!cachedGrainCanvas) {
    const tile = document.createElement("canvas");
    tile.width = 160;
    tile.height = 160;
    const tctx = tile.getContext("2d");
    if (tctx) {
      const img = tctx.createImageData(160, 160);
      const rand = mulberry32(42911);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.floor(236 + rand() * 19);
        img.data[i] = v;
        img.data[i + 1] = v - 2;
        img.data[i + 2] = v - 6;
        img.data[i + 3] = rand() > 0.55 ? 24 : 10;
      }
      tctx.putImageData(img, 0, 0);
      cachedGrainCanvas = tile;
    }
  }
  return cachedGrainCanvas ? ctx.createPattern(cachedGrainCanvas, "repeat") : null;
}

export function drawPaperBackground(
  ctx: CanvasRenderingContext2D,
  options: PaperRenderOptions,
  pageNumber: number,
  totalPages: number,
  docTitle?: string
) {
  const geom = getPageGeometry(options.template, options.customPaper);

  if (options.template === "custom-photo" && options.customPaper) {
    const photoCanvas = getCachedCustomPaperCanvas(
      options.customPaper.imageDataUrl,
      options.customPaper.autoBalanceLighting
    );
    if (photoCanvas) {
      ctx.drawImage(photoCanvas, 0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    } else {
      ctx.fillStyle = "#f9f8f3";
      ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    }

    if (options.paperGrain) {
      const grain = getPaperGrainPattern(ctx);
      if (grain) {
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = grain;
        ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
        ctx.restore();
      }
    }

    if (options.ambientLighting) {
      ctx.save();
      const light = ctx.createRadialGradient(
        PAGE_WIDTH * 0.35,
        PAGE_HEIGHT * 0.22,
        140,
        PAGE_WIDTH * 0.5,
        PAGE_HEIGHT * 0.5,
        PAGE_WIDTH * 1.05
      );
      light.addColorStop(0, "rgba(255, 255, 255, 0.04)");
      light.addColorStop(1, "rgba(15, 23, 42, 0.045)");
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
      ctx.restore();
    }

    if (options.showPageNumbers) {
      ctx.save();
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = "rgba(27, 59, 130, 0.72)";
      ctx.font = "24px 'Caveat', cursive";
      ctx.fillText(`p. ${pageNumber}`, PAGE_WIDTH - 134, Math.max(64, geom.topMargin - 28));
      ctx.restore();
    }
    return;
  }

  const baseColors: Record<PaperTemplateId, string> = {
    "classic-ruled": "#fcfaf2",
    "spiral-college": "#faf9f5",
    "exam-sheet": "#f8f7f2",
    "dot-grid": "#fbfaf6",
    "plain-a4": "#fdfdfd",
    "custom-photo": "#f9f8f3",
  };
  ctx.fillStyle = baseColors[options.template];
  ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);

  if (options.paperGrain) {
    const grain = getPaperGrainPattern(ctx);
    if (grain) {
      ctx.save();
      ctx.fillStyle = grain;
      ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
      ctx.restore();
    }
  }

  if (
    options.template === "classic-ruled" ||
    options.template === "spiral-college" ||
    options.template === "exam-sheet"
  ) {
    ctx.save();
    ctx.strokeStyle =
      options.template === "exam-sheet" ? "#cbd7e6" : "#c6daf0";
    ctx.lineWidth = options.template === "spiral-college" ? 1.15 : 1.3;

    const firstRuleY = geom.topMargin;
    if (options.template === "exam-sheet") {
      ctx.strokeStyle = "#8ca2bd";
      ctx.lineWidth = 1.6;
      ctx.strokeRect(72, 56, PAGE_WIDTH - 144, 118);
      ctx.beginPath();
      ctx.moveTo(72, 114);
      ctx.lineTo(PAGE_WIDTH - 72, 114);
      ctx.moveTo(PAGE_WIDTH - 330, 56);
      ctx.lineTo(PAGE_WIDTH - 330, 174);
      ctx.stroke();

      ctx.fillStyle = "#52637a";
      ctx.font = "600 18px 'Plus Jakarta Sans', sans-serif";
      ctx.fillText("SUBJECT / TOPIC:", 92, 92);
      ctx.fillText("DATE:", PAGE_WIDTH - 310, 92);
      ctx.fillText("STUDENT NOTES SHEET", 92, 150);
      ctx.fillText(`PAGE: ${pageNumber} / ${totalPages}`, PAGE_WIDTH - 310, 150);

      if (docTitle) {
        ctx.fillStyle = "#1b3b82";
        ctx.font = "26px 'Caveat', cursive";
        ctx.fillText(docTitle.slice(0, 46), 275, 92);
      }
      ctx.strokeStyle = "#cbd7e6";
      ctx.lineWidth = 1.25;
    } else {
      ctx.beginPath();
      ctx.moveTo(0, firstRuleY - geom.lineHeight - 4);
      ctx.lineTo(PAGE_WIDTH, firstRuleY - geom.lineHeight - 4);
      ctx.stroke();
    }

    for (
      let y = firstRuleY;
      y <= PAGE_HEIGHT - geom.bottomMargin + 8;
      y += geom.lineHeight
    ) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(PAGE_WIDTH, y);
      ctx.stroke();
    }

    if (geom.marginLineX) {
      ctx.strokeStyle =
        options.template === "exam-sheet" ? "#d98282" : "#e38c8c";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(geom.marginLineX, options.template === "exam-sheet" ? 174 : 0);
      ctx.lineTo(geom.marginLineX, PAGE_HEIGHT);
      ctx.stroke();

      if (options.template === "classic-ruled") {
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(geom.marginLineX - 5, 0);
        ctx.lineTo(geom.marginLineX - 5, PAGE_HEIGHT);
        ctx.stroke();
      }
    }
    ctx.restore();
  } else if (options.template === "dot-grid") {
    ctx.save();
    ctx.fillStyle = "#c9d2de";
    const step = 28;
    for (let y = 76; y < PAGE_HEIGHT - 72; y += step) {
      for (let x = 76; x < PAGE_WIDTH - 72; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  if (options.template === "classic-ruled") {
    ctx.save();
    const holeYs = [240, PAGE_HEIGHT / 2, PAGE_HEIGHT - 240];
    for (const hy of holeYs) {
      ctx.fillStyle = "#e6e4dc";
      ctx.beginPath();
      ctx.arc(54, hy, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#cbc7bc";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  if (options.template === "spiral-college") {
    ctx.save();
    const spacing = 54;
    for (let y = 52; y < PAGE_HEIGHT - 36; y += spacing) {
      ctx.fillStyle = "#d5d3ca";
      ctx.beginPath();
      ctx.arc(76, y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#bab7ad";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.strokeStyle = "rgba(15, 23, 42, 0.16)";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(8, y + 6);
      ctx.bezierCurveTo(34, y - 6, 56, y - 4, 78, y + 4);
      ctx.stroke();

      const grad = ctx.createLinearGradient(8, y - 8, 78, y + 4);
      grad.addColorStop(0, "#64748b");
      grad.addColorStop(0.5, "#cbd5e1");
      grad.addColorStop(1, "#475569");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(6, y + 3);
      ctx.bezierCurveTo(32, y - 9, 56, y - 7, 77, y + 1);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (options.ambientLighting) {
    ctx.save();
    const light = ctx.createRadialGradient(
      PAGE_WIDTH * 0.35,
      PAGE_HEIGHT * 0.22,
      140,
      PAGE_WIDTH * 0.5,
      PAGE_HEIGHT * 0.5,
      PAGE_WIDTH * 1.05
    );
    light.addColorStop(0, "rgba(255, 255, 255, 0.06)");
    light.addColorStop(0.65, "rgba(245, 240, 225, 0.02)");
    light.addColorStop(1, "rgba(15, 23, 42, 0.055)");
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    ctx.restore();
  }

  if (options.showPageNumbers && options.template !== "exam-sheet") {
    ctx.save();
    ctx.fillStyle = "rgba(27, 59, 130, 0.72)";
    ctx.font = "24px 'Caveat', cursive";
    ctx.fillText(`p. ${pageNumber}`, PAGE_WIDTH - 134, 88);
    ctx.restore();
  }
}

function getFontString(
  profile: HandwritingProfile,
  baseSizePx: number,
  isHeading: boolean
): { font: string; sizePx: number; tracking: number } {
  const cfg = FONT_STYLE_MAP[profile.styleFamily] || FONT_STYLE_MAP["student-hybrid"];
  const scaled = Math.round(
    baseSizePx * cfg.sizeMultiplier * profile.xHeightScale * (isHeading ? 1.14 : 1.0)
  );
  const weight = isHeading ? (profile.strokeThickness > 1.35 ? "700" : "600") : "400";
  return {
    font: `${weight} ${scaled}px ${cfg.family}`,
    sizePx: scaled,
    tracking: profile.letterSpacing + cfg.trackingAdjust,
  };
}

function getConnectionAnchorHeight(ch: string, sizePx: number): number {
  if (/[bovw]/.test(ch)) return sizePx * 0.33; // mid-high exit/entry
  if (/[gjpqy]/.test(ch)) return sizePx * 0.08; // lower return loop
  if (/[tf]/.test(ch)) return sizePx * 0.22; // crossbar transition
  if (/[acdehiklmnrsuwxz]/.test(ch)) return sizePx * 0.11; // low baseline join
  return sizePx * 0.15;
}

function shouldConnectPair(
  prevCh: string,
  currCh: string,
  connectionRate: number,
  randVal: number
): boolean {
  if (connectionRate <= 4) return false;
  if (!/[a-zA-Z]/.test(prevCh) || !/[a-z]/.test(currCh)) return false;

  // Natural cursive breakers vs natural connectors
  const isPrevUpper = /[A-Z]/.test(prevCh);
  let prob = connectionRate / 100;

  if (isPrevUpper) {
    // Only flowing capitals like C, E, G, L, M, N, R, S, U join often
    prob *= /[CEGLMNRSU]/.test(prevCh) ? 0.45 : 0.15;
  } else if (/[sxzf]/.test(prevCh)) {
    prob *= 0.4;
  } else if (/[bgjpqy]/.test(prevCh)) {
    prob *= 0.66;
  } else {
    // Strong natural connectors (a, c, d, e, h, i, k, l, m, n, r, t, u, w)
    prob = Math.min(0.98, prob * 1.18);
  }

  return randVal < prob;
}

type LineTokenKind =
  | "space"
  | "arrow"
  | "bullet"
  | "number"
  | "formula"
  | "annotation"
  | "word";

interface LineToken {
  raw: string;
  kind: LineTokenKind;
  inParen: boolean;
}

function tokenizeHandwrittenLine(text: string): LineToken[] {
  const tokens: LineToken[] = [];
  let parenDepth = 0;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // Spaces preserve exact multi-space gaps
    if (ch === " ") {
      let end = i + 1;
      while (end < text.length && text[end] === " ") end++;
      tokens.push({ raw: text.slice(i, end), kind: "space", inParen: parenDepth > 0 });
      i = end;
      continue;
    }

    // Inline hand-drawn arrows: ->, <->, <-, →, ↔
    if (text.startsWith("<->", i)) {
      tokens.push({ raw: "<->", kind: "arrow", inParen: parenDepth > 0 });
      i += 3;
      continue;
    }
    if (text.startsWith("->", i) || text.startsWith("<-", i)) {
      tokens.push({ raw: text.slice(i, i + 2), kind: "arrow", inParen: parenDepth > 0 });
      i += 2;
      continue;
    }
    if (ch === "→" || ch === "↔" || ch === "←") {
      tokens.push({ raw: ch, kind: "arrow", inParen: parenDepth > 0 });
      i += 1;
      continue;
    }

    // Bullet dot
    if (ch === "•") {
      tokens.push({ raw: ch, kind: "bullet", inParen: false });
      i += 1;
      continue;
    }

    // Non-space run until next space or arrow
    let end = i;
    while (
      end < text.length &&
      text[end] !== " " &&
      !text.startsWith("->", end) &&
      !text.startsWith("<-", end) &&
      text[end] !== "→" &&
      text[end] !== "↔" &&
      text[end] !== "←"
    ) {
      end++;
    }

    const raw = text.slice(i, end);
    const hasOpenParen = raw.includes("(") || raw.includes("[");
    const hasCloseParen = raw.includes(")") || raw.includes("]");
    const startsParen = raw.startsWith("(") || raw.startsWith("[");
    const inParen = parenDepth > 0 || startsParen;

    if (hasOpenParen) {
      for (const c of raw) {
        if (c === "(" || c === "[") parenDepth++;
      }
    }

    const hasDigit = /\d/.test(raw);
    const hasLetter = /[A-Za-z]/.test(raw);
    const isPurePunctOrOp = /^[.,!?;:()[\]{}"'~+=/*<>—–-]+$/.test(raw);

    let kind: LineTokenKind = "word";
    if (isPurePunctOrOp) {
      kind = "annotation";
    } else if (hasDigit && !hasLetter) {
      kind = "number";
    } else if (
      (hasDigit && hasLetter) ||
      (/^[A-Z][A-Za-z0-9]*[+-]$/.test(raw))
    ) {
      kind = "formula";
    } else if (inParen && !hasLetter) {
      kind = "annotation";
    }

    tokens.push({ raw, kind, inParen });

    if (hasCloseParen) {
      for (const c of raw) {
        if ((c === ")" || c === "]") && parenDepth > 0) parenDepth--;
      }
    }

    i = end;
  }

  return tokens;
}

function getCharTokenMetrics(
  ch: string,
  prevCh: string,
  token: LineToken,
  profile: HandwritingProfile,
  sizePx: number
): {
  scaleX: number;
  scaleY: number;
  yOffset: number;
  slantDelta: number;
  pressureBias: number;
  isSub: boolean;
  isSup: boolean;
} {
  const capScale = profile.capitalScale ?? 1.08;
  const numScale = profile.numeralScale ?? 0.96;
  const annotEmp = profile.annotationEmphasis ?? 0.52;
  const isDigit = /\d/.test(ch);
  const isUpper = /[A-Z]/.test(ch);
  const isAlpha = /[a-zA-Z]/.test(ch);
  const isPunct = /[.,!?;:()[\]{}"'+=/*<>~—–-]/.test(ch);
  const alphaTrait = isAlpha
    ? profile.alphabetTraits?.[ch.toLowerCase()]
    : undefined;

  // Chemical / biological subscripts (CO2, H2O, FADH2, C6H12O6) & ion superscripts (H+, NAD+, Ca2+)
  const isFormulaSub =
    token.kind === "formula" &&
    isDigit &&
    /[A-Za-z)]/.test(prevCh);
  const isIonSup =
    token.kind === "formula" &&
    (ch === "+" || ch === "-") &&
    /[A-Za-z0-9]/.test(prevCh);

  if (isFormulaSub) {
    return {
      scaleX: numScale * 0.76,
      scaleY: numScale * 0.76,
      yOffset: sizePx * 0.14,
      slantDelta: 0,
      pressureBias: 0.96,
      isSub: true,
      isSup: false,
    };
  }
  if (isIonSup) {
    return {
      scaleX: 0.74,
      scaleY: 0.74,
      yOffset: -sizePx * 0.24,
      slantDelta: 0,
      pressureBias: 0.95,
      isSub: false,
      isSup: true,
    };
  }

  let scaleX = 1.0;
  let scaleY = 1.0;
  let yOffset = 0;
  let slantDelta = 0;
  let pressureBias = 1.0;

  if (isDigit) {
    scaleX = numScale;
    scaleY = numScale;
  } else if (isAlpha) {
    const tW = alphaTrait?.widthRatio ?? 1.0;
    const tH = alphaTrait?.heightRatio ?? 1.0;
    if (isUpper) {
      scaleX = capScale * (0.7 + tW * 0.3);
      scaleY = capScale * (0.7 + tH * 0.3);
    } else {
      scaleX = tW;
      scaleY = tH;
    }
    yOffset = (alphaTrait?.baselineOffset ?? 0) * (sizePx / 28);
    slantDelta = alphaTrait?.slantDelta ?? 0;
    pressureBias = alphaTrait?.pressureBias ?? 1.0;
  } else if (isPunct) {
    const pScale = 0.94 + (annotEmp - 0.5) * 0.18;
    scaleX = pScale;
    scaleY = pScale;
  }

  if (token.inParen) {
    scaleX *= 0.94;
    scaleY *= 0.94;
  }

  return {
    scaleX,
    scaleY,
    yOffset,
    slantDelta,
    pressureBias,
    isSub: false,
    isSup: false,
  };
}

function measureHandwrittenString(
  ctx: CanvasRenderingContext2D,
  text: string,
  profile: HandwritingProfile,
  baseSizePx: number,
  isHeading: boolean
): number {
  const { font, sizePx, tracking } = getFontString(profile, baseSizePx, isHeading);
  const connectCompress = (profile.connectionRate / 100) * 1.15;
  const widthScale = profile.glyphWidthScale ?? 1.0;
  const tokens = tokenizeHandwrittenLine(text);

  ctx.save();
  ctx.font = font;
  let width = 0;

  for (const tok of tokens) {
    if (tok.kind === "space") {
      width += ctx.measureText(" ").width * tok.raw.length * widthScale * profile.wordSpacing;
      continue;
    }
    if (tok.kind === "arrow") {
      width += sizePx * (tok.raw.length >= 3 ? 1.4 : 1.15) + tracking;
      continue;
    }
    if (tok.kind === "bullet") {
      width += sizePx * 0.58 + tracking;
      continue;
    }
    for (let i = 0; i < tok.raw.length; i++) {
      const ch = tok.raw[i];
      const prev = i > 0 ? tok.raw[i - 1] : "";
      const next = tok.raw[i + 1] || "";
      const tm = getCharTokenMetrics(ch, prev, tok, profile, sizePx);
      const m = ctx.measureText(ch).width * widthScale * tm.scaleX;
      const tighten =
        /[a-zA-Z]/.test(ch) && /[a-z]/.test(next) ? connectCompress : 0;
      width += Math.max(2, m + tracking - tighten);
    }
  }

  ctx.restore();
  return width;
}

export function drawHandwrittenTextLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  startX: number,
  baselineY: number,
  profile: HandwritingProfile,
  options: {
    isHeading?: boolean;
    baseSizePx?: number;
    color?: string;
    seedStr: string;
    maxWidth?: number;
  }
): number {
  const isHeading = Boolean(options.isHeading);
  const baseSizePx = options.baseSizePx ?? 29;
  const { font, sizePx, tracking } = getFontString(profile, baseSizePx, isHeading);
  const inkColor =
    options.color ??
    (isHeading ? HEADING_INK_HEX : resolveBodyInkHex(profile));

  const lineRand = mulberry32(hashString(`${options.seedStr}:${text}`));
  const slantRad = (profile.slantDeg * Math.PI) / 180;
  const baseSkewX = -Math.tan(slantRad);
  const numSlantRad = ((profile.slantDeg + (profile.numeralSlantDelta ?? -3)) * Math.PI) / 180;
  const numSkewX = -Math.tan(numSlantRad);

  const linePhase = lineRand() * Math.PI * 2;
  const lineWaveAmp = profile.baselineWobble * 2.15;
  const lineSlope = (lineRand() - 0.5) * 3.2 * profile.baselineWobble;
  const mess = profile.messiness;
  const widthScale = profile.glyphWidthScale ?? 1.0;
  const pressureVar = profile.inkPressureVariation ?? 0.48;
  const wordSlopeVar = profile.wordSlopeVariance ?? 0.42;
  const termTaper = profile.terminalTaper ?? 0.48;
  const annotEmp = profile.annotationEmphasis ?? 0.52;
  const connectRate = isHeading
    ? Math.min(profile.connectionRate, 42)
    : profile.connectionRate;

  ctx.save();
  ctx.font = font;
  ctx.fillStyle = inkColor;
  ctx.strokeStyle = inkColor;

  let cursorX = startX;
  const extraStroke = Math.max(0, (profile.strokeThickness - 0.85) * 0.54);
  const tokens = tokenizeHandwrittenLine(text);
  const totalChars = Math.max(1, text.length);
  let globalCharIdx = 0;

  for (let tokIdx = 0; tokIdx < tokens.length; tokIdx++) {
    const tok = tokens[tokIdx];

    if (tok.kind === "space") {
      const spaceRand = mulberry32(
        hashString(`${options.seedStr}:sp:${tokIdx}:${globalCharIdx}`)
      );
      const spW = ctx.measureText(" ").width * tok.raw.length * widthScale;
      const spaceJitter = 1 + (spaceRand() - 0.5) * 0.24 * (0.4 + mess);
      cursorX += spW * profile.wordSpacing * spaceJitter;
      globalCharIdx += tok.raw.length;
      continue;
    }

    // Independent per-word / per-token DNA so every instance of the same word or number is distinct
    const tokenRand = mulberry32(
      hashString(`${options.seedStr}:tok:${tokIdx}:${tok.raw}:${globalCharIdx}`)
    );
    const wordBaseShiftY =
      (tokenRand() - 0.5) * 2.4 * (profile.baselineWobble * 0.7 + wordSlopeVar * 0.45);
    const wordTiltSlope =
      (tokenRand() - 0.5) * 0.56 * wordSlopeVar; // progressive per-char rise or drop across this word
    const wordArchAmp =
      (tokenRand() - 0.5) * 1.9 * (0.3 + wordSlopeVar * 0.7);
    const wordSizeJitter =
      1 + (tokenRand() - 0.5) * 0.085 * (0.35 + wordSlopeVar * 0.65 + mess * 0.3);
    const wordSlantJitter =
      (tokenRand() - 0.5) * 0.068 * (0.3 + mess * 0.5 + wordSlopeVar * 0.5);
    const wordPressureBias =
      1 - tokenRand() * (0.08 + pressureVar * 0.12);
    const wordSpacingPulse =
      (tokenRand() - 0.5) * 0.95 * (0.35 + wordSlopeVar * 0.65);

    // 1. Hand-drawn inline arrow glyph (->, <-, <->, →)
    if (tok.kind === "arrow") {
      const arrowW = sizePx * (tok.raw.length >= 3 ? 1.38 : 1.12);
      const midY = baselineY - sizePx * 0.26 + wordBaseShiftY;
      const x1 = cursorX + 2;
      const x2 = cursorX + arrowW - 3;
      const headSize = (5.2 + annotEmp * 2.8) * (0.85 + sizePx / 40);
      const arrowSeed = hashString(`${options.seedStr}:arr:${tokIdx}:${globalCharIdx}`);

      ctx.save();
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = Math.max(1.05, profile.strokeThickness * (1.0 + annotEmp * 0.25));
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.globalAlpha = 0.88 + tokenRand() * 0.1;

      drawRoughLine(
        ctx,
        x1,
        midY + (tokenRand() - 0.5) * 1.6,
        x2,
        midY + (tokenRand() - 0.5) * 1.6,
        arrowSeed,
        false,
        1.1
      );

      if (tok.raw.includes(">") || tok.raw === "→" || tok.raw === "↔") {
        drawRoughLine(
          ctx,
          x2 - headSize * (0.9 + tokenRand() * 0.15),
          midY - headSize * (0.58 + tokenRand() * 0.15),
          x2 + 0.5,
          midY + 0.3,
          arrowSeed + 7,
          false,
          0.7
        );
        drawRoughLine(
          ctx,
          x2 - headSize * (0.85 + tokenRand() * 0.15),
          midY + headSize * (0.55 + tokenRand() * 0.18),
          x2 + 0.5,
          midY + 0.3,
          arrowSeed + 13,
          false,
          0.7
        );
      }
      if (tok.raw.includes("<") || tok.raw === "←" || tok.raw === "↔") {
        drawRoughLine(
          ctx,
          x1 + headSize * 0.9,
          midY - headSize * 0.55,
          x1 - 0.4,
          midY,
          arrowSeed + 19,
          false,
          0.7
        );
        drawRoughLine(
          ctx,
          x1 + headSize * 0.88,
          midY + headSize * 0.55,
          x1 - 0.4,
          midY,
          arrowSeed + 23,
          false,
          0.7
        );
      }

      ctx.restore();
      cursorX += arrowW + tracking + 1.5;
      globalCharIdx += tok.raw.length;
      continue;
    }

    // 2. Hand-drawn irregular pen bullet (•)
    if (tok.kind === "bullet") {
      const bx = cursorX + sizePx * 0.24 + (tokenRand() - 0.5) * 1.5;
      const by = baselineY - sizePx * 0.24 + wordBaseShiftY + (tokenRand() - 0.5) * 1.5;
      const br = Math.max(2.1, (2.2 + profile.strokeThickness * 0.85) * (0.85 + annotEmp * 0.25));

      ctx.save();
      ctx.fillStyle = inkColor;
      ctx.globalAlpha = 0.86 + tokenRand() * 0.12;
      ctx.beginPath();
      ctx.ellipse(
        bx,
        by,
        br * (0.9 + tokenRand() * 0.25),
        br * (0.85 + tokenRand() * 0.25),
        tokenRand() * Math.PI,
        0,
        Math.PI * 2
      );
      ctx.fill();
      // Tiny off-center pen press overlap so dot looks hand-filled
      ctx.globalAlpha *= 0.55;
      ctx.beginPath();
      ctx.arc(bx + 0.7, by + 0.4, br * 0.72, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      cursorX += sizePx * 0.58 + tracking;
      globalCharIdx += 1;
      continue;
    }

    // 3. Words, numbers, formulas & annotations rendered char-by-char inside token envelope
    let prevAnchor: {
      ch: string;
      exitX: number;
      exitY: number;
      alpha: number;
    } | null = null;

    const tokLen = Math.max(1, tok.raw.length);

    for (let cIdx = 0; cIdx < tokLen; cIdx++) {
      const ch = tok.raw[cIdx];
      const prevCh = cIdx > 0 ? tok.raw[cIdx - 1] : "";
      const charRand = mulberry32(
        hashString(`${options.seedStr}:${tokIdx}:${cIdx}:${ch}:${globalCharIdx}`)
      );

      const tm = getCharTokenMetrics(ch, prevCh, tok, profile, sizePx);
      const rawChWidth = ctx.measureText(ch).width * widthScale;

      // End-of-word velocity taper & subtle pen-lift fade on final 1-2 letters of longer words
      const distFromEnd = tokLen - 1 - cIdx;
      const isTailChar = tok.kind === "word" && tokLen >= 3 && distFromEnd <= 1;
      const tailFactor = isTailChar ? (distFromEnd === 0 ? termTaper : termTaper * 0.45) : 0;

      // Start-of-word pen bite vs progressive taper
      const wordStartBoost =
        cIdx === 0 && tok.kind === "word"
          ? 1.028
          : 1.0 - tailFactor * 0.075;

      const tokenProgress = tokLen > 1 ? cIdx / (tokLen - 1) : 0;
      const wordEnvelopeY =
        wordBaseShiftY +
        (cIdx - (tokLen - 1) * 0.5) * wordTiltSlope +
        Math.sin(tokenProgress * Math.PI) * wordArchAmp;

      const lineProgress = globalCharIdx / totalChars;
      const wristArc =
        Math.sin(cIdx * 0.52 + tokIdx * 1.15) * (0.85 * profile.baselineWobble);
      const waveY =
        Math.sin(globalCharIdx * 0.19 + linePhase) * lineWaveAmp +
        Math.cos(globalCharIdx * 0.08 + linePhase * 0.5) * (lineWaveAmp * 0.4) +
        lineSlope * lineProgress +
        wristArc +
        wordEnvelopeY;

      const isDigit = /\d/.test(ch);
      const isNumberUnit = tok.kind === "number" || (isDigit && !tm.isSub);
      const charBounceAmp = isNumberUnit ? 1.7 : 2.85;
      const charJitterY =
        (charRand() - 0.5) *
        charBounceAmp *
        (0.32 + mess * 0.8 + profile.baselineWobble * 0.42);
      const charY = baselineY + waveY + charJitterY + tm.yOffset;

      const charRot =
        (charRand() - 0.5) *
        (isNumberUnit ? 0.095 : 0.125) *
        (0.28 + mess * 0.88);
      const charSkewDelta =
        (charRand() - 0.5) * 0.08 * (0.25 + mess) + wordSlantJitter;
      const alphaSlantSkew = tm.slantDelta
        ? -Math.tan((tm.slantDelta * Math.PI) / 180)
        : 0;
      const activeBaseSkew = isNumberUnit ? numSkewX : baseSkewX;
      const skewX = activeBaseSkew + alphaSlantSkew + charSkewDelta;

      const localScaleY =
        wordSizeJitter *
        wordStartBoost *
        tm.scaleY *
        (1 + (charRand() - 0.5) * (isNumberUnit ? 0.07 : 0.095) * (0.25 + mess));
      const localScaleX =
        widthScale *
        wordSizeJitter *
        wordStartBoost *
        tm.scaleX *
        (1 + tailFactor * 0.04) *
        (1 + (charRand() - 0.5) * (isNumberUnit ? 0.065 : 0.08) * (0.25 + mess));

      const tailAlphaDrop = tailFactor * 0.14;
      const pressureMod =
        wordPressureBias *
        tm.pressureBias *
        (1 - charRand() * (0.1 + 0.17 * pressureVar) - tailAlphaDrop);
      const alpha = Math.min(0.99, Math.max(0.62, 0.96 * pressureMod));

      const chWidth = rawChWidth * tm.scaleX * wordSizeJitter;

      const prevSnap: {
        ch: string;
        exitX: number;
        exitY: number;
        alpha: number;
      } | null = prevAnchor;
      const tokenAllowConnect: number =
        isNumberUnit || tm.isSub || tm.isSup ? 0 : connectRate;

      const connectsFromPrev: boolean =
        prevSnap !== null &&
        shouldConnectPair(prevSnap.ch, ch, tokenAllowConnect, charRand());

      const ligatureTighten: number = connectsFromPrev
        ? 1.2 + (tokenAllowConnect / 100) * 1.0
        : 0;
      const drawX: number = cursorX - ligatureTighten * 0.5;

      // Cupped cubic-Bezier ligature connecting adjacent cursive/hybrid letters
      if (connectsFromPrev && prevSnap) {
        const entryH = getConnectionAnchorHeight(ch, sizePx) * tm.scaleY;
        const entryX = drawX + chWidth * 0.14 - entryH * skewX * 0.25;
        const entryY = charY - entryH;

        const spanX = entryX - prevSnap.exitX;
        const sag = 1.7 + charRand() * 2.4;
        const cp1X = prevSnap.exitX + spanX * 0.34;
        const cp1Y = prevSnap.exitY + sag;
        const cp2X = prevSnap.exitX + spanX * 0.68;
        const cp2Y = entryY + sag * 0.85;

        ctx.save();
        ctx.globalAlpha =
          Math.min(prevSnap.alpha, alpha) * (0.52 + charRand() * 0.22);
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = Math.max(0.62, profile.strokeThickness * (0.58 - tailFactor * 0.12));
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(prevSnap.exitX, prevSnap.exitY);
        ctx.bezierCurveTo(cp1X, cp1Y, cp2X, cp2Y, entryX, entryY);
        ctx.stroke();
        ctx.restore();
      }

      // Draw glyph with nib halo + crisp ink core + ballpoint ridge
      ctx.save();
      ctx.translate(drawX, charY);
      ctx.transform(localScaleX, 0, skewX, localScaleY, 0, 0);
      ctx.rotate(charRot);

      if (pressureVar > 0.18) {
        ctx.save();
        ctx.globalAlpha = alpha * (0.12 + pressureVar * 0.08);
        ctx.lineWidth = Math.max(0.55, profile.strokeThickness * 0.55);
        ctx.lineJoin = "round";
        ctx.strokeText(ch, 0.22, 0.18);
        ctx.restore();
      }

      ctx.globalAlpha = alpha;
      const strokeForChar = isTailChar
        ? extraStroke * (1 - tailFactor * 0.35)
        : extraStroke;
      if (strokeForChar > 0.08) {
        ctx.lineWidth = isHeading ? strokeForChar * 1.15 : strokeForChar;
        ctx.lineJoin = "round";
        ctx.strokeText(ch, 0, 0);
      }
      ctx.fillText(ch, 0, 0);

      if (pressureVar > 0.32 && charRand() < 0.72) {
        ctx.globalAlpha = alpha * (0.16 + pressureVar * 0.14);
        ctx.fillText(ch, 0.34, 0.26);
      }
      ctx.restore();

      const exitH: number = getConnectionAnchorHeight(ch, sizePx) * tm.scaleY;
      const exitX: number = drawX + chWidth * 0.84 - exitH * skewX * 0.25;
      const exitY: number = charY - exitH;

      // Terminal pen-lift flick on word endings modulated by connectionRate + terminalTaper
      const flickChance = (connectRate / 180 + termTaper * 0.45);
      if (
        tok.kind === "word" &&
        cIdx === tokLen - 1 &&
        tokLen >= 2 &&
        /[acehmnrstuy]/.test(ch) &&
        charRand() < flickChance
      ) {
        const flickLen = 4.5 + termTaper * 4.2 + charRand() * 2.5;
        ctx.save();
        ctx.globalAlpha = alpha * (0.38 + termTaper * 0.15);
        ctx.strokeStyle = inkColor;
        ctx.lineWidth = Math.max(0.55, profile.strokeThickness * 0.5);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(exitX, exitY);
        ctx.quadraticCurveTo(
          exitX + flickLen * 0.55,
          exitY + 0.5,
          exitX + flickLen,
          exitY - (2.2 + termTaper * 1.6)
        );
        ctx.stroke();
        ctx.restore();
      }

      prevAnchor =
        /[a-zA-Z]/.test(ch) && !isNumberUnit
          ? { ch, exitX, exitY, alpha }
          : null;

      // Slightly tighter spacing inside numerals/annotations, organic kerning inside words
      const kerningJitter =
        (charRand() - 0.5) * (isNumberUnit ? 0.95 : 1.48) * mess;
      const charTracking = tm.isSub || tm.isSup ? tracking * 0.35 : tracking;
      const tailPad = distFromEnd === 0 && tok.kind === "word" ? termTaper * 0.9 : 0;

      cursorX =
        drawX +
        Math.max(
          2,
          chWidth +
            charTracking +
            wordSpacingPulse -
            ligatureTighten * 0.5 +
            kerningJitter +
            tailPad
        );
      globalCharIdx++;
    }

    // Slight natural pause gap if this token was followed by punctuation inside a formula/word cluster
    if (tokIdx < tokens.length - 1 && tokens[tokIdx + 1].kind === "arrow") {
      cursorX += 2.5;
    }
  }

  ctx.restore();
  return cursorX - startX;
}

function drawRoughLine(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  dashed = false,
  wobble = 1.6
) {
  const rand = mulberry32(seed);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(2, Math.round(dist / 26));

  ctx.save();
  if (dashed) {
    ctx.setLineDash([8, 6]);
  }
  ctx.beginPath();
  ctx.moveTo(x1 + (rand() - 0.5) * wobble, y1 + (rand() - 0.5) * wobble);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = x1 + dx * t + (i < steps ? (rand() - 0.5) * wobble * 1.4 : 0);
    const py = y1 + dy * t + (i < steps ? (rand() - 0.5) * wobble * 1.4 : 0);
    const cx =
      x1 + dx * (t - 0.5 / steps) + (rand() - 0.5) * wobble * 1.2;
    const cy =
      y1 + dy * (t - 0.5 / steps) + (rand() - 0.5) * wobble * 1.2;
    ctx.quadraticCurveTo(cx, cy, px, py);
  }
  ctx.stroke();

  if (!dashed && dist > 18) {
    ctx.globalAlpha *= 0.4;
    ctx.lineWidth = Math.max(1, ctx.lineWidth * 0.72);
    ctx.beginPath();
    ctx.moveTo(x1 + (rand() - 0.5) * wobble * 1.2, y1 + (rand() - 0.5) * wobble * 1.2);
    ctx.quadraticCurveTo(
      (x1 + x2) / 2 + (rand() - 0.5) * wobble * 2,
      (y1 + y2) / 2 + (rand() - 0.5) * wobble * 2,
      x2 + (rand() - 0.5) * wobble,
      y2 + (rand() - 0.5) * wobble
    );
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Renders the exact sketchy double-pass SVG paths & hand-lettered labels onto Canvas
 * so PNG / multi-page PDF exports match the SVG preview pixel-for-pixel.
 */
export function drawRoughDiagramOnCanvas(
  ctx: CanvasRenderingContext2D,
  diagram: DiagramSpec,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  profile: HandwritingProfile,
  seedKey: string
) {
  const built = buildSketchySvgDiagram(
    diagram,
    boxX,
    boxY,
    boxW,
    boxH,
    profile,
    seedKey
  );

  // Draw sketchy double-pass vector paths via Path2D
  for (const s of built.strokes) {
    ctx.save();
    ctx.strokeStyle = s.stroke;
    ctx.lineWidth = s.strokeWidth;
    ctx.globalAlpha = s.opacity;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (s.dashed) {
      ctx.setLineDash([8, 6]);
    }
    const p = new Path2D(s.d);
    ctx.stroke(p);
    ctx.restore();
  }

  // Draw hand-lettered label runs with calibrated handwriting slant & per-char jitter
  const drawRun = (run: typeof built.titleRun) => {
    const skewX = -Math.tan((run.slantDeg * Math.PI) / 180);
    ctx.save();
    ctx.font = `${run.fontSize}px ${run.fontFamily}`;
    ctx.fillStyle = run.color;
    for (const g of run.glyphs) {
      ctx.save();
      ctx.globalAlpha = g.opacity;
      ctx.translate(g.x, g.y);
      ctx.transform(1, 0, skewX, 1, 0, 0);
      ctx.rotate((g.rotate * Math.PI) / 180);
      ctx.fillText(g.char, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  };

  drawRun(built.titleRun);
  built.labels.forEach(drawRun);
  if (built.captionRun) {
    drawRun(built.captionRun);
  }
}

export interface RenderedTableItem {
  kind: "table";
  table: TableSpec;
  colWidths: number[];
  headerLines: string[][];
  headerHeight: number;
  rows: Array<{ cellLines: string[][]; height: number }>;
  showTitle: boolean;
  showCaption: boolean;
  y: number;
  height: number;
  blockId: string;
  chunkIdx: number;
}

export type RenderedItem =
  | {
      kind: "line";
      text: string;
      isHeading: boolean;
      isBullet: boolean;
      indentPx: number;
      y: number;
      blockId: string;
      lineIdx: number;
      isFirstLineOfHeading?: boolean;
    }
  | {
      kind: "diagram";
      diagram: DiagramSpec;
      y: number;
      height: number;
      blockId: string;
    }
  | RenderedTableItem;

export interface PaginatedPage {
  pageNumber: number;
  items: RenderedItem[];
}

export function parsePipeTextToTableSpec(text: string): TableSpec {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^\|?[\s:-]+\|?$/.test(l));

  if (lines.length === 0) {
    return {
      headers: ["Column 1", "Column 2"],
      rows: [["Item A", "Value 1"]],
    };
  }

  const splitRow = (line: string): string[] => {
    if (line.includes("|")) {
      return line
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim());
    }
    if (line.includes("\t")) {
      return line.split("\t").map((c) => c.trim());
    }
    if (/\s{2,}/.test(line)) {
      return line.split(/\s{2,}/).map((c) => c.trim());
    }
    if (line.includes(":")) {
      const idx = line.indexOf(":");
      return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
    }
    return [line];
  };

  const parsedRows = lines.map(splitRow).filter((r) => r.some(Boolean));
  const maxCols = Math.max(
    2,
    Math.min(10, parsedRows.reduce((m, r) => Math.max(m, r.length), 0))
  );

  const padRow = (r: string[]) => {
    if (r.length <= maxCols) {
      const copy = [...r];
      while (copy.length < maxCols) copy.push("");
      return copy;
    }
    const copy = r.slice(0, maxCols - 1);
    copy.push(r.slice(maxCols - 1).join(" · "));
    return copy;
  };

  const rawHeaders = parsedRows[0] || ["Item", "Details"];
  const headers = padRow(
    rawHeaders.map((h, i) => h || `Col ${i + 1}`)
  );
  const rows =
    parsedRows.length > 1
      ? parsedRows.slice(1).map(padRow)
      : [padRow(["", ""])];

  return { headers, rows };
}

function splitLongWordToFit(
  ctx: CanvasRenderingContext2D,
  word: string,
  availWidth: number,
  profile: HandwritingProfile,
  isHeading: boolean,
  baseSizePx: number
): string[] {
  const parts: string[] = [];
  let buf = "";
  for (const ch of word) {
    const candidate = buf + ch;
    if (
      buf.length > 0 &&
      measureHandwrittenString(ctx, candidate, profile, baseSizePx, isHeading) >
        availWidth
    ) {
      parts.push(buf);
      buf = ch;
    } else {
      buf = candidate;
    }
  }
  if (buf) parts.push(buf);
  return parts.length > 0 ? parts : [word];
}

function wrapTextToLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  profile: HandwritingProfile,
  isHeading: boolean,
  baseSizePx: number,
  breakLongWords = false
): Array<{ line: string; isBullet: boolean; indent: number }> {
  const rawParagraphs = text.split("\n");
  const result: Array<{ line: string; isBullet: boolean; indent: number }> = [];

  for (const rawPara of rawParagraphs) {
    const trimmed = rawPara.trim();
    if (!trimmed) continue;

    const isBullet = /^[•\-*]/.test(trimmed);
    const indent = isBullet ? 26 : 0;
    const availWidth = Math.max(36, maxWidth - indent);
    const rawWords = trimmed.split(/\s+/);
    const words: string[] = [];
    for (const rw of rawWords) {
      if (
        breakLongWords &&
        rw.length > 4 &&
        measureHandwrittenString(ctx, rw, profile, baseSizePx, isHeading) >
          availWidth
      ) {
        words.push(
          ...splitLongWordToFit(
            ctx,
            rw,
            availWidth,
            profile,
            isHeading,
            baseSizePx
          )
        );
      } else {
        words.push(rw);
      }
    }

    let current = "";
    let isFirstLineInPara = true;

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      const w = measureHandwrittenString(
        ctx,
        candidate,
        profile,
        baseSizePx,
        isHeading
      );
      if (w > availWidth && current) {
        result.push({ line: current, isBullet: isBullet && isFirstLineInPara, indent });
        isFirstLineInPara = false;
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) {
      result.push({ line: current, isBullet: isBullet && isFirstLineInPara, indent });
    }
  }

  return result;
}

interface MeasuredTableData {
  table: TableSpec;
  colWidths: number[];
  headerLines: string[][];
  headerHeight: number;
  rows: Array<{ cellLines: string[][]; height: number }>;
  cellLineH: number;
}

function measureTableLayout(
  ctx: CanvasRenderingContext2D,
  rawTable: TableSpec,
  maxWidth: number,
  profile: HandwritingProfile,
  cellFontSize: number,
  headerFontSize: number,
  lineHeight: number
): MeasuredTableData {
  const baseHeaders =
    rawTable.headers && rawTable.headers.length > 0
      ? rawTable.headers
      : ["Column 1", "Column 2"];
  const maxRowCols = (rawTable.rows || []).reduce(
    (m, r) => Math.max(m, Array.isArray(r) ? r.length : 0),
    0
  );
  const colCount = Math.max(baseHeaders.length, maxRowCols, 2);
  const safeHeaders = [...baseHeaders];
  while (safeHeaders.length < colCount) {
    safeHeaders.push(`Col ${safeHeaders.length + 1}`);
  }
  const safeRows = (rawTable.rows || []).map((row) => {
    const copy = Array.isArray(row) ? [...row] : [];
    while (copy.length < colCount) copy.push("");
    return copy;
  });

  // Compute proportional column widths based on text content length
  const weights = safeHeaders.map((h, colIdx) => {
    let maxChars = Math.max(4, h.length * 1.15);
    for (const row of safeRows) {
      maxChars = Math.max(maxChars, (row[colIdx] || "").length);
    }
    return Math.min(48, Math.max(5, Math.sqrt(maxChars) * 4.5));
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || colCount;
  const minColW = Math.min(110, Math.floor((maxWidth / Math.max(2, colCount)) * 0.6));
  let colWidths = weights.map((w) =>
    Math.max(minColW, Math.floor((w / totalWeight) * maxWidth))
  );
  const currentSum = colWidths.reduce((a, b) => a + b, 0);
  if (currentSum !== maxWidth && colWidths.length > 0) {
    const scaleFactor = maxWidth / currentSum;
    colWidths = colWidths.map((cw) => Math.max(44, Math.floor(cw * scaleFactor)));
    const adjustedSum = colWidths.reduce((a, b) => a + b, 0);
    colWidths[colWidths.length - 1] += maxWidth - adjustedSum;
  }

  const cellPadX = 14;
  const cellLineH = Math.max(26, Math.round(lineHeight * 0.78));
  const rowPadY = 12;

  const headerLines = safeHeaders.map((h, ci) => {
    const wrapped = wrapTextToLines(
      ctx,
      h || " ",
      Math.max(36, colWidths[ci] - cellPadX * 2),
      profile,
      true,
      headerFontSize,
      true
    );
    return wrapped.length > 0 ? wrapped.map((w) => w.line) : [" "];
  });
  const maxHeaderLineCount = Math.max(
    1,
    ...headerLines.map((lines) => lines.length)
  );
  const headerHeight = maxHeaderLineCount * cellLineH + rowPadY + 4;

  const measuredRows = safeRows.map((row) => {
    const cellLines = row.map((cell, ci) => {
      if (!cell || !cell.trim()) return [""];
      const wrapped = wrapTextToLines(
        ctx,
        cell,
        Math.max(36, colWidths[ci] - cellPadX * 2),
        profile,
        false,
        cellFontSize,
        true
      );
      return wrapped.length > 0 ? wrapped.map((w) => w.line) : [""];
    });
    const maxLineCount = Math.max(1, ...cellLines.map((lines) => lines.length));
    const height = maxLineCount * cellLineH + rowPadY;
    return { cellLines, height };
  });

  return {
    table: {
      ...rawTable,
      headers: safeHeaders,
      rows: safeRows,
    },
    colWidths,
    headerLines,
    headerHeight,
    rows: measuredRows,
    cellLineH,
  };
}

export function drawHandwrittenTableOnCanvas(
  ctx: CanvasRenderingContext2D,
  item: RenderedTableItem,
  leftMargin: number,
  profile: HandwritingProfile,
  bodySize: number,
  headingSize: number,
  lineHeight: number,
  seedKey: string
) {
  const cellFontSize = Math.round(bodySize * 0.87);
  const headerFontSize = Math.round(headingSize * 0.85);
  const cellLineH = Math.max(26, Math.round(lineHeight * 0.78));
  const bodyInk = resolveBodyInkHex(profile);
  const tableWidth = item.colWidths.reduce((a, b) => a + b, 0);
  const baseSeed = hashString(`${seedKey}-tbl-${item.chunkIdx}`);

  let curY = item.y;

  // Optional Table Title in Black Pen above grid
  if (item.showTitle && item.table.title) {
    const titleBaseline = curY + Math.round(lineHeight * 0.65);
    const titleW = drawHandwrittenTextLine(
      ctx,
      item.table.title,
      leftMargin + 2,
      titleBaseline,
      profile,
      {
        isHeading: true,
        baseSizePx: Math.round(headingSize * 0.94),
        color: HEADING_INK_HEX,
        seedStr: `${seedKey}-title-${item.chunkIdx}`,
      }
    );
    if (profile.headingUnderline !== "none") {
      ctx.save();
      ctx.strokeStyle = HEADING_INK_HEX;
      ctx.lineWidth = Math.max(1.3, profile.strokeThickness * 1.2);
      drawRoughLine(
        ctx,
        leftMargin,
        titleBaseline + 5,
        leftMargin + Math.min(tableWidth, titleW + 8),
        titleBaseline + 5,
        baseSeed + 11,
        false,
        0.9
      );
      ctx.restore();
    }
    curY += Math.round(lineHeight * 0.95);
  }

  const gridTop = curY;
  const totalGridH =
    item.headerHeight + item.rows.reduce((sum, r) => sum + r.height, 0);
  const gridBottom = gridTop + totalGridH;
  const gridRight = leftMargin + tableWidth;

  // Draw outer & internal rough hand-ruled Black-Pen borders
  ctx.save();
  ctx.strokeStyle = HEADING_INK_HEX;
  ctx.lineWidth = Math.max(1.4, profile.strokeThickness * 1.32);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Top & Bottom outer lines
  drawRoughLine(ctx, leftMargin - 3, gridTop, gridRight + 3, gridTop, baseSeed + 21, false, 1.35);
  drawRoughLine(ctx, leftMargin - 2, gridBottom, gridRight + 2, gridBottom, baseSeed + 22, false, 1.35);

  // Header bottom double hand-drawn divider
  const headerBottomY = gridTop + item.headerHeight;
  drawRoughLine(ctx, leftMargin - 2, headerBottomY, gridRight + 2, headerBottomY, baseSeed + 23, false, 1.2);
  drawRoughLine(
    ctx,
    leftMargin,
    headerBottomY + 3.5,
    gridRight,
    headerBottomY + 3.5,
    baseSeed + 24,
    false,
    0.95
  );

  // Horizontal row dividers
  ctx.lineWidth = Math.max(1.05, profile.strokeThickness * 0.95);
  ctx.globalAlpha = 0.78;
  let rowDividerY = headerBottomY;
  for (let ri = 0; ri < item.rows.length - 1; ri++) {
    rowDividerY += item.rows[ri].height;
    drawRoughLine(
      ctx,
      leftMargin,
      rowDividerY,
      gridRight,
      rowDividerY,
      baseSeed + 100 + ri,
      false,
      1.1
    );
  }

  // Vertical column lines (outer left, inner dividers, outer right)
  let colX = leftMargin;
  ctx.globalAlpha = 0.92;
  ctx.lineWidth = Math.max(1.35, profile.strokeThickness * 1.25);
  drawRoughLine(ctx, colX, gridTop - 3, colX, gridBottom + 3, baseSeed + 31, false, 1.25);

  for (let ci = 0; ci < item.colWidths.length; ci++) {
    colX += item.colWidths[ci];
    const isRightOuter = ci === item.colWidths.length - 1;
    ctx.globalAlpha = isRightOuter ? 0.92 : 0.78;
    ctx.lineWidth = isRightOuter
      ? Math.max(1.35, profile.strokeThickness * 1.25)
      : Math.max(1.05, profile.strokeThickness * 0.95);
    drawRoughLine(
      ctx,
      colX,
      gridTop - (isRightOuter ? 3 : 1),
      colX,
      gridBottom + (isRightOuter ? 3 : 1),
      baseSeed + 40 + ci,
      false,
      1.15
    );
  }
  ctx.restore();

  // Render Header Cells in Black Pen
  let cellX = leftMargin;
  for (let ci = 0; ci < item.headerLines.length; ci++) {
    const lines = item.headerLines[ci];
    lines.forEach((lineTxt, li) => {
      const ly = gridTop + 8 + (li + 0.82) * cellLineH;
      drawHandwrittenTextLine(ctx, lineTxt, cellX + 12, ly, profile, {
        isHeading: true,
        baseSizePx: headerFontSize,
        color: HEADING_INK_HEX,
        seedStr: `${seedKey}-th-${item.chunkIdx}-${ci}-${li}`,
      });
    });
    cellX += item.colWidths[ci];
  }

  // Render Data Rows in Blue Pen (user's calibrated body pen)
  let rowTopY = headerBottomY + 2;
  item.rows.forEach((rowObj, ri) => {
    let rx = leftMargin;
    rowObj.cellLines.forEach((lines, ci) => {
      lines.forEach((lineTxt, li) => {
        if (!lineTxt.trim()) return;
        const ly = rowTopY + 6 + (li + 0.82) * cellLineH;
        drawHandwrittenTextLine(ctx, lineTxt, rx + 12, ly, profile, {
          isHeading: false,
          baseSizePx: cellFontSize,
          color: bodyInk,
          seedStr: `${seedKey}-td-${item.chunkIdx}-${ri}-${ci}-${li}`,
        });
      });
      rx += item.colWidths[ci];
    });
    rowTopY += rowObj.height;
  });

  if (item.showCaption && item.table.caption) {
    drawHandwrittenTextLine(
      ctx,
      item.table.caption,
      leftMargin + 4,
      gridBottom + Math.round(lineHeight * 0.65),
      profile,
      {
        isHeading: false,
        baseSizePx: Math.round(bodySize * 0.82),
        color: bodyInk,
        seedStr: `${seedKey}-cap-${item.chunkIdx}`,
      }
    );
  }
}

export function renderTablePreviewCanvas(
  canvas: HTMLCanvasElement,
  table: TableSpec,
  profile: HandwritingProfile,
  seedKey: string
) {
  const width = 820;
  const ctx0 = canvas.getContext("2d");
  if (!ctx0) return;

  const lineH = 38;
  const bodySize = 24;
  const headingSize = 26;
  const marginX = 28;
  const maxWidth = width - marginX * 2;

  const measured = measureTableLayout(
    ctx0,
    table,
    maxWidth,
    profile,
    Math.round(bodySize * 0.87),
    Math.round(headingSize * 0.85),
    lineH
  );

  const titleH = table.title ? Math.round(lineH * 0.95) : 0;
  const capH = table.caption ? Math.round(lineH * 0.85) : 0;
  const totalRowsH = measured.rows.reduce((s, r) => s + r.height, 0);
  const height = Math.max(
    180,
    Math.min(6000, 36 + titleH + measured.headerHeight + totalRowsH + capH + 24)
  );

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#fcfaf2";
  ctx.fillRect(0, 0, width, height);

  const grain = getPaperGrainPattern(ctx);
  if (grain) {
    ctx.save();
    ctx.fillStyle = grain;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  ctx.strokeStyle = "#d5e4f5";
  ctx.lineWidth = 1;
  for (let y = 38; y < height - 10; y += lineH) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  const inkCanvas = document.createElement("canvas");
  inkCanvas.width = width;
  inkCanvas.height = height;
  const inkCtx = inkCanvas.getContext("2d") || ctx;

  const tableItem: RenderedTableItem = {
    kind: "table",
    table: measured.table,
    colWidths: measured.colWidths,
    headerLines: measured.headerLines,
    headerHeight: measured.headerHeight,
    rows: measured.rows,
    showTitle: Boolean(table.title),
    showCaption: Boolean(table.caption),
    y: 22,
    height: height - 36,
    blockId: seedKey,
    chunkIdx: 0,
  };

  drawHandwrittenTableOnCanvas(
    inkCtx,
    tableItem,
    marginX,
    profile,
    bodySize,
    headingSize,
    lineH,
    seedKey
  );

  if (inkCanvas !== canvas && inkCtx !== ctx) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.95;
    ctx.drawImage(inkCanvas, 0, 0);
    ctx.restore();
  }
}

export function getFontScaleForGeometry(
  template: PaperTemplateId,
  geom: PageGeometry,
  hasGridOverride = false
): number {
  if (template !== "custom-photo" && !hasGridOverride) return 1;
  return Math.min(1.22, Math.max(0.72, geom.lineHeight / 47));
}

export function paginateBlocks(
  blocks: NoteBlock[],
  profile: HandwritingProfile,
  template: PaperTemplateId,
  customPaper?: CustomPaperConfig,
  gridOverride?: PaperGridOverride
): PaginatedPage[] {
  const measureCanvas = document.createElement("canvas");
  measureCanvas.width = PAGE_WIDTH;
  measureCanvas.height = 100;
  const ctx = measureCanvas.getContext("2d");
  if (!ctx) return [{ pageNumber: 1, items: [] }];

  const geom = getPageGeometry(template, customPaper, gridOverride);
  const scale = getFontScaleForGeometry(
    template,
    geom,
    Boolean(gridOverride && template !== "custom-photo")
  );
  const headingSize = Math.round(31 * scale);
  const bodySize = Math.round(29 * scale);
  const maxWidth = Math.max(240, PAGE_WIDTH - geom.leftMargin - geom.rightMargin);
  const pages: PaginatedPage[] = [{ pageNumber: 1, items: [] }];

  let currentPageIdx = 0;
  let cursorY = geom.topMargin;

  const ensureSpace = (neededHeight: number) => {
    if (cursorY + neededHeight > PAGE_HEIGHT - geom.bottomMargin) {
      currentPageIdx++;
      pages.push({ pageNumber: currentPageIdx + 1, items: [] });
      cursorY = geom.topMargin;
    }
  };

  for (const block of blocks) {
    if (block.type === "heading") {
      if (cursorY > geom.topMargin + 4) {
        cursorY += geom.lineHeight * 0.5;
        const lineStep = Math.ceil(
          (cursorY - geom.topMargin) / geom.lineHeight
        );
        cursorY = geom.topMargin + lineStep * geom.lineHeight;
      }

      const wrapped = wrapTextToLines(
        ctx,
        block.content,
        maxWidth,
        profile,
        true,
        headingSize
      );
      ensureSpace(wrapped.length * geom.lineHeight);

      wrapped.forEach((entry, idx) => {
        pages[currentPageIdx].items.push({
          kind: "line",
          text: entry.line,
          isHeading: true,
          isBullet: false,
          indentPx: 0,
          y: cursorY,
          blockId: block.id,
          lineIdx: idx,
          isFirstLineOfHeading: idx === 0,
        });
        cursorY += geom.lineHeight;
      });
    } else if (block.type === "table") {
      const tableSpec =
        block.table && block.table.headers.length > 0
          ? block.table
          : parsePipeTextToTableSpec(block.content);

      const measured = measureTableLayout(
        ctx,
        tableSpec,
        maxWidth,
        profile,
        Math.round(bodySize * 0.87),
        Math.round(headingSize * 0.85),
        geom.lineHeight
      );

      const titleH = measured.table.title ? Math.round(geom.lineHeight * 0.95) : 0;
      const capH = measured.table.caption ? Math.round(geom.lineHeight * 0.85) : 0;

      if (cursorY > geom.topMargin + 4) {
        cursorY += geom.lineHeight * 0.35;
      }

      // Split tall tables (and ultra-tall single rows) cleanly across notebook pages
      const expandedRows: Array<{ cellLines: string[][]; height: number }> = [];
      const maxSingleChunkBodyH = Math.max(
        measured.cellLineH * 3,
        PAGE_HEIGHT - geom.topMargin - geom.bottomMargin - measured.headerHeight - capH - 32
      );
      const maxLinesPerSlice = Math.max(
        2,
        Math.floor((maxSingleChunkBodyH - 12) / measured.cellLineH)
      );
      for (const r of measured.rows) {
        const maxCellLines = Math.max(1, ...r.cellLines.map((cl) => cl.length));
        if (r.height <= maxSingleChunkBodyH || maxCellLines <= maxLinesPerSlice) {
          expandedRows.push(r);
        } else {
          for (let start = 0; start < maxCellLines; start += maxLinesPerSlice) {
            const sliceCellLines = r.cellLines.map((cl) => {
              const part = cl.slice(start, start + maxLinesPerSlice);
              return part.length > 0 ? part : [""];
            });
            const sliceLineCount = Math.max(
              1,
              ...sliceCellLines.map((cl) => cl.length)
            );
            expandedRows.push({
              cellLines: sliceCellLines,
              height: sliceLineCount * measured.cellLineH + 12,
            });
          }
        }
      }

      let rowCursor = 0;
      let chunkIdx = 0;
      const totalRows = expandedRows.length;

      do {
        const showTitle = chunkIdx === 0 && Boolean(measured.table.title);
        const curRowH = expandedRows[rowCursor]?.height || geom.lineHeight;
        const nextRowIsFinal = rowCursor >= totalRows - 1;
        const minNeeded =
          (showTitle ? titleH : 0) +
          measured.headerHeight +
          curRowH +
          (nextRowIsFinal ? capH : 0) +
          12;
        ensureSpace(minNeeded);

        const availableH = PAGE_HEIGHT - geom.bottomMargin - cursorY;
        let usedH = (showTitle ? titleH : 0) + measured.headerHeight;
        const chunkRows: Array<{ cellLines: string[][]; height: number }> = [];

        while (rowCursor < totalRows) {
          const nextRow = expandedRows[rowCursor];
          const isLastRowOverall = rowCursor === totalRows - 1;
          const extraCap =
            isLastRowOverall && measured.table.caption ? capH : 0;
          if (
            chunkRows.length > 0 &&
            usedH + nextRow.height + extraCap > availableH
          ) {
            break;
          }
          chunkRows.push(nextRow);
          usedH += nextRow.height;
          rowCursor++;
        }

        const isFinalChunk = rowCursor >= totalRows;
        const showCaption = isFinalChunk && Boolean(measured.table.caption);
        const totalChunkH = usedH + (showCaption ? capH : 0);

        pages[currentPageIdx].items.push({
          kind: "table",
          table: measured.table,
          colWidths: measured.colWidths,
          headerLines: measured.headerLines,
          headerHeight: measured.headerHeight,
          rows: chunkRows,
          showTitle,
          showCaption,
          y: cursorY,
          height: totalChunkH,
          blockId: block.id,
          chunkIdx,
        });

        cursorY += totalChunkH + geom.lineHeight * 0.4;
        const step = Math.ceil((cursorY - geom.topMargin) / geom.lineHeight);
        cursorY = geom.topMargin + step * geom.lineHeight;
        chunkIdx++;
      } while (rowCursor < totalRows);
    } else if (block.type === "diagram") {
      const diagram: DiagramSpec = block.diagram || {
        title: "Concept Sketch",
        caption: block.content.slice(0, 72),
        elements: [
          { kind: "box", x: 14, y: 18, w: 28, h: 16, label: "Input", color: "black" },
          { kind: "arrow", x: 42, y: 26, x2: 58, y2: 26, label: "Process", color: "blue" },
          { kind: "box", x: 58, y: 18, w: 28, h: 16, label: "Outcome", color: "black" },
        ],
      };

      const linesHigh = 8;
      const diagHeight = linesHigh * geom.lineHeight;
      ensureSpace(diagHeight);

      const boxTop = cursorY - geom.lineHeight * 0.72;
      pages[currentPageIdx].items.push({
        kind: "diagram",
        diagram,
        y: boxTop,
        height: diagHeight - 8,
        blockId: block.id,
      });

      cursorY += diagHeight;
    } else {
      const wrapped = wrapTextToLines(
        ctx,
        block.content,
        maxWidth,
        profile,
        false,
        bodySize
      );
      for (let idx = 0; idx < wrapped.length; idx++) {
        ensureSpace(geom.lineHeight * 0.3);
        const entry = wrapped[idx];
        pages[currentPageIdx].items.push({
          kind: "line",
          text: entry.line,
          isHeading: false,
          isBullet: entry.isBullet,
          indentPx: entry.indent,
          y: cursorY,
          blockId: block.id,
          lineIdx: idx,
        });
        cursorY += geom.lineHeight;
      }
      const step = Math.ceil((cursorY - geom.topMargin + 8) / geom.lineHeight);
      cursorY = geom.topMargin + step * geom.lineHeight;
    }
  }

  return pages;
}

export function renderPaginatedPageToCanvas(
  canvas: HTMLCanvasElement,
  page: PaginatedPage,
  totalPages: number,
  profile: HandwritingProfile,
  options: PaperRenderOptions,
  docTitle?: string,
  skipDiagrams = false
) {
  canvas.width = PAGE_WIDTH;
  canvas.height = PAGE_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  drawPaperBackground(ctx, options, page.pageNumber, totalPages, docTitle);
  const geom = getPageGeometry(
    options.template,
    options.customPaper,
    options.gridOverride
  );
  const scale = getFontScaleForGeometry(
    options.template,
    geom,
    Boolean(options.gridOverride && options.template !== "custom-photo")
  );
  const headingSize = Math.round(31 * scale);
  const bodySize = Math.round(29 * scale);
  const maxWidth = Math.max(240, PAGE_WIDTH - geom.leftMargin - geom.rightMargin);

  const isCustomPhoto =
    options.template === "custom-photo" && Boolean(options.customPaper);

  // Render ink onto a transparent ink layer, apply subtle paper-tooth grain absorption,
  // and composite with `multiply` so ruled lines, shadows, and paper fibers stay alive
  // underneath real ballpoint/gel strokes across all templates and custom photos.
  let targetCtx: CanvasRenderingContext2D = ctx;
  let inkLayerCanvas: HTMLCanvasElement | null = null;
  if (isCustomPhoto || options.paperGrain) {
    inkLayerCanvas = document.createElement("canvas");
    inkLayerCanvas.width = PAGE_WIDTH;
    inkLayerCanvas.height = PAGE_HEIGHT;
    const inkCtx = inkLayerCanvas.getContext("2d");
    if (inkCtx) {
      targetCtx = inkCtx;
    }
  }

  for (const item of page.items) {
    if (item.kind === "line") {
      const lineRand = mulberry32(
        hashString(`${item.blockId}-${item.lineIdx}-${page.pageNumber}`)
      );
      const marginDrift = (lineRand() - 0.5) * 6.5 * profile.messiness;
      const baselineY = item.y - Math.round(7 * scale);
      const startX = geom.leftMargin + item.indentPx + marginDrift;
      const drawnWidth = drawHandwrittenTextLine(
        targetCtx,
        item.text,
        startX,
        baselineY,
        profile,
        {
          isHeading: item.isHeading,
          baseSizePx: item.isHeading ? headingSize : bodySize,
          seedStr: `${item.blockId}-${item.lineIdx}-${page.pageNumber}`,
        }
      );

      if (item.isHeading && profile.headingUnderline !== "none") {
        targetCtx.save();
        targetCtx.strokeStyle = HEADING_INK_HEX;
        targetCtx.lineWidth = Math.max(1.5, profile.strokeThickness * 1.4);
        targetCtx.lineCap = "round";
        const uY = baselineY + 6;
        drawRoughLine(
          targetCtx,
          startX - 2,
          uY,
          startX + drawnWidth + 6,
          uY,
          hashString(item.blockId + "-ul1"),
          false,
          1.1
        );
        if (profile.headingUnderline === "double") {
          drawRoughLine(
            targetCtx,
            startX,
            uY + 5,
            startX + drawnWidth + 3,
            uY + 5,
            hashString(item.blockId + "-ul2"),
            false,
            1.0
          );
        }
        targetCtx.restore();
      }
    } else if (item.kind === "table") {
      drawHandwrittenTableOnCanvas(
        targetCtx,
        item,
        geom.leftMargin,
        profile,
        bodySize,
        headingSize,
        geom.lineHeight,
        `${item.blockId}-p${page.pageNumber}`
      );
    } else if (item.kind === "diagram" && !skipDiagrams) {
      drawRoughDiagramOnCanvas(
        targetCtx,
        item.diagram,
        geom.leftMargin,
        item.y,
        maxWidth,
        item.height,
        profile,
        `${item.blockId}-p${page.pageNumber}`
      );
    }
  }

  if (inkLayerCanvas) {
    // Paper-tooth ink grain modulation scaled by inkPressureVariation
    const inkCtx = inkLayerCanvas.getContext("2d");
    const pressureMod = profile.inkPressureVariation ?? 0.48;
    if (inkCtx) {
      const grain = getPaperGrainPattern(inkCtx);
      if (grain) {
        inkCtx.save();
        inkCtx.globalCompositeOperation = "destination-out";
        inkCtx.globalAlpha = isCustomPhoto
          ? 0.06 + pressureMod * 0.05
          : 0.04 + pressureMod * 0.04;
        inkCtx.fillStyle = grain;
        inkCtx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
        inkCtx.restore();
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = isCustomPhoto ? 0.94 : 0.96;
    ctx.drawImage(inkLayerCanvas, 0, 0);
    ctx.restore();
  }
}

export function renderCalibrationPreviewCanvas(
  canvas: HTMLCanvasElement,
  profile: HandwritingProfile
) {
  const width = 820;
  const height = 340;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#fcfaf2";
  ctx.fillRect(0, 0, width, height);

  const paperGrain = getPaperGrainPattern(ctx);
  if (paperGrain) {
    ctx.save();
    ctx.fillStyle = paperGrain;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  ctx.strokeStyle = "#c6daf0";
  ctx.lineWidth = 1.15;
  const lineH = 44;
  for (let y = 58; y < height - 16; y += lineH) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.strokeStyle = "#e38c8c";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(74, 0);
  ctx.lineTo(74, height);
  ctx.stroke();

  const inkCanvas = document.createElement("canvas");
  inkCanvas.width = width;
  inkCanvas.height = height;
  const inkCtx = inkCanvas.getContext("2d") || ctx;

  const headingW = drawHandwrittenTextLine(
    inkCtx,
    "Sample Heading: Ink Calibration",
    92,
    51,
    profile,
    {
      isHeading: true,
      baseSizePx: 28,
      seedStr: "cal-head",
    }
  );

  if (profile.headingUnderline !== "none") {
    inkCtx.save();
    inkCtx.strokeStyle = HEADING_INK_HEX;
    inkCtx.lineWidth = Math.max(1.3, profile.strokeThickness * 1.25);
    drawRoughLine(inkCtx, 90, 56, 94 + headingW, 56, 991, false, 0.9);
    if (profile.headingUnderline === "double") {
      drawRoughLine(inkCtx, 92, 60, 92 + headingW, 60, 992, false, 0.9);
    }
    inkCtx.restore();
  }

  const lines = [
    "• The quick brown fox jumps over the lazy dog 0123456789",
    "• Every repeated word & alphabet shifts cleanly: quick fox -> quick note",
    "• Formulas & Notes: C6H12O6 + 6 O2 -> 6 CO2 + ~30-32 ATP (Fig. 1)",
    "• Match any A-Z stroke habit, end-of-word taper & nib pressure.",
  ];

  lines.forEach((line, i) => {
    const lineJitterX = Math.sin(i * 2.3) * 2.5 * profile.messiness;
    drawHandwrittenTextLine(inkCtx, line, 92 + lineJitterX, 95 + i * lineH, profile, {
      isHeading: false,
      baseSizePx: 26,
      seedStr: `cal-body-${i}`,
    });
  });

  if (inkCanvas !== canvas && inkCtx !== ctx) {
    const inkGrain = getPaperGrainPattern(inkCtx);
    const pressureMod = profile.inkPressureVariation ?? 0.48;
    if (inkGrain) {
      inkCtx.save();
      inkCtx.globalCompositeOperation = "destination-out";
      inkCtx.globalAlpha = 0.04 + pressureMod * 0.04;
      inkCtx.fillStyle = inkGrain;
      inkCtx.fillRect(0, 0, width, height);
      inkCtx.restore();
    }
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.96;
    ctx.drawImage(inkCanvas, 0, 0);
    ctx.restore();
  }
}

export function generateCalibrationSheetDataUrl(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 920;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 44, canvas.width - 96, canvas.height - 88);

  ctx.fillStyle = "#0f172a";
  ctx.font = "700 28px 'Plus Jakarta Sans', sans-serif";
  ctx.fillText("InkClone Notes — Handwriting Calibration Template", 84, 102);

  ctx.fillStyle = "#475569";
  ctx.font = "400 17px 'Plus Jakarta Sans', sans-serif";
  ctx.fillText(
    "Write each prompt naturally using your preferred pen on the ruled lines below, then take a photo or scan.",
    84,
    134
  );

  const sections = [
    {
      label: "1. Pangram & Numerals (Write inside the box):",
      prompt: "The quick brown fox jumps over the lazy dog 0123456789",
      y: 174,
      rows: 2,
    },
    {
      label: "2. Common Letter Pairs & Punctuation:",
      prompt: "th   ch   ing   tion   qu   st   er   ly     . , ! ? ; : ( ) — + = ->",
      y: 394,
      rows: 2,
    },
    {
      label: "3. Natural Note Sentence (Write two lines from any study topic):",
      prompt: "Tip: Write at your normal lecture speed so slant and spacing match.",
      y: 614,
      rows: 3,
    },
  ];

  sections.forEach((sec) => {
    ctx.fillStyle = "#1e293b";
    ctx.font = "600 18px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(sec.label, 84, sec.y);

    ctx.fillStyle = "#475569";
    ctx.font = "500 16px 'JetBrains Mono', monospace";
    ctx.fillText(sec.prompt, 84, sec.y + 28);

    const boxTop = sec.y + 42;
    const boxH = sec.rows * 56 + 18;
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(84, boxTop, canvas.width - 168, boxH);

    ctx.strokeStyle = "#dbeafe";
    ctx.lineWidth = 1.2;
    for (let r = 1; r <= sec.rows; r++) {
      const ly = boxTop + r * 56;
      ctx.beginPath();
      ctx.moveTo(96, ly);
      ctx.lineTo(canvas.width - 96, ly);
      ctx.stroke();
    }
  });

  return canvas.toDataURL("image/png");
}
