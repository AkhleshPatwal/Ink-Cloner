import type { AlphabetTrait, HandwritingProfile, NoteBlock } from "../types/notes";

export function buildDefaultAlphabetTraits(
  variant: "balanced" | "energetic" = "balanced"
): Record<string, AlphabetTrait> {
  const boost = variant === "energetic" ? 1.25 : 1.0;
  const presets: Record<string, Omit<AlphabetTrait, "letter">> = {
    a: { heightRatio: 0.99, widthRatio: 1.02, slantDelta: 0, baselineOffset: 0.1, pressureBias: 1.02, strokeCue: "compact oval bowl" },
    b: { heightRatio: 1.06, widthRatio: 0.98, slantDelta: 1, baselineOffset: -0.1, pressureBias: 1.03, strokeCue: "tall steady stem" },
    c: { heightRatio: 0.98, widthRatio: 0.97, slantDelta: 0, baselineOffset: 0.1, pressureBias: 0.98, strokeCue: "open curved arc" },
    d: { heightRatio: 1.05, widthRatio: 1.0, slantDelta: 1, baselineOffset: -0.1, pressureBias: 1.02, strokeCue: "crisp ascender stem" },
    e: { heightRatio: 0.97, widthRatio: 1.03, slantDelta: 1, baselineOffset: 0.15, pressureBias: 0.97, strokeCue: "quick open eye loop" },
    f: { heightRatio: 1.07, widthRatio: 0.94, slantDelta: 2, baselineOffset: -0.2, pressureBias: 1.01, strokeCue: "slanted cross sweep" },
    g: { heightRatio: 1.03, widthRatio: 1.0, slantDelta: 1, baselineOffset: 0.45, pressureBias: 1.02, strokeCue: "deep descender tail" },
    h: { heightRatio: 1.05, widthRatio: 1.01, slantDelta: 1, baselineOffset: 0, pressureBias: 1.03, strokeCue: "tall entry shoulder" },
    i: { heightRatio: 0.98, widthRatio: 0.93, slantDelta: 0, baselineOffset: -0.1, pressureBias: 0.99, strokeCue: "tight upright stroke" },
    j: { heightRatio: 1.02, widthRatio: 0.94, slantDelta: 1, baselineOffset: 0.35, pressureBias: 0.99, strokeCue: "swept lower hook" },
    k: { heightRatio: 1.06, widthRatio: 0.99, slantDelta: 1, baselineOffset: -0.1, pressureBias: 1.04, strokeCue: "angled sharp arm" },
    l: { heightRatio: 1.08, widthRatio: 0.92, slantDelta: 2, baselineOffset: -0.2, pressureBias: 1.01, strokeCue: "slender tall ascender" },
    m: { heightRatio: 0.97, widthRatio: 1.06, slantDelta: 0, baselineOffset: 0.2, pressureBias: 1.0, strokeCue: "broad relaxed humps" },
    n: { heightRatio: 0.98, widthRatio: 1.03, slantDelta: 0, baselineOffset: 0.15, pressureBias: 1.0, strokeCue: "rounded single arch" },
    o: { heightRatio: 0.98, widthRatio: 1.02, slantDelta: -1, baselineOffset: 0.1, pressureBias: 0.99, strokeCue: "closed oval stroke" },
    p: { heightRatio: 1.02, widthRatio: 0.99, slantDelta: -1, baselineOffset: 0.3, pressureBias: 1.02, strokeCue: "firm downward stem" },
    q: { heightRatio: 1.02, widthRatio: 0.98, slantDelta: 0, baselineOffset: 0.35, pressureBias: 1.0, strokeCue: "crisp tail flick" },
    r: { heightRatio: 0.97, widthRatio: 0.95, slantDelta: 1, baselineOffset: -0.25, pressureBias: 0.96, strokeCue: "light shoulder dip" },
    s: { heightRatio: 0.99, widthRatio: 0.96, slantDelta: 1, baselineOffset: -0.15, pressureBias: 0.98, strokeCue: "narrow S-curve" },
    t: { heightRatio: 1.07, widthRatio: 0.95, slantDelta: 2, baselineOffset: -0.15, pressureBias: 1.04, strokeCue: "high forward crossbar" },
    u: { heightRatio: 0.98, widthRatio: 1.02, slantDelta: 0, baselineOffset: 0.15, pressureBias: 0.99, strokeCue: "wide cup base" },
    v: { heightRatio: 0.98, widthRatio: 0.98, slantDelta: 1, baselineOffset: -0.1, pressureBias: 0.98, strokeCue: "pointed base join" },
    w: { heightRatio: 0.99, widthRatio: 1.07, slantDelta: 0, baselineOffset: 0.1, pressureBias: 1.01, strokeCue: "open twin valleys" },
    x: { heightRatio: 0.98, widthRatio: 0.99, slantDelta: 0, baselineOffset: 0, pressureBias: 1.01, strokeCue: "crisp diagonal cross" },
    y: { heightRatio: 1.04, widthRatio: 0.99, slantDelta: 2, baselineOffset: 0.45, pressureBias: 1.0, strokeCue: "slanted descender sweep" },
    z: { heightRatio: 0.99, widthRatio: 1.0, slantDelta: 0, baselineOffset: 0.1, pressureBias: 1.01, strokeCue: "sharp bottom turn" },
  };
  const out: Record<string, AlphabetTrait> = {};
  for (const ch of Object.keys(presets)) {
    const p = presets[ch];
    out[ch] = {
      letter: ch,
      heightRatio: Number((1 + (p.heightRatio - 1) * boost).toFixed(2)),
      widthRatio: Number((1 + (p.widthRatio - 1) * boost).toFixed(2)),
      slantDelta: Math.round(p.slantDelta * boost),
      baselineOffset: Number((p.baselineOffset * boost).toFixed(2)),
      pressureBias: Number((1 + (p.pressureBias - 1) * boost).toFixed(2)),
      strokeCue: p.strokeCue,
    };
  }
  return out;
}

export const DEFAULT_HANDWRITING_PROFILE: HandwritingProfile = {
  styleFamily: "student-hybrid",
  slantDeg: 5,
  strokeThickness: 1.15,
  letterSpacing: 0.2,
  wordSpacing: 1.08,
  baselineWobble: 0.35,
  messiness: 0.38,
  connectionRate: 42,
  xHeightScale: 1.0,
  glyphWidthScale: 1.0,
  inkPressureVariation: 0.48,
  capitalScale: 1.08,
  numeralScale: 0.96,
  numeralSlantDelta: -3,
  wordSlopeVariance: 0.42,
  terminalTaper: 0.48,
  annotationEmphasis: 0.52,
  alphabetTraits: buildDefaultAlphabetTraits("balanced"),
  alphabetSummary:
    "Ascenders (b, d, h, k, l, t) rise cleanly with +1–2° extra lean; m/w sit slightly wide while i/l stay slender and g/y sweep lightly below the rule.",
  inkShade: "classic-bic",
  useSampledInk: false,
  headingUnderline: "single",
  observations:
    "Natural university lecture style mixing crisp print capitals with lightly slanted, semi-connected lowercase letters and steady ballpoint pressure.",
  wordHabitsSummary:
    "Words open slightly taller with a subtle mid-word arc and quick end-letter taper; numbers sit 3° more upright at clean compact height; arrows & notes are hand-sketched.",
  sampleLabel: "Default Calibration Profile",
};

export const DEMO_HANDWRITING_PROFILE: HandwritingProfile = {
  styleFamily: "student-hybrid",
  slantDeg: 7,
  strokeThickness: 1.22,
  letterSpacing: 0.1,
  wordSpacing: 1.1,
  baselineWobble: 0.42,
  messiness: 0.44,
  connectionRate: 48,
  xHeightScale: 1.02,
  glyphWidthScale: 0.98,
  inkPressureVariation: 0.54,
  capitalScale: 1.12,
  numeralScale: 0.95,
  numeralSlantDelta: -4,
  wordSlopeVariance: 0.52,
  terminalTaper: 0.58,
  annotationEmphasis: 0.62,
  alphabetTraits: buildDefaultAlphabetTraits("energetic"),
  alphabetSummary:
    "Tall forward-leaning t/l/f stems, broad m/w arches, brisk open e loops, and sweeping low tails on g/y/j.",
  inkShade: "classic-bic",
  useSampledInk: false,
  headingUnderline: "single",
  observations:
    "Forward 7° right slant with energetic mid-weight 0.7mm ballpoint strokes, compact word rhythm, and slight upward baseline drift across lines.",
  wordHabitsSummary:
    "Words carry assertive initial capitals (+12%) and fast rightward terminal flicks; numerals remain crisp and slightly upright; parenthetical remarks & arrows stand out clearly.",
  sampleLabel: "Demo Student Sample (Biology Lecture Notes)",
};

export const DEMO_STUDY_TITLE = "Cellular Respiration & ATP Synthesis";

export const DEMO_NOTE_BLOCKS: NoteBlock[] = [
  {
    id: "demo-1",
    type: "heading",
    content: "1. Overview of Cellular Respiration",
  },
  {
    id: "demo-2",
    type: "body",
    content:
      "Cells harvest chemical energy from glucose through a series of controlled redox reactions. Instead of releasing energy all at once as heat, electrons are gradually transferred via NADH and FADH2 to power ATP synthase.\nOverall balanced equation: C6H12O6 + 6 O2 -> 6 CO2 + 6 H2O + ~30-32 ATP",
  },
  {
    id: "demo-3",
    type: "heading",
    content: "2. Three Core Metabolic Stages",
  },
  {
    id: "demo-4",
    type: "body",
    content:
      "• Glycolysis (Cytosol): Splits 6-carbon glucose into two 3-carbon pyruvate molecules. Net yield: 2 ATP (substrate-level phosphorylation) and 2 NADH. Occurs without oxygen.\n• Citric Acid Cycle / Krebs (Mitochondrial Matrix): Oxidizes acetyl-CoA into CO2, generating 6 NADH, 2 FADH2, and 2 GTP/ATP per glucose.\n• Oxidative Phosphorylation (Inner Membrane): Uses the electron transport chain (ETC) and chemiosmosis to produce ~26-28 ATP.",
  },
  {
    id: "demo-5",
    type: "diagram",
    content:
      "Flowchart of cellular respiration stages: Glucose enters Glycolysis in cytosol producing Pyruvate + 2 ATP, then Pyruvate enters Mitochondria into the Citric Acid Cycle producing NADH/FADH2, feeding the Electron Transport Chain + ATP Synthase for ~28 ATP.",
    diagram: {
      title: "Cellular Respiration Pathway",
      caption: "Fig 1. Energy flow from cytosol to inner mitochondrial membrane",
      elements: [
        { kind: "box", x: 8, y: 12, w: 22, h: 14, label: "Glucose (6C)", color: "black" },
        { kind: "arrow", x: 30, y: 19, x2: 40, y2: 19, label: "Cytosol", color: "blue" },
        { kind: "box", x: 40, y: 12, w: 23, h: 14, label: "Glycolysis", color: "black" },
        { kind: "arrow", x: 63, y: 19, x2: 73, y2: 19, label: "2 ATP", color: "blue" },
        { kind: "box", x: 73, y: 12, w: 20, h: 14, label: "2 Pyruvate", color: "black" },
        { kind: "arrow", x: 83, y: 26, x2: 83, y2: 36, label: "Matrix", color: "blue" },
        { kind: "ellipse", x: 74, y: 44, rx: 16, ry: 9, label: "Krebs Cycle", color: "black" },
        { kind: "arrow", x: 58, y: 44, x2: 44, y2: 44, label: "NADH, FADH2", color: "blue" },
        { kind: "box", x: 10, y: 37, w: 34, h: 14, label: "ETC + ATP Synthase", color: "black" },
        { kind: "label", x: 27, y: 56, label: "Net Yield: ~30-32 ATP + H2O", color: "blue", fontSize: "sm" },
      ],
    },
  },
  {
    id: "demo-6",
    type: "heading",
    content: "3. Chemiosmosis & Proton Motive Force",
  },
  {
    id: "demo-7",
    type: "body",
    content:
      "As high-energy electrons pass down Complexes I, III, and IV, protons (H+) are pumped from the mitochondrial matrix into the intermembrane space. This builds an electrochemical gradient called the proton-motive force.\nProtons flow back down their gradient exclusively through the F0F1 ATP synthase rotor, driving conformational changes that phosphorylate ADP + Pi into ATP.",
  },
  {
    id: "demo-8",
    type: "diagram",
    content:
      "Diagram of the inner mitochondrial membrane showing Complexes I-IV pumping H+ protons into the intermembrane space and H+ flowing back down through ATP Synthase to convert ADP + Pi into ATP.",
    diagram: {
      title: "Chemiosmotic Proton Gradient",
      caption: "Fig 2. H+ pumping across inner membrane powers ATP Synthase",
      elements: [
        { kind: "line", x: 8, y: 26, x2: 92, y2: 26, color: "black" },
        { kind: "line", x: 8, y: 36, x2: 92, y2: 36, color: "black" },
        { kind: "label", x: 19, y: 12, label: "Intermembrane Space (High H+)", color: "blue", fontSize: "sm" },
        { kind: "label", x: 19, y: 52, label: "Mitochondrial Matrix (Low H+)", color: "blue", fontSize: "sm" },
        { kind: "box", x: 16, y: 23, w: 14, h: 16, label: "Complex I", color: "black" },
        { kind: "box", x: 38, y: 23, w: 14, h: 16, label: "Complex III-IV", color: "black" },
        { kind: "arrow", x: 23, y: 42, x2: 23, y2: 18, label: "H+", color: "blue" },
        { kind: "arrow", x: 45, y: 42, x2: 45, y2: 18, label: "H+", color: "blue" },
        { kind: "ellipse", x: 74, y: 31, rx: 11, ry: 11, label: "ATP Synthase", color: "black" },
        { kind: "arrow", x: 74, y: 15, x2: 74, y2: 47, label: "H+ flow", color: "blue" },
        { kind: "label", x: 74, y: 55, label: "ADP + Pi -> ATP", color: "black", fontSize: "md" },
      ],
    },
  },
  {
    id: "demo-9",
    type: "heading",
    content: "4. Stage-by-Stage ATP Yield Comparison",
  },
  {
    id: "demo-9b",
    type: "table",
    content:
      "Stage | Location | Direct ATP | Electron Carriers\nGlycolysis | Cytosol | 2 ATP | 2 NADH\nKrebs Cycle | Mitochondrial Matrix | 2 ATP (GTP) | 6 NADH, 2 FADH2\nOxidative Phos. | Inner Membrane | ~26-28 ATP | Uses NADH + FADH2",
    table: {
      title: "Table 1. Cellular Respiration Output Summary",
      caption: "Total yield per glucose molecule under aerobic conditions: ~30-32 ATP",
      headers: ["Stage", "Location", "Direct ATP", "Electron Carriers"],
      rows: [
        ["Glycolysis", "Cytosol", "2 ATP", "2 NADH"],
        ["Krebs Cycle", "Mitochondrial Matrix", "2 ATP (GTP)", "6 NADH, 2 FADH2"],
        ["Oxidative Phos.", "Inner Membrane", "~26-28 ATP", "Consumes NADH/FADH2"],
      ],
    },
  },
  {
    id: "demo-10",
    type: "heading",
    content: "5. Exam Key Takeaways",
  },
  {
    id: "demo-11",
    type: "body",
    content:
      "• Oxygen acts as the final electron acceptor at Complex IV, combining with H+ to form H2O.\n• Without O2, the ETC backs up and cells revert to anaerobic fermentation (2 ATP/glucose) to regenerate NAD+ for glycolysis.\n• Uncouplers like DNP make the inner membrane leaky to H+, dissipating energy as heat instead of ATP.",
  },
];

/**
 * Generates a realistic synthetic handwritten sample preview image (data URL)
 * for the Demo Sample so the user sees what a scanned sample looks like.
 */
export function createDemoSampleImageDataUrl(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 760;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  // Warm paper background
  ctx.fillStyle = "#faf8f1";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle ruled lines
  ctx.strokeStyle = "#cde0f5";
  ctx.lineWidth = 1.2;
  for (let y = 64; y < canvas.height - 20; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Red margin
  ctx.strokeStyle = "#e68a8a";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(74, 0);
  ctx.lineTo(74, canvas.height);
  ctx.stroke();

  const lines = [
    "The quick brown fox jumps over the lazy dog 0123456789",
    "th   ch   ing   tion   qu   . , ! ? ; : ( ) -> =",
    "Notes: Electrons transfer via NADH & FADH2 to power",
    "ATP synthase across the inner mitochondrial membrane.",
  ];

  ctx.fillStyle = "#1b3b82";
  ctx.font = "27px 'Caveat', cursive";
  lines.forEach((line, idx) => {
    const baseY = 60 + idx * 44;
    let x = 92;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const jitterY = Math.sin(i * 0.7 + idx * 2) * 1.1;
      const rot = Math.cos(i * 1.3 + idx) * 0.025;
      ctx.save();
      ctx.translate(x, baseY + jitterY);
      ctx.rotate(rot);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
      x += ctx.measureText(ch).width + 0.4;
    }
  });

  return canvas.toDataURL("image/png");
}
