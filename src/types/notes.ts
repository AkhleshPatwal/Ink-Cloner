export type StyleFamily =
  | "neat-print"
  | "airy-print"
  | "compact-notes"
  | "rounded-print"
  | "brisk-print"
  | "tall-condensed"
  | "student-hybrid"
  | "casual-script"
  | "journal-script"
  | "rapid-lecture"
  | "exam-rush"
  | "clean-pen"
  | "expressive-cursive"
  | "fluid-ballpoint"
  | "everyday-cursive"
  | "flowing-cursive";

export type InkShade =
  | "classic-bic"
  | "deep-royal"
  | "gel-navy"
  | "faded-ballpoint";

export type PaperTemplateId =
  | "classic-ruled"
  | "spiral-college"
  | "exam-sheet"
  | "dot-grid"
  | "plain-a4"
  | "custom-photo";

export type HeadingUnderlineStyle = "single" | "double" | "none";

export interface AlphabetTrait {
  letter: string; // 'a'..'z'
  heightRatio: number; // 0.80 to 1.35 relative to prose body height
  widthRatio: number; // 0.78 to 1.28 horizontal proportion
  slantDelta: number; // -8 to +8 deg per-letter slant deviation
  baselineOffset: number; // -2.5 to +2.5 px vertical baseline offset
  pressureBias: number; // 0.82 to 1.18 stroke pressure/opacity accent
  strokeCue?: string; // brief sample cue e.g. "tall stem, high crossbar"
}

export interface HandwritingProfile {
  styleFamily: StyleFamily;
  slantDeg: number; // -15 to 20
  strokeThickness: number; // 0.6 to 2.2
  letterSpacing: number; // -1.5 to 4.0 px
  wordSpacing: number; // 0.8 to 1.7 multiplier
  baselineWobble: number; // 0.05 to 1.0
  messiness: number; // 0.05 to 1.0
  connectionRate: number; // 0 to 100
  xHeightScale: number; // 0.85 to 1.25
  glyphWidthScale: number; // 0.78 to 1.28 (narrow vs wide letter aspect)
  inkPressureVariation: number; // 0.1 to 1.0 (ballpoint nib texture & bleed)
  capitalScale?: number; // 0.85 to 1.45 (uppercase / word-initial letter prominence)
  numeralScale?: number; // 0.80 to 1.22 (digit size relative to lowercase prose)
  numeralSlantDelta?: number; // -10 to +8 deg (digits often sit more upright than words)
  wordSlopeVariance?: number; // 0.05 to 1.0 (per-word organic tilt & rhythm)
  terminalTaper?: number; // 0.0 to 1.0 (end-of-word velocity shrink, ink fade, & exit flick)
  annotationEmphasis?: number; // 0.1 to 1.0 (distinct sizing/stroke character for ->, •, (...), formulas)
  alphabetTraits?: Record<string, AlphabetTrait>; // Per-letter ('a'..'z') traits cloned from sample
  alphabetSummary?: string; // Summary of standout A-Z letterforms observed in sample
  inkShade: InkShade;
  sampledInkHex?: string; // True pen RGB hex extracted from user's uploaded sample
  useSampledInk?: boolean;
  headingUnderline: HeadingUnderlineStyle;
  observations: string;
  wordHabitsSummary?: string; // Detailed word, numeral & annotation pattern notes from sample
  sampleImageUrl?: string;
  sampleLabel?: string;
}

export type BlockType = "heading" | "body" | "table" | "diagram";

export interface DiagramElement {
  kind: "box" | "circle" | "ellipse" | "arrow" | "line" | "curve" | "label";
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  w?: number;
  h?: number;
  r?: number;
  rx?: number;
  ry?: number;
  label?: string;
  color: "black" | "blue";
  dashed?: boolean;
  fontSize?: "sm" | "md" | "lg";
}

export interface DiagramSpec {
  title: string;
  caption?: string;
  elements: DiagramElement[];
}

export interface TableSpec {
  title?: string;
  caption?: string;
  headers: string[];
  rows: string[][];
}

export interface NoteBlock {
  id: string;
  type: BlockType;
  content: string;
  diagram?: DiagramSpec;
  table?: TableSpec;
  sourcePage?: number;
  isGeneratingDiagram?: boolean;
  isExtractingTable?: boolean;
}

export interface ExtractedPdfLine {
  id: string;
  text: string;
  avgFontSize: number;
  isBold: boolean;
  isHeadingLikely: boolean;
  assignedType: "heading" | "body";
}

export interface ExtractedPdfPage {
  pageNumber: number;
  text: string;
  hasGraphics: boolean;
  isScanned?: boolean;
  figureHint?: string;
  detectedTableCount?: number;
  thumbnailDataUrl?: string;
  lines?: ExtractedPdfLine[];
}

export interface PaperGridOverride {
  topMargin: number;
  leftMargin: number;
  rightMargin: number;
  lineHeight: number;
}

export interface CustomPaperConfig {
  imageDataUrl: string;
  fileName: string;
  topMargin: number;
  leftMargin: number;
  rightMargin: number;
  lineHeight: number;
  autoBalanceLighting: boolean;
  detectedNote?: string;
}

export interface PaperRenderOptions {
  template: PaperTemplateId;
  ambientLighting: boolean;
  showPageNumbers: boolean;
  paperGrain: boolean;
  showAlignmentGuides?: boolean;
  customPaper?: CustomPaperConfig;
  gridOverride?: PaperGridOverride;
}

export type WorkspaceStep = 1 | 2 | 3;
