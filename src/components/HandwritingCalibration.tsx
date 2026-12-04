import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  FileImage,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
  ArrowRight,
  AlertCircle,
} from "lucide-react";
import type {
  AlphabetTrait,
  HandwritingProfile,
  HeadingUnderlineStyle,
  InkShade,
  StyleFamily,
} from "../types/notes";
import {
  generateCalibrationSheetDataUrl,
  renderCalibrationPreviewCanvas,
} from "../lib/handwritingEngine";
import { compressImageFileToDataUrl, postJson } from "../lib/apiClient";
import { analyzeHandwritingPixelsLocally } from "../lib/localHandwritingAnalyzer";
import { buildDefaultAlphabetTraits } from "../data/demoSample";

const ALPHABET_KEYS = "abcdefghijklmnopqrstuvwxyz".split("");

interface HandwritingCalibrationProps {
  profile: HandwritingProfile;
  onChangeProfile: (next: HandwritingProfile) => void;
  onLoadDemo: () => void;
  onContinue: () => void;
  onResetDefault: () => void;
}

type StructureCategory = "all" | "print" | "hybrid" | "cursive";

const STYLE_OPTIONS: Array<{
  id: StyleFamily;
  label: string;
  category: Exclude<StructureCategory, "all">;
  fontFamily: string;
}> = [
  { id: "neat-print", label: "Neat Print", category: "print", fontFamily: "'Patrick Hand', cursive" },
  { id: "airy-print", label: "Airy Print", category: "print", fontFamily: "'Indie Flower', cursive" },
  { id: "compact-notes", label: "Compact Notes", category: "print", fontFamily: "'Architects Daughter', cursive" },
  { id: "rounded-print", label: "Rounded Print", category: "print", fontFamily: "'Gloria Hallelujah', cursive" },
  { id: "brisk-print", label: "Brisk Print", category: "print", fontFamily: "'Covered By Your Grace', cursive" },
  { id: "tall-condensed", label: "Tall Condensed", category: "print", fontFamily: "'Give You Glory', cursive" },
  { id: "student-hybrid", label: "Student Hybrid", category: "hybrid", fontFamily: "'Caveat', cursive" },
  { id: "casual-script", label: "Casual Script", category: "hybrid", fontFamily: "'Kalam', cursive" },
  { id: "journal-script", label: "Journal Script", category: "hybrid", fontFamily: "'Nothing You Could Do', cursive" },
  { id: "rapid-lecture", label: "Rapid Lecture", category: "hybrid", fontFamily: "'Reenie Beanie', cursive" },
  { id: "exam-rush", label: "Exam Rush", category: "hybrid", fontFamily: "'Waiting for the Sunrise', cursive" },
  { id: "clean-pen", label: "Clean Pen Script", category: "cursive", fontFamily: "'Bad Script', cursive" },
  { id: "expressive-cursive", label: "Expressive Cursive", category: "cursive", fontFamily: "'Shadows Into Light', cursive" },
  { id: "fluid-ballpoint", label: "Fluid Ballpoint", category: "cursive", fontFamily: "'Marck Script', cursive" },
  { id: "everyday-cursive", label: "Everyday Cursive", category: "cursive", fontFamily: "'Cedarville Cursive', cursive" },
  { id: "flowing-cursive", label: "Flowing Cursive", category: "cursive", fontFamily: "'Homemade Apple', cursive" },
];

const INK_OPTIONS: Array<{ id: InkShade; label: string; hex: string }> = [
  { id: "classic-bic", label: "Classic Bic", hex: "#1b3b82" },
  { id: "deep-royal", label: "Deep Royal", hex: "#1d4ed8" },
  { id: "gel-navy", label: "Gel Navy", hex: "#162447" },
  { id: "faded-ballpoint", label: "Soft Ballpoint", hex: "#355698" },
];

const UNDERLINE_OPTIONS: Array<{ id: HeadingUnderlineStyle; label: string }> = [
  { id: "single", label: "Single Line" },
  { id: "double", label: "Double Line" },
  { id: "none", label: "No Underline" },
];

export const HandwritingCalibration: React.FC<HandwritingCalibrationProps> = ({
  profile,
  onChangeProfile,
  onLoadDemo,
  onContinue,
  onResetDefault,
}) => {
  const [captureTab, setCaptureTab] = useState<"upload" | "template">("upload");
  const [structureCategory, setStructureCategory] =
    useState<StructureCategory>("all");
  const [selectedAlphabet, setSelectedAlphabet] = useState<string>("a");
  const [isDragging, setIsDragging] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastPayload, setLastPayload] = useState<{
    dataUrl: string;
    mimeType: string;
    fileName: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const visibleStyles =
    structureCategory === "all"
      ? STYLE_OPTIONS
      : STYLE_OPTIONS.filter((opt) => opt.category === structureCategory);

  useEffect(() => {
    let cancelled = false;
    const draw = () => {
      if (!cancelled && previewCanvasRef.current) {
        renderCalibrationPreviewCanvas(previewCanvasRef.current, profile);
      }
    };
    draw();
    const chosenFont = STYLE_OPTIONS.find((s) => s.id === profile.styleFamily)?.fontFamily;
    if (document.fonts) {
      if (chosenFont) {
        document.fonts.load(`28px ${chosenFont}`).then(draw).catch(() => {});
      }
      if (document.fonts.ready) {
        document.fonts.ready.then(draw);
      }
    }
    return () => {
      cancelled = true;
    };
  }, [profile]);

  const handleDownloadTemplate = () => {
    const dataUrl = generateCalibrationSheetDataUrl();
    if (!dataUrl) return;
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = "inkclone-calibration-sheet.png";
    link.click();
  };

  const runAnalysisRequest = async (
    dataUrl: string,
    mimeType: string,
    fileName: string,
    localFallback?: Partial<HandwritingProfile>
  ) => {
    setErrorMsg(null);
    setIsAnalyzing(true);
    try {
      const payload = await postJson<{
        styleFamily: HandwritingProfile["styleFamily"];
        slantDeg: number;
        strokeThickness: number;
        letterSpacing: number;
        wordSpacing: number;
        baselineWobble: number;
        messiness: number;
        connectionRate: number;
        xHeightScale: number;
        glyphWidthScale?: number;
        inkPressureVariation?: number;
        capitalScale?: number;
        numeralScale?: number;
        numeralSlantDelta?: number;
        wordSlopeVariance?: number;
        terminalTaper?: number;
        annotationEmphasis?: number;
        alphabetTraits?: Record<string, AlphabetTrait>;
        alphabetSummary?: string;
        inkShade: HandwritingProfile["inkShade"];
        observations: string;
        wordHabitsSummary?: string;
      }>("/api/analyze-handwriting", {
        imageBase64: dataUrl,
        mimeType,
      }, 34000);

      const base = localFallback ? { ...profile, ...localFallback } : profile;
      const avgField = (
        aiVal: number | undefined,
        locVal: number | undefined,
        fallback: number,
        decimals = 2
      ) => {
        if (typeof aiVal === "number" && typeof locVal === "number") {
          return Number(((aiVal + locVal) / 2).toFixed(decimals));
        }
        return aiVal ?? locVal ?? fallback;
      };

      const blendedWidth = avgField(payload.glyphWidthScale, base.glyphWidthScale, 1.0);
      const blendedPressure = avgField(
        payload.inkPressureVariation,
        base.inkPressureVariation,
        0.48
      );
      const blendedCapital = avgField(payload.capitalScale, base.capitalScale, 1.08);
      const blendedWordSlope = avgField(
        payload.wordSlopeVariance,
        base.wordSlopeVariance,
        0.42
      );
      const blendedTaper = avgField(payload.terminalTaper, base.terminalTaper, 0.48);

      onChangeProfile({
        ...base,
        styleFamily: payload.styleFamily,
        slantDeg: payload.slantDeg,
        strokeThickness: payload.strokeThickness,
        letterSpacing: payload.letterSpacing,
        wordSpacing: payload.wordSpacing,
        baselineWobble: payload.baselineWobble,
        messiness: payload.messiness,
        connectionRate: payload.connectionRate,
        xHeightScale: payload.xHeightScale,
        glyphWidthScale: blendedWidth,
        inkPressureVariation: blendedPressure,
        capitalScale: blendedCapital,
        numeralScale: payload.numeralScale ?? base.numeralScale ?? 0.96,
        numeralSlantDelta: payload.numeralSlantDelta ?? base.numeralSlantDelta ?? -3,
        wordSlopeVariance: blendedWordSlope,
        terminalTaper: blendedTaper,
        annotationEmphasis: payload.annotationEmphasis ?? base.annotationEmphasis ?? 0.52,
        alphabetTraits:
          payload.alphabetTraits ??
          base.alphabetTraits ??
          buildDefaultAlphabetTraits("balanced"),
        alphabetSummary: payload.alphabetSummary || base.alphabetSummary,
        inkShade: payload.inkShade,
        useSampledInk: Boolean(base.sampledInkHex),
        observations: payload.observations,
        wordHabitsSummary: payload.wordHabitsSummary || base.wordHabitsSummary,
        sampleImageUrl: dataUrl,
        sampleLabel: fileName,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to analyze handwriting sample."
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAnalyzeFile = async (file: File) => {
    setErrorMsg(null);
    const validTypes = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
    if (!validTypes.includes(file.type)) {
      setErrorMsg("Please upload a PNG, JPEG, or WebP photo of handwritten text.");
      return;
    }

    setIsAnalyzing(true);
    try {
      const { dataUrl, mimeType } = await compressImageFileToDataUrl(
        file,
        880,
        0.82
      );
      setLastPayload({ dataUrl, mimeType, fileName: file.name });

      // Instant local pixel scan captures true pen RGB color & width aspect before AI Vision completes
      let localMeasured: Partial<HandwritingProfile> = {};
      try {
        localMeasured = await analyzeHandwritingPixelsLocally(dataUrl);
      } catch {
        localMeasured = {};
      }

      onChangeProfile({
        ...profile,
        ...localMeasured,
        sampleImageUrl: dataUrl,
        sampleLabel: file.name,
      });

      await runAnalysisRequest(dataUrl, mimeType, file.name, localMeasured);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not process image file."
      );
      setIsAnalyzing(false);
    }
  };

  const handleMeasureLocally = async () => {
    if (!lastPayload) return;
    setErrorMsg(null);
    setIsAnalyzing(true);
    try {
      const measured = await analyzeHandwritingPixelsLocally(lastPayload.dataUrl);
      onChangeProfile({
        ...profile,
        ...measured,
        sampleImageUrl: lastPayload.dataUrl,
        sampleLabel: `${lastPayload.fileName} (Local Scan)`,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not measure image locally."
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleAnalyzeFile(file);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Intro Header Row */}
      <div className="mb-6 flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            Handwriting Calibration & Style Capture
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-600">
            Upload a photo of your handwriting or complete the guided calibration sheet. Adjust pen thickness, slant, and natural jitter below before converting your PDF.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-4 w-4 text-blue-700" />
            Load Demo Sample
          </button>
          <button
            type="button"
            onClick={onContinue}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
          >
            Next: PDF Setup
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        {/* Left Column: Capture Sample or Download Calibration Sheet */}
        <section className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              1. Provide Handwriting Sample
            </h2>
            <div className="flex items-center rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setCaptureTab("upload")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  captureTab === "upload"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Upload Photo
              </button>
              <button
                type="button"
                onClick={() => setCaptureTab("template")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  captureTab === "template"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Guided Sheet
              </button>
            </div>
          </div>

          {captureTab === "template" && (
            <div className="mb-4 rounded-lg border border-slate-200 bg-[#FAF9F6] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Calibration Prompt Guide
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Write these lines on white or ruled paper, then upload a clear photo below:
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Sheet
                </button>
              </div>
              <div className="mt-3 space-y-2 border-t border-slate-200 pt-3 font-mono text-xs text-slate-700">
                <p>
                  <span className="font-semibold text-slate-900">Pangram:</span>{" "}
                  The quick brown fox jumps over the lazy dog 0123456789
                </p>
                <p>
                  <span className="font-semibold text-slate-900">Digraphs:</span>{" "}
                  th, ch, ing, tion, qu
                </p>
                <p>
                  <span className="font-semibold text-slate-900">Symbols:</span>{" "}
                  . , ! ? ; : ( ) — + = →
                </p>
              </div>
            </div>
          )}

          {/* Upload / Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={onDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`flex min-h-[190px] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-5 text-center transition-colors ${
              isDragging
                ? "border-blue-600 bg-blue-50/60"
                : "border-slate-300 bg-slate-50/60 hover:border-slate-400 hover:bg-slate-50"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleAnalyzeFile(file);
                e.target.value = "";
              }}
            />

            {isAnalyzing ? (
              <div className="flex flex-col items-center gap-2">
                <Loader2 className="h-7 w-7 animate-spin text-blue-700" />
                <p className="text-sm font-medium text-slate-900">
                  Analyzing words, numbers & annotations...
                </p>
                <p className="text-xs text-slate-500">
                  Extracting slant, per-word rhythm, digit proportions & pen ink DNA
                </p>
              </div>
            ) : (
              <>
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700">
                  <Upload className="h-5 w-5" />
                </div>
                <p className="text-sm font-medium text-slate-900">
                  Drop handwriting photo here, or click to browse
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  PNG, JPG, or WebP of your completed sheet or any handwritten paragraph
                </p>
              </>
            )}
          </div>

          {errorMsg && (
            <div className="mt-3 flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{errorMsg}</span>
              </div>
              {lastPayload && !isAnalyzing && (
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <button
                    type="button"
                    onClick={() =>
                      runAnalysisRequest(
                        lastPayload.dataUrl,
                        lastPayload.mimeType,
                        lastPayload.fileName
                      )
                    }
                    className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100 whitespace-nowrap shrink-0"
                  >
                    Retry AI Analysis
                  </button>
                  <button
                    type="button"
                    onClick={handleMeasureLocally}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    Measure Locally from Image
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Uploaded Sample Preview + AI Analysis Summary */}
          <div className="mt-4 flex-1 border-t border-slate-200 pt-4">
            <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium text-slate-800">
                Active Profile: {profile.sampleLabel || "Custom Sample"}
              </span>
              <button
                type="button"
                onClick={onResetDefault}
                className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>

            {profile.sampleImageUrl ? (
              <div className="mb-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                <img
                  src={profile.sampleImageUrl}
                  alt="Uploaded handwriting sample"
                  referrerPolicy="no-referrer"
                  className="max-h-36 w-full object-contain"
                />
              </div>
            ) : (
              <div className="mb-3 flex items-center gap-3 rounded-lg border border-slate-200 bg-[#FAF9F6] px-3 py-2.5 text-xs text-slate-600">
                <FileImage className="h-4 w-4 shrink-0 text-slate-400" />
                <span>
                  Using default student calibration parameters. Upload a sample or click Load Demo Sample to preview a captured sheet.
                </span>
              </div>
            )}

            <div className="space-y-2.5 text-xs leading-relaxed text-slate-600">
              <p>
                <span className="font-semibold text-slate-800">Style Notes: </span>
                {profile.observations}
              </p>
              {profile.wordHabitsSummary && (
                <p className="rounded-md border border-slate-200 bg-[#FAF9F6] px-2.5 py-2 text-slate-700">
                  <span className="font-semibold text-slate-900">
                    Word / Number / Annotation DNA:{" "}
                  </span>
                  {profile.wordHabitsSummary}
                </p>
              )}

              {/* Per-Alphabet A-Z Sample DNA Inspector */}
              {(() => {
                const traitsMap =
                  profile.alphabetTraits ?? buildDefaultAlphabetTraits("balanced");
                const activeTrait: AlphabetTrait = traitsMap[selectedAlphabet] ?? {
                  letter: selectedAlphabet,
                  heightRatio: 1.0,
                  widthRatio: 1.0,
                  slantDelta: 0,
                  baselineOffset: 0,
                  pressureBias: 1.0,
                  strokeCue: "balanced stroke",
                };
                const activeStyleFont =
                  STYLE_OPTIONS.find((s) => s.id === profile.styleFamily)?.fontFamily ||
                  "'Caveat', cursive";

                const updateLetterTrait = (patch: Partial<AlphabetTrait>) => {
                  const nextMap: Record<string, AlphabetTrait> = {
                    ...traitsMap,
                    [selectedAlphabet]: {
                      ...activeTrait,
                      ...patch,
                    },
                  };
                  onChangeProfile({ ...profile, alphabetTraits: nextMap });
                };

                return (
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-800">
                        Alphabet DNA (a–z)
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        Click any letter to tweak
                      </span>
                    </div>

                    {profile.alphabetSummary && (
                      <p className="mb-2.5 text-[11px] leading-snug text-slate-600">
                        {profile.alphabetSummary}
                      </p>
                    )}

                    <div className="grid grid-cols-9 gap-1 sm:grid-cols-13">
                      {ALPHABET_KEYS.map((ch) => {
                        const isSelected = ch === selectedAlphabet;
                        return (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => setSelectedAlphabet(ch)}
                            className={`flex h-7 items-center justify-center rounded border text-xs font-medium transition-colors ${
                              isSelected
                                ? "border-slate-900 bg-slate-900 text-white"
                                : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100"
                            }`}
                          >
                            {ch}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-3 border-t border-slate-200 pt-2.5">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 bg-[#FAF9F6] text-xl leading-none text-blue-900"
                            style={{ fontFamily: activeStyleFont }}
                          >
                            {selectedAlphabet.toUpperCase()}
                            {selectedAlphabet}
                          </span>
                          <div>
                            <p className="text-xs font-semibold text-slate-900">
                              Letter &ldquo;{selectedAlphabet}&rdquo; Habit
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {activeTrait.strokeCue || "natural stroke"}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {Math.round(activeTrait.heightRatio * 100)}%H ·{" "}
                          {Math.round(activeTrait.widthRatio * 100)}%W ·{" "}
                          {activeTrait.slantDelta > 0
                            ? `+${activeTrait.slantDelta}`
                            : activeTrait.slantDelta}
                          °
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2.5">
                        <label className="block">
                          <span className="mb-1 block text-[10px] font-medium text-slate-600">
                            Height
                          </span>
                          <input
                            type="range"
                            min={0.82}
                            max={1.32}
                            step={0.02}
                            value={activeTrait.heightRatio}
                            onChange={(e) =>
                              updateLetterTrait({
                                heightRatio: Number(e.target.value),
                              })
                            }
                            className="h-1.5 w-full cursor-pointer accent-slate-900"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[10px] font-medium text-slate-600">
                            Width
                          </span>
                          <input
                            type="range"
                            min={0.78}
                            max={1.28}
                            step={0.02}
                            value={activeTrait.widthRatio}
                            onChange={(e) =>
                              updateLetterTrait({
                                widthRatio: Number(e.target.value),
                              })
                            }
                            className="h-1.5 w-full cursor-pointer accent-slate-900"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-[10px] font-medium text-slate-600">
                            Slant Δ
                          </span>
                          <input
                            type="range"
                            min={-8}
                            max={8}
                            step={1}
                            value={activeTrait.slantDelta}
                            onChange={(e) =>
                              updateLetterTrait({
                                slantDelta: Number(e.target.value),
                              })
                            }
                            className="h-1.5 w-full cursor-pointer accent-slate-900"
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </section>

        {/* Right Column: Live Synthesized Preview & Fine-Tune Controls */}
        <section className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              2. Live Handwriting Synthesis & Tuning
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
              <span>Slant {profile.slantDeg > 0 ? `+${profile.slantDeg}` : profile.slantDeg}°</span>
              <span aria-hidden="true">·</span>
              <span>Stroke {profile.strokeThickness.toFixed(2)}mm</span>
              <span aria-hidden="true">·</span>
              <span>Width {Math.round((profile.glyphWidthScale ?? 1) * 100)}%</span>
              <span aria-hidden="true">·</span>
              <span>Connection {profile.connectionRate}%</span>
              <span aria-hidden="true">·</span>
              <span>Wobble {Math.round(profile.baselineWobble * 100)}%</span>
            </div>
          </div>

          {/* Live HTML5 Canvas Preview */}
          <div className="mb-5 overflow-hidden rounded-lg border border-slate-200 bg-[#fcfaf2]">
            <canvas
              ref={previewCanvasRef}
              className="block h-auto w-full"
              aria-label="Live calibrated handwriting preview"
            />
          </div>

          {/* Style Family & Ink Shade Selectors */}
          <div className="mb-5 grid grid-cols-1 gap-4 border-b border-slate-200 pb-5 sm:grid-cols-2">
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700">
                  Handwriting Base Structure ({STYLE_OPTIONS.length})
                </span>
                <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-[11px]">
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "print", label: "Print" },
                      { id: "hybrid", label: "Hybrid" },
                      { id: "cursive", label: "Cursive" },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setStructureCategory(cat.id)}
                      className={`rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                        structureCategory === cat.id
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
                {visibleStyles.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onChangeProfile({ ...profile, styleFamily: opt.id })
                    }
                    className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                      profile.styleFamily === opt.id
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    <span
                      className={`shrink-0 text-sm leading-none ${
                        profile.styleFamily === opt.id
                          ? "text-blue-200"
                          : "text-blue-800"
                      }`}
                      style={{ fontFamily: opt.fontFamily }}
                    >
                      Aa
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-2 block text-xs font-medium text-slate-700">
                Body Ink Shade & Heading Underline
              </span>
              <div className="flex flex-wrap gap-1.5">
                {profile.sampledInkHex && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeProfile({ ...profile, useSampledInk: true })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      profile.useSampledInk
                        ? "border-blue-700 bg-blue-50 text-blue-900"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0 border border-slate-300/60"
                      style={{ backgroundColor: profile.sampledInkHex }}
                      aria-hidden="true"
                    />
                    Sampled Ink
                  </button>
                )}
                {INK_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onChangeProfile({
                        ...profile,
                        inkShade: opt.id,
                        useSampledInk: false,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      !profile.useSampledInk && profile.inkShade === opt.id
                        ? "border-blue-700 bg-blue-50 text-blue-900"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: opt.hex }}
                      aria-hidden="true"
                    />
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {UNDERLINE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onChangeProfile({ ...profile, headingUnderline: opt.id })
                    }
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      profile.headingUnderline === opt.id
                        ? "border-slate-900 bg-slate-100 text-slate-900"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Fine-Tuning Sliders */}
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Pen Thickness</span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {profile.strokeThickness.toFixed(2)} mm
                </span>
              </div>
              <input
                type="range"
                min={0.6}
                max={2.2}
                step={0.05}
                value={profile.strokeThickness}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    strokeThickness: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Slant Angle</span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {profile.slantDeg > 0 ? `+${profile.slantDeg}` : profile.slantDeg}°
                </span>
              </div>
              <input
                type="range"
                min={-15}
                max={20}
                step={1}
                value={profile.slantDeg}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    slantDeg: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Messiness / Natural Variation
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {Math.round(profile.messiness * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1.0}
                step={0.01}
                value={profile.messiness}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    messiness: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Letter Spacing</span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {profile.letterSpacing > 0
                    ? `+${profile.letterSpacing.toFixed(1)}`
                    : profile.letterSpacing.toFixed(1)}{" "}
                  px
                </span>
              </div>
              <input
                type="range"
                min={-1.5}
                max={4.0}
                step={0.1}
                value={profile.letterSpacing}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    letterSpacing: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Letter Connection Flow
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {profile.connectionRate}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={2}
                value={profile.connectionRate}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    connectionRate: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Baseline Drift / Wobble
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {Math.round(profile.baselineWobble * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1.0}
                step={0.01}
                value={profile.baselineWobble}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    baselineWobble: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Letter Width Proportion
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {Math.round((profile.glyphWidthScale ?? 1.0) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.78}
                max={1.28}
                step={0.02}
                value={profile.glyphWidthScale ?? 1.0}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    glyphWidthScale: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Ballpoint Nib / Ink Texture
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {Math.round((profile.inkPressureVariation ?? 0.48) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={1.0}
                step={0.02}
                value={profile.inkPressureVariation ?? 0.48}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    inkPressureVariation: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Word-by-Word Tilt & Rhythm
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {Math.round((profile.wordSlopeVariance ?? 0.42) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1.0}
                step={0.02}
                value={profile.wordSlopeVariance ?? 0.42}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    wordSlopeVariance: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Capital & Initial Emphasis
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {Math.round((profile.capitalScale ?? 1.08) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.85}
                max={1.45}
                step={0.02}
                value={profile.capitalScale ?? 1.08}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    capitalScale: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Number Size & Upright Shift
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {Math.round((profile.numeralScale ?? 0.96) * 100)}% (
                  {(profile.numeralSlantDelta ?? -3) > 0
                    ? `+${profile.numeralSlantDelta}`
                    : profile.numeralSlantDelta ?? -3}
                  °)
                </span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.22}
                step={0.02}
                value={profile.numeralScale ?? 0.96}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    numeralScale: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>

            <label className="block">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  End-of-Word Taper & Flick
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {Math.round((profile.terminalTaper ?? 0.48) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.0}
                max={1.0}
                step={0.02}
                value={profile.terminalTaper ?? 0.48}
                onChange={(e) =>
                  onChangeProfile({
                    ...profile,
                    terminalTaper: Number(e.target.value),
                  })
                }
                className="h-1.5 w-full cursor-pointer accent-slate-900"
              />
            </label>
          </div>
        </section>
      </div>
    </div>
  );
};
