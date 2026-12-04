import React, { useEffect, useMemo, useRef, useState } from "react";
import { jsPDF } from "jspdf";
import {
  AlertCircle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  ImageDown,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  CustomPaperConfig,
  HandwritingProfile,
  NoteBlock,
  PaperGridOverride,
  PaperRenderOptions,
  PaperTemplateId,
} from "../types/notes";
import {
  PAGE_HEIGHT,
  PAGE_WIDTH,
  getPageGeometry,
  paginateBlocks,
  renderPaginatedPageToCanvas,
  type PaginatedPage,
} from "../lib/handwritingEngine";
import { buildSketchySvgDiagram } from "../lib/sketchSvgEngine";
import {
  detectCustomPaperGeometry,
  getCachedCustomPaperCanvas,
  prepareCustomPaperCanvases,
} from "../lib/customPaperAnalyzer";
import { compressImageFileToDataUrl, postJson } from "../lib/apiClient";

interface HandwrittenPreviewProps {
  docTitle: string;
  blocks: NoteBlock[];
  profile: HandwritingProfile;
  onChangeProfile: (next: HandwritingProfile) => void;
  paperOptions: PaperRenderOptions;
  onChangePaperOptions: (next: PaperRenderOptions) => void;
  onBackToEditor: () => void;
}

const PAPER_TEMPLATES: Array<{
  id: Exclude<PaperTemplateId, "custom-photo">;
  label: string;
  desc: string;
}> = [
  { id: "classic-ruled", label: "Classic Ruled", desc: "Red margin & 3-hole punch" },
  { id: "spiral-college", label: "Spiral College", desc: "Tighter rules & wire coil" },
  { id: "exam-sheet", label: "Exam Answer Sheet", desc: "Header box & page counter" },
  { id: "dot-grid", label: "Dot Grid", desc: "Minimal 5mm dot matrix" },
  { id: "plain-a4", label: "Plain A4", desc: "Clean unruled study sheet" },
];

type GuideDragMode =
  | { kind: "corner" }
  | { kind: "top" }
  | { kind: "spacing"; lineIndex: number; startTopMargin: number }
  | { kind: "left" }
  | { kind: "right" };

function clampNum(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

const NotebookPageCanvas: React.FC<{
  page: PaginatedPage;
  totalPages: number;
  profile: HandwritingProfile;
  paperOptions: PaperRenderOptions;
  docTitle: string;
  zoom: number;
  customPaperReadyTick: number;
  onUpdateGrid: (patch: Partial<PaperGridOverride>) => void;
}> = ({
  page,
  totalPages,
  profile,
  paperOptions,
  docTitle,
  zoom,
  customPaperReadyTick,
  onUpdateGrid,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const guideSvgRef = useRef<SVGSVGElement | null>(null);
  const dragModeRef = useRef<GuideDragMode | null>(null);
  const latestUpdateRef = useRef(onUpdateGrid);
  latestUpdateRef.current = onUpdateGrid;

  const [activeKind, setActiveKind] = useState<GuideDragMode["kind"] | null>(null);
  const [hoverKind, setHoverKind] = useState<GuideDragMode["kind"] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      if (
        paperOptions.template === "custom-photo" &&
        paperOptions.customPaper &&
        !getCachedCustomPaperCanvas(
          paperOptions.customPaper.imageDataUrl,
          paperOptions.customPaper.autoBalanceLighting
        )
      ) {
        await prepareCustomPaperCanvases(paperOptions.customPaper.imageDataUrl);
      }
      if (!cancelled && canvasRef.current) {
        renderPaginatedPageToCanvas(
          canvasRef.current,
          page,
          totalPages,
          profile,
          paperOptions,
          docTitle,
          true
        );
      }
    };
    void render();
    const onLoadingDone = () => {
      if (!cancelled) void render();
    };
    if (document.fonts) {
      document.fonts.ready.then(onLoadingDone);
      document.fonts.addEventListener?.("loadingdone", onLoadingDone);
    }
    return () => {
      cancelled = true;
      document.fonts?.removeEventListener?.("loadingdone", onLoadingDone);
    };
  }, [page, totalPages, profile, paperOptions, docTitle, customPaperReadyTick]);

  const geom = useMemo(
    () =>
      getPageGeometry(
        paperOptions.template,
        paperOptions.customPaper,
        paperOptions.gridOverride
      ),
    [paperOptions.template, paperOptions.customPaper, paperOptions.gridOverride]
  );

  const geomRef = useRef(geom);
  geomRef.current = geom;

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const mode = dragModeRef.current;
      const svg = guideSvgRef.current;
      if (!mode || !svg) return;

      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const pageX = ((e.clientX - rect.left) / rect.width) * PAGE_WIDTH;
      const pageY = ((e.clientY - rect.top) / rect.height) * PAGE_HEIGHT;
      const g = geomRef.current;

      if (mode.kind === "top") {
        latestUpdateRef.current({
          topMargin: clampNum(Math.round(pageY), 50, 380),
        });
      } else if (mode.kind === "left") {
        const maxLeft = PAGE_WIDTH - g.rightMargin - 240;
        latestUpdateRef.current({
          leftMargin: clampNum(Math.round(pageX), 40, Math.max(80, maxLeft)),
        });
      } else if (mode.kind === "right") {
        const maxRight = PAGE_WIDTH - g.leftMargin - 240;
        latestUpdateRef.current({
          rightMargin: clampNum(
            Math.round(PAGE_WIDTH - pageX),
            30,
            Math.max(60, maxRight)
          ),
        });
      } else if (mode.kind === "spacing") {
        const nextLineH = clampNum(
          Math.round((pageY - mode.startTopMargin) / mode.lineIndex),
          24,
          88
        );
        latestUpdateRef.current({ lineHeight: nextLineH });
      } else if (mode.kind === "corner") {
        const maxLeft = PAGE_WIDTH - g.rightMargin - 240;
        latestUpdateRef.current({
          topMargin: clampNum(Math.round(pageY), 50, 380),
          leftMargin: clampNum(Math.round(pageX), 40, Math.max(80, maxLeft)),
        });
      }
    };

    const handlePointerUp = () => {
      if (dragModeRef.current) {
        dragModeRef.current = null;
        setActiveKind(null);
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, []);

  const beginDrag = (e: React.PointerEvent, mode: GuideDragMode) => {
    e.preventDefault();
    e.stopPropagation();
    dragModeRef.current = mode;
    setActiveKind(mode.kind);
  };

  const diagramOverlays = useMemo(() => {
    const maxWidth = Math.max(240, PAGE_WIDTH - geom.leftMargin - geom.rightMargin);
    return page.items
      .filter((item) => item.kind === "diagram")
      .map((item) => {
        if (item.kind !== "diagram") return null;
        return {
          blockId: item.blockId,
          built: buildSketchySvgDiagram(
            item.diagram,
            geom.leftMargin,
            item.y,
            maxWidth,
            item.height,
            profile,
            `${item.blockId}-p${page.pageNumber}`
          ),
        };
      })
      .filter(Boolean);
  }, [page, geom, profile]);

  const guideLinesY = useMemo(() => {
    if (!paperOptions.showAlignmentGuides) return [];
    const ys: number[] = [];
    for (
      let y = geom.topMargin;
      y <= PAGE_HEIGHT - geom.bottomMargin;
      y += geom.lineHeight
    ) {
      ys.push(Math.round(y));
    }
    return ys;
  }, [paperOptions.showAlignmentGuides, geom]);

  const isCustomPhoto =
    paperOptions.template === "custom-photo" && Boolean(paperOptions.customPaper);
  const displayWidth = Math.round(760 * zoom);
  const rightBoundaryX = PAGE_WIDTH - geom.rightMargin;
  const writingWidth = Math.max(120, rightBoundaryX - geom.leftMargin);
  const highlighted = activeKind ?? hoverKind;

  return (
    <div
      className={`relative mx-auto overflow-hidden rounded-sm border border-slate-300/80 bg-white shadow-[0_12px_36px_-12px_rgba(15,23,42,0.22)] ${
        paperOptions.showAlignmentGuides ? "select-none" : ""
      }`}
      style={{ width: `${displayWidth}px`, maxWidth: "100%" }}
    >
      <canvas
        ref={canvasRef}
        className="block h-auto w-full"
        aria-label={`Handwritten notebook page ${page.pageNumber} of ${totalPages}`}
      />

      {diagramOverlays.length > 0 && (
        <svg
          viewBox={`0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}`}
          className={`pointer-events-none absolute inset-0 h-full w-full mix-blend-multiply ${
            isCustomPhoto ? "opacity-95" : "opacity-96"
          }`}
          aria-label="Hand-sketched SVG diagrams"
        >
          {diagramOverlays.map((entry) => {
            if (!entry) return null;
            const { blockId, built } = entry;
            const runs = [
              built.titleRun,
              ...built.labels,
              ...(built.captionRun ? [built.captionRun] : []),
            ];
            return (
              <g key={blockId}>
                {built.strokes.map((s, si) => (
                  <path
                    key={`${blockId}-p-${si}`}
                    d={s.d}
                    fill="none"
                    stroke={s.stroke}
                    strokeWidth={s.strokeWidth}
                    strokeOpacity={s.opacity}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={s.dashed ? "8 6" : undefined}
                  />
                ))}
                {runs.map((run, ri) => (
                  <g key={`${blockId}-r-${ri}`}>
                    {run.glyphs.map((g, gi) => (
                      <text
                        key={`${blockId}-g-${ri}-${gi}`}
                        x={g.x}
                        y={g.y}
                        fontFamily={run.fontFamily}
                        fontSize={run.fontSize}
                        fill={run.color}
                        fillOpacity={g.opacity}
                        transform={`rotate(${g.rotate.toFixed(2)} ${g.x.toFixed(
                          2
                        )} ${g.y.toFixed(2)}) skewX(${(-run.slantDeg).toFixed(2)})`}
                      >
                        {g.char}
                      </text>
                    ))}
                  </g>
                ))}
              </g>
            );
          })}
        </svg>
      )}

      {/* Interactive Mouse-Draggable Line & Margin Alignment Grid Overlay */}
      {paperOptions.showAlignmentGuides && (
        <svg
          ref={guideSvgRef}
          viewBox={`0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}`}
          className="pointer-events-none absolute inset-0 h-full w-full"
          aria-label="Interactive line and margin alignment grid"
        >
          {/* Shaded outer non-writing margins */}
          <rect
            x={0}
            y={0}
            width={geom.leftMargin}
            height={PAGE_HEIGHT}
            fill="rgba(14, 165, 233, 0.06)"
          />
          <rect
            x={rightBoundaryX}
            y={0}
            width={geom.rightMargin}
            height={PAGE_HEIGHT}
            fill="rgba(14, 165, 233, 0.06)"
          />
          <rect
            x={geom.leftMargin}
            y={0}
            width={writingWidth}
            height={geom.topMargin}
            fill="rgba(14, 165, 233, 0.04)"
          />

          {/* Horizontal ruled baseline guides + mouse drag strips */}
          {guideLinesY.map((ly, idx) => {
            const isTopLine = idx === 0;
            const isActiveLine =
              (isTopLine && (highlighted === "top" || highlighted === "corner")) ||
              (!isTopLine && highlighted === "spacing");
            return (
              <g key={`guide-y-${idx}`}>
                <line
                  x1={geom.leftMargin}
                  y1={ly}
                  x2={rightBoundaryX}
                  y2={ly}
                  stroke={
                    isTopLine
                      ? isActiveLine
                        ? "#0369a1"
                        : "#0284c7"
                      : isActiveLine
                      ? "rgba(2, 132, 199, 0.85)"
                      : "rgba(2, 132, 199, 0.48)"
                  }
                  strokeWidth={isTopLine ? (isActiveLine ? 3.4 : 2.5) : isActiveLine ? 2.1 : 1.4}
                  strokeDasharray={isTopLine ? "10 6" : "6 6"}
                />
                {/* Interactive horizontal drag hit zone for lines 1..14 */}
                {idx <= 14 && (
                  <rect
                    x={geom.leftMargin + 16}
                    y={ly - 11}
                    width={Math.max(40, writingWidth - 32)}
                    height={22}
                    fill="transparent"
                    className="pointer-events-auto cursor-ns-resize touch-none"
                    onPointerEnter={() => setHoverKind(isTopLine ? "top" : "spacing")}
                    onPointerLeave={() =>
                      setHoverKind((prev) =>
                        prev === (isTopLine ? "top" : "spacing") ? null : prev
                      )
                    }
                    onPointerDown={(e) =>
                      beginDrag(
                        e,
                        isTopLine
                          ? { kind: "top" }
                          : {
                              kind: "spacing",
                              lineIndex: idx,
                              startTopMargin: geom.topMargin,
                            }
                      )
                    }
                  />
                )}
              </g>
            );
          })}

          {/* Left Margin Vertical Guide + Wide Mouse Grab Strip */}
          <line
            x1={geom.leftMargin}
            y1={0}
            x2={geom.leftMargin}
            y2={PAGE_HEIGHT}
            stroke={highlighted === "left" || highlighted === "corner" ? "#be123c" : "#e11d48"}
            strokeWidth={highlighted === "left" || highlighted === "corner" ? 3.4 : 2.2}
            strokeDasharray="10 6"
          />
          <rect
            x={geom.leftMargin - 14}
            y={0}
            width={28}
            height={PAGE_HEIGHT}
            fill="transparent"
            className="pointer-events-auto cursor-ew-resize touch-none"
            onPointerEnter={() => setHoverKind("left")}
            onPointerLeave={() =>
              setHoverKind((prev) => (prev === "left" ? null : prev))
            }
            onPointerDown={(e) => beginDrag(e, { kind: "left" })}
          />

          {/* Right Margin Vertical Guide + Wide Mouse Grab Strip */}
          <line
            x1={rightBoundaryX}
            y1={0}
            x2={rightBoundaryX}
            y2={PAGE_HEIGHT}
            stroke={highlighted === "right" ? "#0369a1" : "#0284c7"}
            strokeWidth={highlighted === "right" ? 3.4 : 2.2}
            strokeDasharray="10 6"
          />
          <rect
            x={rightBoundaryX - 14}
            y={0}
            width={28}
            height={PAGE_HEIGHT}
            fill="transparent"
            className="pointer-events-auto cursor-ew-resize touch-none"
            onPointerEnter={() => setHoverKind("right")}
            onPointerLeave={() =>
              setHoverKind((prev) => (prev === "right" ? null : prev))
            }
            onPointerDown={(e) => beginDrag(e, { kind: "right" })}
          />

          {/* Interactive Draggable Pill Handles */}
          <g fontFamily="'JetBrains Mono', monospace" fontSize={18} fontWeight={600}>
            {/* Top Offset Handle */}
            <g
              className="pointer-events-auto cursor-ns-resize touch-none"
              onPointerEnter={() => setHoverKind("top")}
              onPointerLeave={() =>
                setHoverKind((prev) => (prev === "top" ? null : prev))
              }
              onPointerDown={(e) => beginDrag(e, { kind: "top" })}
            >
              <rect
                x={geom.leftMargin + 22}
                y={Math.max(12, geom.topMargin - 28)}
                width={176}
                height={26}
                rx={5}
                fill={highlighted === "top" ? "#0369a1" : "rgba(2, 132, 199, 0.94)"}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              <text
                x={geom.leftMargin + 32}
                y={Math.max(30, geom.topMargin - 10)}
                fill="#ffffff"
              >
                Top {geom.topMargin}px ↕
              </text>
            </g>

            {/* Line Spacing Handle (placed cleanly on 2nd ruled line) */}
            {guideLinesY.length > 1 && (
              <g
                className="pointer-events-auto cursor-ns-resize touch-none"
                onPointerEnter={() => setHoverKind("spacing")}
                onPointerLeave={() =>
                  setHoverKind((prev) => (prev === "spacing" ? null : prev))
                }
                onPointerDown={(e) =>
                  beginDrag(e, {
                    kind: "spacing",
                    lineIndex: 1,
                    startTopMargin: geom.topMargin,
                  })
                }
              >
                <rect
                  x={Math.max(geom.leftMargin + 14, rightBoundaryX - 218)}
                  y={guideLinesY[1] - 13}
                  width={204}
                  height={26}
                  rx={5}
                  fill={highlighted === "spacing" ? "#0369a1" : "rgba(15, 23, 42, 0.86)"}
                  stroke="#ffffff"
                  strokeWidth={1.5}
                />
                <text
                  x={Math.max(geom.leftMargin + 24, rightBoundaryX - 208)}
                  y={guideLinesY[1] + 5}
                  fill="#ffffff"
                >
                  Lines {geom.lineHeight}px ↕
                </text>
              </g>
            )}

            {/* Left Margin Handle */}
            <g
              className="pointer-events-auto cursor-ew-resize touch-none"
              onPointerEnter={() => setHoverKind("left")}
              onPointerLeave={() =>
                setHoverKind((prev) => (prev === "left" ? null : prev))
              }
              onPointerDown={(e) => beginDrag(e, { kind: "left" })}
            >
              <rect
                x={Math.max(8, geom.leftMargin - 122)}
                y={64}
                width={116}
                height={26}
                rx={5}
                fill={highlighted === "left" ? "#be123c" : "rgba(225, 29, 72, 0.94)"}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              <text
                x={Math.max(16, geom.leftMargin - 112)}
                y={82}
                fill="#ffffff"
              >
                L {geom.leftMargin}px ↔
              </text>
            </g>

            {/* Right Margin Handle */}
            <g
              className="pointer-events-auto cursor-ew-resize touch-none"
              onPointerEnter={() => setHoverKind("right")}
              onPointerLeave={() =>
                setHoverKind((prev) => (prev === "right" ? null : prev))
              }
              onPointerDown={(e) => beginDrag(e, { kind: "right" })}
            >
              <rect
                x={Math.min(PAGE_WIDTH - 124, rightBoundaryX + 6)}
                y={64}
                width={116}
                height={26}
                rx={5}
                fill={highlighted === "right" ? "#0369a1" : "rgba(2, 132, 199, 0.94)"}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              <text
                x={Math.min(PAGE_WIDTH - 114, rightBoundaryX + 16)}
                y={82}
                fill="#ffffff"
              >
                R {geom.rightMargin}px ↔
              </text>
            </g>

            {/* Top-Left Grid Origin Corner Handle (moves Top & Left together) */}
            <g
              className="pointer-events-auto cursor-move touch-none"
              onPointerEnter={() => setHoverKind("corner")}
              onPointerLeave={() =>
                setHoverKind((prev) => (prev === "corner" ? null : prev))
              }
              onPointerDown={(e) => beginDrag(e, { kind: "corner" })}
            >
              <circle
                cx={geom.leftMargin}
                cy={geom.topMargin}
                r={highlighted === "corner" ? 15 : 12}
                fill="#ffffff"
                stroke="#e11d48"
                strokeWidth={3.5}
              />
              <circle cx={geom.leftMargin} cy={geom.topMargin} r={4} fill="#0284c7" />
            </g>
          </g>
        </svg>
      )}
    </div>
  );
};

export const HandwrittenPreview: React.FC<HandwrittenPreviewProps> = ({
  docTitle,
  blocks,
  profile,
  onChangeProfile,
  paperOptions,
  onChangePaperOptions,
  onBackToEditor,
}) => {
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState<"single" | "all">("single");
  const [zoom, setZoom] = useState(0.9);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [isAnalyzingPaper, setIsAnalyzingPaper] = useState(false);
  const [isRefiningWithAi, setIsRefiningWithAi] = useState(false);
  const [paperError, setPaperError] = useState<string | null>(null);
  const [customPaperReadyTick, setCustomPaperReadyTick] = useState(0);
  const customFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => setFontsLoaded(true));
    } else {
      setFontsLoaded(true);
    }
  }, []);

  useEffect(() => {
    const imgUrl = paperOptions.customPaper?.imageDataUrl;
    if (!imgUrl) return;
    let active = true;
    prepareCustomPaperCanvases(imgUrl)
      .then(() => {
        if (active) setCustomPaperReadyTick((t) => t + 1);
      })
      .catch(() => {
        // Handled on upload error banner if invalid
      });
    return () => {
      active = false;
    };
  }, [paperOptions.customPaper?.imageDataUrl]);

  const activeGrid = useMemo(
    () =>
      getPageGeometry(
        paperOptions.template,
        paperOptions.customPaper,
        paperOptions.gridOverride
      ),
    [paperOptions.template, paperOptions.customPaper, paperOptions.gridOverride]
  );

  const pages = useMemo(() => {
    return paginateBlocks(
      blocks,
      profile,
      paperOptions.template,
      paperOptions.customPaper,
      paperOptions.gridOverride
    );
    // Re-paginate once web fonts load or custom paper / mouse grid updates
  }, [
    blocks,
    profile,
    paperOptions.template,
    paperOptions.customPaper,
    paperOptions.gridOverride,
    fontsLoaded,
  ]);

  useEffect(() => {
    if (currentPage > pages.length) {
      setCurrentPage(pages.length);
    }
  }, [pages.length, currentPage]);

  const updateCustomPaper = (patch: Partial<CustomPaperConfig>) => {
    if (!paperOptions.customPaper) return;
    onChangePaperOptions({
      ...paperOptions,
      customPaper: {
        ...paperOptions.customPaper,
        ...patch,
      },
    });
  };

  const applyGridUpdate = (patch: Partial<PaperGridOverride>) => {
    const next: PaperGridOverride = {
      topMargin: patch.topMargin ?? activeGrid.topMargin,
      leftMargin: patch.leftMargin ?? activeGrid.leftMargin,
      rightMargin: patch.rightMargin ?? activeGrid.rightMargin,
      lineHeight: patch.lineHeight ?? activeGrid.lineHeight,
    };

    if (paperOptions.template === "custom-photo" && paperOptions.customPaper) {
      onChangePaperOptions({
        ...paperOptions,
        customPaper: {
          ...paperOptions.customPaper,
          ...next,
        },
      });
    } else {
      onChangePaperOptions({
        ...paperOptions,
        gridOverride: next,
      });
    }
  };

  const resetBuiltInGrid = () => {
    onChangePaperOptions({
      ...paperOptions,
      gridOverride: undefined,
    });
  };

  const handleCustomPaperUpload = async (file: File) => {
    const validTypes = new Set([
      "image/png",
      "image/jpeg",
      "image/jpg",
      "image/webp",
    ]);
    const extValid = /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!validTypes.has(file.type.toLowerCase()) && !extValid) {
      setPaperError("Please choose a .jpg, .png, or .webp blank page photo.");
      return;
    }

    setPaperError(null);
    setIsAnalyzingPaper(true);
    try {
      const detected = await detectCustomPaperGeometry(file);
      await prepareCustomPaperCanvases(detected.imageDataUrl);
      setCustomPaperReadyTick((t) => t + 1);
      onChangePaperOptions({
        ...paperOptions,
        template: "custom-photo",
        showAlignmentGuides: true,
        customPaper: detected,
      });
    } catch (err) {
      setPaperError(
        err instanceof Error
          ? err.message
          : "Could not process the uploaded page image."
      );
    } finally {
      setIsAnalyzingPaper(false);
      if (customFileInputRef.current) {
        customFileInputRef.current.value = "";
      }
    }
  };

  const handleRefineCustomPaperWithAi = async () => {
    const cp = paperOptions.customPaper;
    if (!cp) return;
    setPaperError(null);
    setIsRefiningWithAi(true);
    try {
      // Compress/normalize image to JPEG if it's large before sending to Vision API
      const response = await fetch(cp.imageDataUrl);
      const blob = await response.blob();
      const file = new File([blob], cp.fileName || "blank-page.jpg", {
        type: blob.type || "image/jpeg",
      });
      const compressed = await compressImageFileToDataUrl(file, 1024, 0.85);
      const result = await postJson<{
        topMargin: number;
        leftMargin: number;
        rightMargin: number;
        lineHeight: number;
        note: string;
      }>(
        "/api/analyze-paper",
        {
          imageBase64: compressed.dataUrl,
          mimeType: compressed.mimeType,
        },
        24000
      );

      onChangePaperOptions({
        ...paperOptions,
        template: "custom-photo",
        showAlignmentGuides: true,
        customPaper: {
          ...cp,
          topMargin: result.topMargin,
          leftMargin: result.leftMargin,
          rightMargin: result.rightMargin,
          lineHeight: result.lineHeight,
          detectedNote: result.note,
        },
      });
    } catch (err) {
      setPaperError(
        err instanceof Error
          ? err.message
          : "AI refinement timed out. Adjust the guide sliders directly instead."
      );
    } finally {
      setIsRefiningWithAi(false);
    }
  };

  const safeSlug =
    docTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "inkclone-notes";

  const ensurePaperPrepared = async () => {
    if (
      paperOptions.template === "custom-photo" &&
      paperOptions.customPaper
    ) {
      await prepareCustomPaperCanvases(paperOptions.customPaper.imageDataUrl);
    }
  };

  const renderOffscreenPage = (page: PaginatedPage): HTMLCanvasElement => {
    const canvas = document.createElement("canvas");
    renderPaginatedPageToCanvas(
      canvas,
      page,
      pages.length,
      profile,
      paperOptions,
      docTitle
    );
    return canvas;
  };

  const handleExportPdf = async () => {
    setIsExportingPdf(true);
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      await ensurePaperPrepared();
      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "pt",
        format: "a4",
        compress: true,
      });
      const pdfW = pdf.internal.pageSize.getWidth();
      const pdfH = pdf.internal.pageSize.getHeight();

      pages.forEach((page, index) => {
        if (index > 0) pdf.addPage();
        const canvas = renderOffscreenPage(page);
        const imgData = canvas.toDataURL("image/jpeg", 0.94);
        pdf.addImage(imgData, "JPEG", 0, 0, pdfW, pdfH, undefined, "FAST");
      });

      pdf.save(`${safeSlug}-handwritten.pdf`);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleExportCurrentPng = async () => {
    setIsExportingPng(true);
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      await ensurePaperPrepared();
      const targetPage = pages[currentPage - 1] || pages[0];
      if (!targetPage) return;
      const canvas = renderOffscreenPage(targetPage);
      const link = document.createElement("a");
      link.href = canvas.toDataURL("image/png");
      link.download = `${safeSlug}-page-${targetPage.pageNumber}.png`;
      link.click();
    } finally {
      setIsExportingPng(false);
    }
  };

  const handleExportAllPngs = async () => {
    setIsExportingPng(true);
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
      await ensurePaperPrepared();
      for (const page of pages) {
        const canvas = renderOffscreenPage(page);
        const link = document.createElement("a");
        link.href = canvas.toDataURL("image/png");
        link.download = `${safeSlug}-page-${page.pageNumber}.png`;
        link.click();
        await new Promise((r) => setTimeout(r, 140));
      }
    } finally {
      setIsExportingPng(false);
    }
  };

  const activePageObj = pages[currentPage - 1] || pages[0];
  const customPaper = paperOptions.customPaper;
  const isCustomActive =
    paperOptions.template === "custom-photo" && Boolean(customPaper);

  return (
    <div className="mx-auto w-full max-w-[1380px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Hidden Custom Blank Page File Input */}
      <input
        ref={customFileInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleCustomPaperUpload(f);
        }}
      />

      {/* Top Action Header */}
      <div className="mb-5 flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            Handwritten Notebook Preview & Export
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
            <span className="font-medium text-slate-700">{docTitle}</span>
            <span aria-hidden="true">·</span>
            <span>
              {pages.length} {pages.length === 1 ? "page" : "pages"}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {PAGE_WIDTH} × {PAGE_HEIGHT} px A4 render
            </span>
            {isCustomActive && customPaper && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-700">
                  Custom sheet: {customPaper.fileName}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onBackToEditor}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            Edit Blocks
          </button>

          <button
            type="button"
            onClick={handleExportCurrentPng}
            disabled={isExportingPng || pages.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <ImageDown className="h-4 w-4" />
            Save Page PNG
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={isExportingPdf || pages.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isExportingPdf ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileDown className="h-4 w-4" />
            )}
            Download PDF ({pages.length}p)
          </button>
        </div>
      </div>

      {/* Main Split: Left Paper & Ink Controls + Right Notebook Stage */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left Settings Rail */}
        <aside className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 lg:sticky lg:top-6 lg:col-span-4 xl:col-span-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Notebook Paper Style
            </h2>
            <div className="mt-2.5 space-y-2">
              {PAPER_TEMPLATES.map((tpl) => {
                const active = paperOptions.template === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() =>
                      onChangePaperOptions({
                        ...paperOptions,
                        template: tpl.id,
                        gridOverride: undefined,
                      })
                    }
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      active
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-[#FAF9F6] text-slate-800 hover:border-slate-300"
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold">{tpl.label}</p>
                      <p
                        className={`text-[11px] ${
                          active ? "text-slate-300" : "text-slate-500"
                        }`}
                      >
                        {tpl.desc}
                      </p>
                    </div>
                  </button>
                );
              })}

              {/* Stored Custom Blank Page Selector Card (if uploaded) */}
              {customPaper && (
                <div
                  className={`rounded-lg border transition-colors ${
                    isCustomActive
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-[#FAF9F6] text-slate-800 hover:border-slate-300"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onChangePaperOptions({
                        ...paperOptions,
                        template: "custom-photo",
                      })
                    }
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left"
                  >
                    <img
                      src={customPaper.imageDataUrl}
                      alt="Uploaded blank notebook sheet preview"
                      referrerPolicy="no-referrer"
                      className="h-10 w-8 shrink-0 rounded-xs border border-slate-300/60 object-cover bg-white"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold">
                        My Custom Page
                      </p>
                      <p
                        className={`truncate text-[11px] ${
                          isCustomActive ? "text-slate-300" : "text-slate-500"
                        }`}
                      >
                        {customPaper.fileName}
                      </p>
                    </div>
                  </button>
                  <div
                    className={`flex items-center justify-between border-t px-3 py-1.5 text-[11px] ${
                      isCustomActive
                        ? "border-slate-700 text-slate-300"
                        : "border-slate-200 text-slate-500"
                    }`}
                  >
                    <span className="truncate pr-2 tabular-nums">
                      {customPaper.lineHeight}px lines
                    </span>
                    <button
                      type="button"
                      onClick={() => customFileInputRef.current?.click()}
                      disabled={isAnalyzingPaper}
                      className={`font-medium underline-offset-2 hover:underline whitespace-nowrap shrink-0 ${
                        isCustomActive ? "text-white" : "text-slate-700"
                      }`}
                    >
                      Replace Photo
                    </button>
                  </div>
                </div>
              )}

              {/* Upload My Own Blank Page Card */}
              <button
                type="button"
                onClick={() => customFileInputRef.current?.click()}
                disabled={isAnalyzingPaper}
                className="flex w-full items-center gap-2.5 rounded-lg border border-dashed border-slate-300 bg-[#FAF9F6] px-3 py-2.5 text-left text-slate-800 transition-colors hover:border-slate-500 hover:bg-slate-50 disabled:opacity-60"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700">
                  {isAnalyzingPaper ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900">
                    {isAnalyzingPaper
                      ? "Detecting Ruled Lines..."
                      : "Upload My Own Blank Page"}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Photo or scan (.jpg, .png, .webp)
                  </p>
                </div>
              </button>

              {paperError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{paperError}</span>
                </div>
              )}
            </div>
          </div>

          {/* Line Grid Alignment & Photo Lighting Controls */}
          {(isCustomActive || paperOptions.showAlignmentGuides) && (
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {isCustomActive ? "Line Alignment & Lighting" : "Line Grid Alignment"}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onChangePaperOptions({
                      ...paperOptions,
                      showAlignmentGuides: !paperOptions.showAlignmentGuides,
                    })
                  }
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    paperOptions.showAlignmentGuides
                      ? "border-sky-600 bg-sky-50 text-sky-800"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  {paperOptions.showAlignmentGuides ? "Hide Guides" : "Show Guides"}
                </button>
              </div>

              {isCustomActive && customPaper?.detectedNote && (
                <p className="text-[11px] leading-relaxed text-slate-500">
                  {customPaper.detectedNote}
                </p>
              )}

              {isCustomActive && customPaper && (
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-[#FAF9F6] px-3 py-2 text-xs text-slate-800">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Sun className="h-3.5 w-3.5 text-amber-600" />
                    Auto-Balance Page Lighting
                  </span>
                  <input
                    type="checkbox"
                    checked={customPaper.autoBalanceLighting}
                    onChange={(e) =>
                      updateCustomPaper({ autoBalanceLighting: e.target.checked })
                    }
                    className="h-4 w-4 accent-slate-900"
                  />
                </label>
              )}

              <label className="block">
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-600">Top Offset</span>
                  <span className="font-mono text-slate-800 tabular-nums">
                    {activeGrid.topMargin} px
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={380}
                  step={1}
                  value={activeGrid.topMargin}
                  onChange={(e) =>
                    applyGridUpdate({ topMargin: Number(e.target.value) })
                  }
                  className="h-1.5 w-full cursor-pointer accent-slate-900"
                />
              </label>

              <label className="block">
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-600">Left Margin</span>
                  <span className="font-mono text-slate-800 tabular-nums">
                    {activeGrid.leftMargin} px
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={360}
                  step={1}
                  value={activeGrid.leftMargin}
                  onChange={(e) =>
                    applyGridUpdate({ leftMargin: Number(e.target.value) })
                  }
                  className="h-1.5 w-full cursor-pointer accent-slate-900"
                />
              </label>

              <label className="block">
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-600">Right Margin</span>
                  <span className="font-mono text-slate-800 tabular-nums">
                    {activeGrid.rightMargin} px
                  </span>
                </div>
                <input
                  type="range"
                  min={30}
                  max={320}
                  step={1}
                  value={activeGrid.rightMargin}
                  onChange={(e) =>
                    applyGridUpdate({ rightMargin: Number(e.target.value) })
                  }
                  className="h-1.5 w-full cursor-pointer accent-slate-900"
                />
              </label>

              <label className="block">
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-600">Line Spacing</span>
                  <span className="font-mono text-slate-800 tabular-nums">
                    {activeGrid.lineHeight} px
                  </span>
                </div>
                <input
                  type="range"
                  min={24}
                  max={88}
                  step={1}
                  value={activeGrid.lineHeight}
                  onChange={(e) =>
                    applyGridUpdate({ lineHeight: Number(e.target.value) })
                  }
                  className="h-1.5 w-full cursor-pointer accent-slate-900"
                />
              </label>

              {!isCustomActive && paperOptions.gridOverride && (
                <button
                  type="button"
                  onClick={resetBuiltInGrid}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Default Sheet Grid
                </button>
              )}

              {isCustomActive && customPaper && (
                <button
                  type="button"
                  onClick={handleRefineCustomPaperWithAi}
                  disabled={isRefiningWithAi}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  {isRefiningWithAi ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {isRefiningWithAi
                    ? "Analyzing Sheet with AI..."
                    : "Refine Lines with AI"}
                </button>
              )}
            </div>
          )}

          <div className="border-t border-slate-200 pt-4">
            <h3 className="mb-2.5 text-sm font-semibold text-slate-900">
              Paper & Texture Options
            </h3>
            <div className="space-y-2.5">
              <label className="flex cursor-pointer items-center justify-between text-xs text-slate-700">
                <span>Subtle Paper Fiber Grain</span>
                <input
                  type="checkbox"
                  checked={paperOptions.paperGrain}
                  onChange={(e) =>
                    onChangePaperOptions({
                      ...paperOptions,
                      paperGrain: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-slate-900"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between text-xs text-slate-700">
                <span>Ambient Desk Lighting</span>
                <input
                  type="checkbox"
                  checked={paperOptions.ambientLighting}
                  onChange={(e) =>
                    onChangePaperOptions({
                      ...paperOptions,
                      ambientLighting: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-slate-900"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between text-xs text-slate-700">
                <span>Handwritten Page Numbers</span>
                <input
                  type="checkbox"
                  checked={paperOptions.showPageNumbers}
                  onChange={(e) =>
                    onChangePaperOptions({
                      ...paperOptions,
                      showPageNumbers: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-slate-900"
                />
              </label>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Quick Pen Adjustments
            </h3>

            <label className="block">
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-600">Pen Thickness</span>
                <span className="font-mono text-slate-800 tabular-nums">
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
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-600">Natural Messiness</span>
                <span className="font-mono text-slate-800 tabular-nums">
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
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-600">Connection Flow</span>
                <span className="font-mono text-slate-800 tabular-nums">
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
          </div>

          {pages.length > 1 && (
            <div className="border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={handleExportAllPngs}
                disabled={isExportingPng}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Download All {pages.length} Pages (PNG)
              </button>
            </div>
          )}
        </aside>

        {/* Right Preview Stage */}
        <section className="rounded-xl border border-slate-200 bg-[#ECEAE4] lg:col-span-8 xl:col-span-9">
          {/* Stage Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-300/70 bg-white/90 px-4 py-2.5 rounded-t-xl">
            {/* View Mode */}
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode("single")}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === "single"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Single Page
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("all")}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === "all"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  All Pages ({pages.length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => customFileInputRef.current?.click()}
                disabled={isAnalyzingPaper}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isAnalyzingPaper ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {customPaper ? "Replace Blank Page" : "Upload Blank Page"}
              </button>

              <button
                type="button"
                onClick={() =>
                  onChangePaperOptions({
                    ...paperOptions,
                    showAlignmentGuides: !paperOptions.showAlignmentGuides,
                  })
                }
                aria-pressed={Boolean(paperOptions.showAlignmentGuides)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  paperOptions.showAlignmentGuides
                    ? "border-sky-600 bg-sky-50 text-sky-800"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Adjust Line Guides
              </button>
            </div>

            {/* Page Navigation */}
            {viewMode === "single" && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                  className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-2 text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                  Page {currentPage} of {pages.length}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= pages.length}
                  onClick={() =>
                    setCurrentPage((p) => Math.min(pages.length, p + 1))
                  }
                  aria-label="Next page"
                  className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Zoom Controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))
                }
                aria-label="Zoom out"
                className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="w-12 text-center font-mono text-xs text-slate-700 tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.min(1.3, Number((z + 0.1).toFixed(2))))
                }
                aria-label="Zoom in"
                className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Mouse-Drag Guide Helper Strip */}
          {paperOptions.showAlignmentGuides && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-200 bg-sky-50/90 px-4 py-2 text-xs text-sky-900">
              <span>
                Drag the colored lines or pill handles directly on the sheet with your mouse to adjust Top Offset, Left/Right Margins, and Line Spacing.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {!isCustomActive && paperOptions.gridOverride && (
                  <button
                    type="button"
                    onClick={resetBuiltInGrid}
                    className="inline-flex items-center gap-1 rounded border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:bg-sky-100 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Grid
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onChangePaperOptions({
                      ...paperOptions,
                      showAlignmentGuides: false,
                    })
                  }
                  className="rounded bg-sky-700 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-sky-800 whitespace-nowrap"
                >
                  Done
                </button>
              </div>
            </div>
          )}

          {/* Notebook Sheets Viewport */}
          <div className="workspace-scroll max-h-[82vh] overflow-auto p-5 sm:p-8">
            {viewMode === "single" ? (
              activePageObj && (
                <NotebookPageCanvas
                  page={activePageObj}
                  totalPages={pages.length}
                  profile={profile}
                  paperOptions={paperOptions}
                  docTitle={docTitle}
                  zoom={zoom}
                  customPaperReadyTick={customPaperReadyTick}
                  onUpdateGrid={applyGridUpdate}
                />
              )
            ) : (
              <div className="space-y-8">
                {pages.map((p) => (
                  <div key={p.pageNumber}>
                    <p className="mb-2 text-center font-mono text-xs text-slate-500 tabular-nums">
                      Page {p.pageNumber} of {pages.length}
                    </p>
                    <NotebookPageCanvas
                      page={p}
                      totalPages={pages.length}
                      profile={profile}
                      paperOptions={paperOptions}
                      docTitle={docTitle}
                      zoom={zoom}
                      customPaperReadyTick={customPaperReadyTick}
                      onUpdateGrid={applyGridUpdate}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

