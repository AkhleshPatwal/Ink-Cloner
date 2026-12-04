import type {
  DiagramElement,
  DiagramSpec,
  HandwritingProfile,
} from "../types/notes";

export interface SketchPathStroke {
  d: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  dashed?: boolean;
}

export interface SketchCharGlyph {
  char: string;
  x: number;
  y: number;
  rotate: number;
  opacity: number;
}

export interface SketchLabelRun {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fontFamily: string;
  color: string;
  slantDeg: number;
  glyphs: SketchCharGlyph[];
}

export interface BuiltSketchDiagram {
  strokes: SketchPathStroke[];
  labels: SketchLabelRun[];
  titleRun: SketchLabelRun;
  captionRun?: SketchLabelRun;
}

const INK_HEX_MAP: Record<string, string> = {
  "classic-bic": "#1b3b82",
  "deep-royal": "#1d4ed8",
  "gel-navy": "#162447",
  "faded-ballpoint": "#355698",
};

const FONT_FAMILY_MAP: Record<string, string> = {
  "neat-print": "'Patrick Hand', cursive",
  "airy-print": "'Indie Flower', cursive",
  "compact-notes": "'Architects Daughter', cursive",
  "rounded-print": "'Gloria Hallelujah', cursive",
  "brisk-print": "'Covered By Your Grace', cursive",
  "tall-condensed": "'Give You Glory', cursive",
  "student-hybrid": "'Caveat', cursive",
  "casual-script": "'Kalam', cursive",
  "journal-script": "'Nothing You Could Do', cursive",
  "rapid-lecture": "'Reenie Beanie', cursive",
  "exam-rush": "'Waiting for the Sunrise', cursive",
  "clean-pen": "'Bad Script', cursive",
  "expressive-cursive": "'Shadows Into Light', cursive",
  "fluid-ballpoint": "'Marck Script', cursive",
  "everyday-cursive": "'Cedarville Cursive', cursive",
  "flowing-cursive": "'Homemade Apple', cursive",
};

export function resolveBodyInkHex(profile: HandwritingProfile): string {
  if (profile.useSampledInk && profile.sampledInkHex) {
    return profile.sampledInkHex;
  }
  return INK_HEX_MAP[profile.inkShade] || "#1b3b82";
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

function fmt(n: number): string {
  return n.toFixed(2);
}

/**
 * Generates a rough single-pass cubic/quadratic Bezier path between two points.
 */
function roughSegmentPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  wobble: number,
  overshoot = 0
): string {
  const rand = mulberry32(seed);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;

  const sx = x1 - ux * overshoot * (0.4 + rand() * 0.7);
  const sy = y1 - uy * overshoot * (0.4 + rand() * 0.7);
  const ex = x2 + ux * overshoot * (0.4 + rand() * 0.7);
  const ey = y2 + uy * overshoot * (0.4 + rand() * 0.7);

  const segs = Math.max(2, Math.min(8, Math.round(len / 34)));
  let d = `M ${fmt(sx)} ${fmt(sy)}`;

  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const prevT = (i - 1) / segs;
    const midT = (t + prevT) / 2;

    const endJitter = i === segs ? wobble * 0.35 : wobble;
    const px = sx + (ex - sx) * t + nx * (rand() - 0.5) * endJitter * 1.3;
    const py = sy + (ey - sy) * t + ny * (rand() - 0.5) * endJitter * 1.3;

    const cx =
      sx + (ex - sx) * midT + nx * (rand() - 0.5) * wobble * 1.8;
    const cy =
      sy + (ey - sy) * midT + ny * (rand() - 0.5) * wobble * 1.8;

    d += ` Q ${fmt(cx)} ${fmt(cy)} ${fmt(px)} ${fmt(py)}`;
  }

  return d;
}

/**
 * Emits a sketchy double-pass stroke (primary line + offset secondary pen pass).
 */
function addDoublePassLine(
  out: SketchPathStroke[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  color: string,
  baseWidth: number,
  dashed = false,
  overshoot = 0
) {
  out.push({
    d: roughSegmentPath(x1, y1, x2, y2, seed, 1.85, overshoot),
    stroke: color,
    strokeWidth: baseWidth,
    opacity: 0.91,
    dashed,
  });

  // Sketchy second pass: subtle parallel offset & looser hand wobble
  const rand = mulberry32(seed + 7919);
  const ox = (rand() - 0.5) * 1.8;
  const oy = (rand() - 0.5) * 1.8;
  out.push({
    d: roughSegmentPath(
      x1 + ox,
      y1 + oy,
      x2 - ox * 0.6,
      y2 + oy * 0.8,
      seed + 313,
      2.35,
      overshoot * 0.8
    ),
    stroke: color,
    strokeWidth: Math.max(1.0, baseWidth * 0.72),
    opacity: dashed ? 0.32 : 0.44,
    dashed,
  });
}

function roughEllipsePath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number,
  wobbleRatio = 0.055,
  startOffset = 0
): string {
  const rand = mulberry32(seed);
  const steps = 24;
  const pts: Array<{ x: number; y: number }> = [];

  for (let i = 0; i <= steps + 1; i++) {
    const a = startOffset + (i / steps) * Math.PI * 2;
    const rMod = 1 + (rand() - 0.5) * wobbleRatio * 2;
    const jx = (rand() - 0.5) * 1.6;
    const jy = (rand() - 0.5) * 1.6;
    pts.push({
      x: cx + Math.cos(a) * rx * rMod + jx,
      y: cy + Math.sin(a) * ry * rMod + jy,
    });
  }

  let d = `M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const mx = (prev.x + curr.x) / 2;
    const my = (prev.y + curr.y) / 2;
    d += ` Q ${fmt(prev.x)} ${fmt(prev.y)} ${fmt(mx)} ${fmt(my)}`;
  }
  return d;
}

function buildHandLetteredRun(
  text: string,
  centerX: number,
  baselineY: number,
  fontSize: number,
  color: string,
  profile: HandwritingProfile,
  seedStr: string,
  align: "center" | "left" = "center"
): SketchLabelRun {
  const fontFamily =
    FONT_FAMILY_MAP[profile.styleFamily] || FONT_FAMILY_MAP["student-hybrid"];
  const widthRatio = profile.glyphWidthScale ?? 1.0;
  const capScale = profile.capitalScale ?? 1.08;
  const numScale = profile.numeralScale ?? 0.96;
  const wordSlopeVar = profile.wordSlopeVariance ?? 0.42;
  const termTaper = profile.terminalTaper ?? 0.48;

  // Estimate per-char average width cleanly for SVG placement
  const avgAdvance = fontSize * 0.47 * widthRatio + profile.letterSpacing * 0.55;
  let cursorX = 0;

  const words = text.split(" ");
  const glyphs: SketchCharGlyph[] = [];
  let globalIdx = 0;

  words.forEach((word, wIdx) => {
    const wordRand = mulberry32(hashString(`${seedStr}:w:${wIdx}:${word}`));
    const wordShiftY = (wordRand() - 0.5) * 1.8 * (profile.baselineWobble + wordSlopeVar * 0.4);
    const wordTilt = (wordRand() - 0.5) * 0.45 * wordSlopeVar;
    const wLen = Math.max(1, word.length);
    const hasLetter = /[A-Za-z]/.test(word);

    for (let cIdx = 0; cIdx < word.length; cIdx++) {
      const ch = word[cIdx];
      const prevCh = cIdx > 0 ? word[cIdx - 1] : "";
      const rand = mulberry32(hashString(`${seedStr}:${wIdx}:${cIdx}:${ch}:${globalIdx}`));
      const isDigit = /\d/.test(ch);
      const isFormulaSub = hasLetter && isDigit && /[A-Za-z)]/.test(prevCh);
      const isIonSup = hasLetter && (ch === "+" || ch === "-") && /[A-Za-z0-9]/.test(prevCh);

      const isNarrow = /[iljtfr.,!|1I]/.test(ch);
      const isWide = /[mwMWQG@%]/.test(ch);
      const alphaTrait = /[a-zA-Z]/.test(ch)
        ? profile.alphabetTraits?.[ch.toLowerCase()]
        : undefined;
      const glyphScale = isFormulaSub
        ? numScale * 0.78
        : isIonSup
        ? 0.75
        : isDigit
        ? numScale
        : /[A-Z]/.test(ch)
        ? capScale * (0.7 + (alphaTrait?.widthRatio ?? 1.0) * 0.3)
        : alphaTrait?.widthRatio ?? 1.0;

      const chAdv =
        avgAdvance * glyphScale * (isNarrow ? 0.66 : isWide ? 1.28 : 1.0);

      const subOffset = isFormulaSub
        ? fontSize * 0.14
        : isIonSup
        ? -fontSize * 0.22
        : (alphaTrait?.baselineOffset ?? 0) * (fontSize / 26);

      const isTail = hasLetter && wLen >= 3 && cIdx >= wLen - 1;
      const tailFade = isTail ? termTaper * 0.12 : 0;

      const dy =
        wordShiftY +
        (cIdx - (wLen - 1) * 0.5) * wordTilt +
        subOffset +
        (rand() - 0.5) * 2.1 * (0.38 + profile.messiness * 0.72) +
        Math.sin(globalIdx * 0.35) * profile.baselineWobble * 1.05;
      const rot =
        (rand() - 0.5) * (isDigit ? 3.2 : 4.6) * profile.messiness +
        (alphaTrait?.slantDelta ?? 0) * 0.25;
      const opacity = Math.min(
        0.98,
        Math.max(
          0.68,
          (0.95 * (alphaTrait?.pressureBias ?? 1.0)) -
            rand() * 0.15 * profile.messiness -
            tailFade
        )
      );

      glyphs.push({
        char: ch,
        x: cursorX,
        y: baselineY + dy,
        rotate: rot,
        opacity,
      });
      cursorX += chAdv;
      globalIdx++;
    }

    if (wIdx < words.length - 1) {
      cursorX += avgAdvance * 0.65 * profile.wordSpacing;
      globalIdx++;
    }
  });

  const startX = align === "center" ? centerX - cursorX / 2 : centerX;
  for (const g of glyphs) {
    g.x += startX;
  }

  return {
    text,
    x: startX,
    y: baselineY,
    fontSize,
    fontFamily,
    color,
    slantDeg: profile.slantDeg,
    glyphs,
  };
}

export function buildSketchySvgDiagram(
  diagram: DiagramSpec,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  profile: HandwritingProfile,
  seedKey: string
): BuiltSketchDiagram {
  const blueInk = resolveBodyInkHex(profile);
  const blackInk = "#1a1a1d";
  const baseWidth = Math.max(1.4, profile.strokeThickness * 1.5);

  const strokes: SketchPathStroke[] = [];
  const labels: SketchLabelRun[] = [];

  const titleRun = buildHandLetteredRun(
    diagram.title,
    boxX + 12,
    boxY + 28,
    24,
    blackInk,
    profile,
    `${seedKey}-title`,
    "left"
  );

  // Subtle hand-sketched title underline
  const titleEstW = Math.min(boxW - 40, diagram.title.length * 12.2 + 12);
  addDoublePassLine(
    strokes,
    boxX + 10,
    boxY + 34,
    boxX + 10 + titleEstW,
    boxY + 34,
    hashString(`${seedKey}-tline`),
    blackInk,
    Math.max(1.2, baseWidth * 0.8),
    false,
    2
  );

  const innerX = boxX + 14;
  const innerY = boxY + 48;
  const innerW = boxW - 28;
  const innerH = boxH - (diagram.caption ? 84 : 56);

  const sx = (nx: number) => innerX + (nx / 100) * innerW;
  const sy = (ny: number) => innerY + (ny / 62) * innerH;

  diagram.elements.forEach((el: DiagramElement, idx: number) => {
    const color = el.color === "black" ? blackInk : blueInk;
    const strokeW = el.color === "black" ? baseWidth * 1.06 : baseWidth;
    const seed = hashString(`${seedKey}-el-${idx}-${el.kind}`);
    const fontSize = el.fontSize === "lg" ? 23 : el.fontSize === "sm" ? 18 : 20;

    if (el.kind === "box") {
      const x = sx(el.x);
      const y = sy(el.y);
      const w = ((el.w ?? 20) / 100) * innerW;
      const h = ((el.h ?? 12) / 62) * innerH;
      const over = 4;

      addDoublePassLine(strokes, x, y, x + w, y, seed + 1, color, strokeW, el.dashed, over);
      addDoublePassLine(strokes, x + w, y, x + w, y + h, seed + 2, color, strokeW, el.dashed, over);
      addDoublePassLine(strokes, x + w, y + h, x, y + h, seed + 3, color, strokeW, el.dashed, over);
      addDoublePassLine(strokes, x, y + h, x, y, seed + 4, color, strokeW, el.dashed, over);

      if (el.label) {
        labels.push(
          buildHandLetteredRun(
            el.label,
            x + w / 2,
            y + h / 2 + 6,
            fontSize,
            color,
            profile,
            `${seedKey}-lbl-${idx}`,
            "center"
          )
        );
      }
    } else if (el.kind === "circle" || el.kind === "ellipse") {
      const cx = sx(el.x);
      const cy = sy(el.y);
      const rx =
        el.kind === "circle"
          ? ((el.r ?? 8) / 100) * innerW
          : ((el.rx ?? 12) / 100) * innerW;
      const ry =
        el.kind === "circle"
          ? ((el.r ?? 8) / 100) * innerW
          : ((el.ry ?? 8) / 62) * innerH;

      strokes.push({
        d: roughEllipsePath(cx, cy, rx, ry, seed, 0.055, 0.1),
        stroke: color,
        strokeWidth: strokeW,
        opacity: 0.9,
        dashed: Boolean(el.dashed),
      });
      strokes.push({
        d: roughEllipsePath(cx + 0.8, cy - 0.6, rx * 0.99, ry * 1.01, seed + 411, 0.07, 1.9),
        stroke: color,
        strokeWidth: Math.max(1.0, strokeW * 0.72),
        opacity: 0.42,
        dashed: Boolean(el.dashed),
      });

      if (el.label) {
        labels.push(
          buildHandLetteredRun(
            el.label,
            cx,
            cy + 6,
            fontSize,
            color,
            profile,
            `${seedKey}-lbl-${idx}`,
            "center"
          )
        );
      }
    } else if (el.kind === "arrow") {
      const x1 = sx(el.x);
      const y1 = sy(el.y);
      const x2 = sx(el.x2 ?? el.x + 15);
      const y2 = sy(el.y2 ?? el.y);
      addDoublePassLine(strokes, x1, y1, x2, y2, seed, color, strokeW, el.dashed, 0);

      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = 13;
      const a1 = angle - Math.PI / 6.2;
      const a2 = angle + Math.PI / 6.2;
      addDoublePassLine(
        strokes,
        x2,
        y2,
        x2 - Math.cos(a1) * headLen,
        y2 - Math.sin(a1) * headLen,
        seed + 31,
        color,
        strokeW,
        false,
        1
      );
      addDoublePassLine(
        strokes,
        x2,
        y2,
        x2 - Math.cos(a2) * headLen,
        y2 - Math.sin(a2) * headLen,
        seed + 37,
        color,
        strokeW,
        false,
        1
      );

      if (el.label) {
        labels.push(
          buildHandLetteredRun(
            el.label,
            (x1 + x2) / 2,
            (y1 + y2) / 2 - 9,
            17,
            color,
            profile,
            `${seedKey}-lbl-${idx}`,
            "center"
          )
        );
      }
    } else if (el.kind === "line") {
      const x1 = sx(el.x);
      const y1 = sy(el.y);
      const x2 = sx(el.x2 ?? el.x + 20);
      const y2 = sy(el.y2 ?? el.y);
      addDoublePassLine(strokes, x1, y1, x2, y2, seed, color, strokeW, el.dashed, 1.5);
    } else if (el.kind === "curve") {
      const x1 = sx(el.x);
      const y1 = sy(el.y);
      const x2 = sx(el.x2 ?? el.x + 20);
      const y2 = sy(el.y2 ?? el.y - 10);
      const cx = (x1 + x2) / 2;
      const cy = Math.min(y1, y2) - 24;
      strokes.push({
        d: `M ${fmt(x1)} ${fmt(y1)} Q ${fmt(cx)} ${fmt(cy)} ${fmt(x2)} ${fmt(y2)}`,
        stroke: color,
        strokeWidth: strokeW,
        opacity: 0.9,
        dashed: Boolean(el.dashed),
      });
      strokes.push({
        d: `M ${fmt(x1 + 1)} ${fmt(y1 - 1)} Q ${fmt(cx - 1.5)} ${fmt(cy + 1.5)} ${fmt(x2 + 1)} ${fmt(y2 + 0.5)}`,
        stroke: color,
        strokeWidth: Math.max(1.0, strokeW * 0.72),
        opacity: 0.42,
        dashed: Boolean(el.dashed),
      });

      if (el.label) {
        labels.push(
          buildHandLetteredRun(
            el.label,
            cx,
            cy + 2,
            17,
            color,
            profile,
            `${seedKey}-lbl-${idx}`,
            "center"
          )
        );
      }
    } else if (el.kind === "label" && el.label) {
      labels.push(
        buildHandLetteredRun(
          el.label,
          sx(el.x),
          sy(el.y),
          fontSize,
          color,
          profile,
          `${seedKey}-lbl-${idx}`,
          "center"
        )
      );
    }
  });

  const captionRun = diagram.caption
    ? buildHandLetteredRun(
        diagram.caption,
        boxX + 14,
        boxY + boxH - 12,
        19,
        blueInk,
        profile,
        `${seedKey}-caption`,
        "left"
      )
    : undefined;

  return {
    strokes,
    labels,
    titleRun,
    captionRun,
  };
}

/**
 * Generates standalone downloadable SVG markup for any DiagramSpec.
 */
export function exportDiagramToSvgString(
  diagram: DiagramSpec,
  profile: HandwritingProfile,
  seedKey: string
): string {
  const width = 760;
  const height = 340;
  const built = buildSketchySvgDiagram(
    diagram,
    16,
    12,
    width - 32,
    height - 24,
    profile,
    seedKey
  );

  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const rules = Array.from({ length: 8 }, (_, idx) => {
    const y = 40 + idx * 38;
    return `<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#d5e4f5" stroke-width="1" />`;
  }).join("\n");

  const paths = built.strokes
    .map(
      (s) =>
        `<path d="${s.d}" fill="none" stroke="${s.stroke}" stroke-width="${s.strokeWidth.toFixed(
          2
        )}" stroke-opacity="${s.opacity.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"${
          s.dashed ? ' stroke-dasharray="8 6"' : ""
        } />`
    )
    .join("\n");

  const renderRun = (run: SketchLabelRun) => {
    const skew = -run.slantDeg;
    const tspans = run.glyphs
      .map(
        (g) =>
          `<text x="${fmt(g.x)}" y="${fmt(g.y)}" font-family="${esc(
            run.fontFamily
          )}" font-size="${run.fontSize}" fill="${
            run.color
          }" fill-opacity="${g.opacity.toFixed(2)}" transform="rotate(${fmt(
            g.rotate
          )} ${fmt(g.x)} ${fmt(g.y)}) skewX(${fmt(skew)})">${esc(g.char)}</text>`
      )
      .join("");
    return `<g>${tspans}</g>`;
  };

  const labelMarkup = [
    renderRun(built.titleRun),
    ...built.labels.map(renderRun),
    built.captionRun ? renderRun(built.captionRun) : "",
  ].join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" fill="#fcfaf2" />
  ${rules}
  ${paths}
  ${labelMarkup}
</svg>`;
}
