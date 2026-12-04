import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckSquare,
  Download,
  FileText,
  GitMerge,
  Image as ImageIcon,
  Layers,
  ListChecks,
  Loader2,
  PenTool,
  Plus,
  RefreshCw,
  Scissors,
  Sparkles,
  Square,
  Table2,
  Trash2,
  Type as TypeIcon,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import type {
  BlockType,
  DiagramSpec,
  ExtractedPdfLine,
  ExtractedPdfPage,
  HandwritingProfile,
  NoteBlock,
  TableSpec,
} from "../types/notes";
import { buildBlocksFromExtractedPages, parsePdfFile } from "../lib/pdfParser";
import {
  paginateBlocks,
  parsePipeTextToTableSpec,
  renderTablePreviewCanvas,
} from "../lib/handwritingEngine";
import {
  exportDiagramToSvgString,
  resolveBodyInkHex,
} from "../lib/sketchSvgEngine";
import { postJson } from "../lib/apiClient";
import { RoughDiagramSvg } from "./RoughDiagramSvg";

interface PdfBlockEditorProps {
  docTitle: string;
  onChangeDocTitle: (title: string) => void;
  blocks: NoteBlock[];
  onChangeBlocks: (blocks: NoteBlock[]) => void;
  pdfPages: ExtractedPdfPage[];
  onChangePdfPages: (pages: ExtractedPdfPage[]) => void;
  profile: HandwritingProfile;
  onLoadDemo: () => void;
  onBack: () => void;
  onContinue: () => void;
}

type EditorViewMode = "blocks" | "full-document";

interface TextSelectionState {
  blockId: string;
  start: number;
  end: number;
  selectedText: string;
}

const MiniDiagramPreview: React.FC<{
  diagram: DiagramSpec;
  profile: HandwritingProfile;
  blockId: string;
}> = ({ diagram, profile, blockId }) => {
  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-[#fcfaf2]">
      <RoughDiagramSvg
        diagram={diagram}
        profile={profile}
        seedKey={blockId}
        width={720}
        height={310}
        className="block h-auto w-full max-w-[680px]"
      />
    </div>
  );
};

const HandwrittenTablePreview: React.FC<{
  table: TableSpec;
  profile: HandwritingProfile;
  blockId: string;
}> = ({ table, profile, blockId }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const draw = () => {
      if (!cancelled && canvasRef.current) {
        renderTablePreviewCanvas(canvasRef.current, table, profile, blockId);
      }
    };
    draw();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(draw);
    }
    return () => {
      cancelled = true;
    };
  }, [table, profile, blockId]);

  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-[#fcfaf2]">
      <canvas
        ref={canvasRef}
        className="block h-auto w-full max-w-[740px]"
        aria-label={`Handwritten table preview: ${table.title || "Study Table"}`}
      />
    </div>
  );
};

function buildVirtualPagesFromBlocks(blocks: NoteBlock[]): ExtractedPdfPage[] {
  const byPage = new Map<number, NoteBlock[]>();
  for (const blk of blocks) {
    if (blk.type === "diagram" || blk.type === "table") continue;
    const p = blk.sourcePage && blk.sourcePage > 0 ? blk.sourcePage : 1;
    const list = byPage.get(p) || [];
    list.push(blk);
    byPage.set(p, list);
  }
  const sortedPageNums = Array.from(byPage.keys()).sort((a, b) => a - b);
  return sortedPageNums.map((pageNum) => {
    const pageBlocks = byPage.get(pageNum) || [];
    const lines: ExtractedPdfLine[] = [];
    for (const blk of pageBlocks) {
      const splitLines = blk.content
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const txt of splitLines) {
        lines.push({
          id: `virt-p${pageNum}-l${lines.length}`,
          text: txt,
          avgFontSize: blk.type === "heading" ? 14 : 11,
          isBold: blk.type === "heading",
          isHeadingLikely: blk.type === "heading",
          assignedType: blk.type === "heading" ? "heading" : "body",
        });
      }
    }
    return {
      pageNumber: pageNum,
      text: lines.map((l) => l.text).join("\n"),
      hasGraphics: false,
      lines,
    };
  });
}

function tableToPipeString(table: TableSpec): string {
  return [
    table.headers.join(" | "),
    ...table.rows.map((r) => r.join(" | ")),
  ].join("\n");
}

function insertVisualBlockAtSourcePage(
  list: NoteBlock[],
  visualBlock: NoteBlock
): NoteBlock[] {
  const sp = visualBlock.sourcePage;
  if (!sp) return [...list, visualBlock];
  let lastIdxForPage = -1;
  for (let i = 0; i < list.length; i++) {
    const blkPage = list[i].sourcePage || 1;
    if (blkPage <= sp) {
      lastIdxForPage = i;
    }
  }
  const copy = [...list];
  if (lastIdxForPage === -1) {
    copy.unshift(visualBlock);
  } else {
    copy.splice(lastIdxForPage + 1, 0, visualBlock);
  }
  return copy;
}

export const PdfBlockEditor: React.FC<PdfBlockEditorProps> = ({
  docTitle,
  onChangeDocTitle,
  blocks,
  onChangeBlocks,
  pdfPages,
  onChangePdfPages,
  profile,
  onLoadDemo,
  onBack,
  onContinue,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isParsingPdf, setIsParsingPdf] = useState(false);
  const [isStructuringAi, setIsStructuringAi] = useState(false);
  const [aiProgressLabel, setAiProgressLabel] = useState<string | null>(null);
  const [generatingFigurePage, setGeneratingFigurePage] = useState<number | null>(
    null
  );
  const [extractingTablePage, setExtractingTablePage] = useState<number | null>(
    null
  );
  const [ocrBusyPage, setOcrBusyPage] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pastedText, setPastedText] = useState("");
  const [viewMode, setViewMode] = useState<EditorViewMode>("blocks");
  const [activePageFilter, setActivePageFilter] = useState<number | "all">("all");
  const [selectedBlockIds, setSelectedBlockIds] = useState<Set<string>>(
    () => new Set()
  );
  const [textSelection, setTextSelection] = useState<TextSelectionState | null>(
    null
  );
  const [hasPendingLineSync, setHasPendingLineSync] = useState(false);
  const [lastClickedLineRef, setLastClickedLineRef] = useState<{
    pageNumber: number;
    lineIdx: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const latestBlocksRef = useRef<NoteBlock[]>(blocks);
  latestBlocksRef.current = blocks;
  const latestPagesRef = useRef<ExtractedPdfPage[]>(pdfPages);
  latestPagesRef.current = pdfPages;

  const bodyInkHex = resolveBodyInkHex(profile);
  const headingInkHex = "#1a1a1d";

  const headingCount = blocks.filter((b) => b.type === "heading").length;
  const bodyCount = blocks.filter((b) => b.type === "body").length;
  const tableCount = blocks.filter((b) => b.type === "table").length;
  const diagramCount = blocks.filter((b) => b.type === "diagram").length;
  const estimatedPages = Math.max(
    1,
    paginateBlocks(blocks, profile, "classic-ruled").length
  );

  // Determine all available PDF pages (from parsed PDF or derived from blocks)
  const effectivePages = useMemo<ExtractedPdfPage[]>(() => {
    if (pdfPages.length > 0) {
      return pdfPages.map((p) => {
        if (p.lines && p.lines.length > 0) return p;
        const lines: ExtractedPdfLine[] = p.text
          .split(/\r?\n/)
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t, idx) => ({
            id: `p${p.pageNumber}-l${idx}`,
            text: t,
            avgFontSize: 11,
            isBold: false,
            isHeadingLikely: false,
            assignedType: "body",
          }));
        return { ...p, lines };
      });
    }
    return buildVirtualPagesFromBlocks(blocks);
  }, [pdfPages, blocks]);

  const availablePageNumbers = useMemo<number[]>(() => {
    const nums = new Set<number>();
    for (const p of effectivePages) nums.add(p.pageNumber);
    for (const b of blocks) {
      if (b.sourcePage && b.sourcePage > 0) nums.add(b.sourcePage);
    }
    return Array.from(nums).sort((a, b) => a - b);
  }, [effectivePages, blocks]);

  const visibleBlocksWithIndex = useMemo(() => {
    return blocks
      .map((block, index) => ({ block, index }))
      .filter(({ block }) => {
        if (activePageFilter === "all") return true;
        return (block.sourcePage || 1) === activePageFilter;
      });
  }, [blocks, activePageFilter]);

  const visiblePages = useMemo(() => {
    if (activePageFilter === "all") return effectivePages;
    return effectivePages.filter((p) => p.pageNumber === activePageFilter);
  }, [effectivePages, activePageFilter]);

  const generateDiagramForBlock = async (
    blockId: string,
    conceptText: string,
    title?: string,
    imageBase64?: string
  ) => {
    onChangeBlocks(
      latestBlocksRef.current.map((b) =>
        b.id === blockId ? { ...b, isGeneratingDiagram: true } : b
      )
    );
    try {
      const data = await postJson<{
        title?: string;
        caption?: string;
        elements?: DiagramSpec["elements"];
      }>("/api/generate-diagram", {
        conceptText,
        title,
        imageBase64,
        mimeType: imageBase64 ? "image/jpeg" : undefined,
      });
      onChangeBlocks(
        latestBlocksRef.current.map((b) =>
          b.id === blockId
            ? {
                ...b,
                type: "diagram",
                isGeneratingDiagram: false,
                diagram: {
                  title: data.title || "Concept Sketch",
                  caption: data.caption,
                  elements: data.elements || [],
                },
              }
            : b
        )
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not generate diagram."
      );
      onChangeBlocks(
        latestBlocksRef.current.map((b) =>
          b.id === blockId ? { ...b, isGeneratingDiagram: false } : b
        )
      );
    }
  };

  const convertFigurePagesSequential = async (
    pagesToConvert: ExtractedPdfPage[],
    maxAutoCount = 5
  ) => {
    const subset = pagesToConvert.slice(0, maxAutoCount);
    if (subset.length === 0) return;

    setIsStructuringAi(true);
    try {
      for (let i = 0; i < subset.length; i++) {
        const page = subset[i];
        if (!page.thumbnailDataUrl) continue;
        setAiProgressLabel(
          `Converting PDF diagram on page ${page.pageNumber} (${i + 1}/${subset.length})...`
        );
        try {
          const data = await postJson<{
            title?: string;
            caption?: string;
            elements?: DiagramSpec["elements"];
          }>("/api/generate-diagram", {
            conceptText: `Extract and convert the main figure or diagram on page ${page.pageNumber} into a clean student-style sketch. ${page.figureHint ? `Caption: ${page.figureHint}. ` : ""}Context: ${page.text.slice(0, 600)}`,
            title: page.figureHint || `Figure from Page ${page.pageNumber}`,
            imageBase64: page.thumbnailDataUrl,
            mimeType: "image/jpeg",
          });

          const diagramBlock: NoteBlock = {
            id: `fig-${page.pageNumber}-${Date.now()}`,
            type: "diagram",
            content:
              page.figureHint ||
              `Hand-drawn diagram extracted from PDF page ${page.pageNumber}`,
            sourcePage: page.pageNumber,
            diagram: {
              title:
                data.title ||
                page.figureHint ||
                `Page ${page.pageNumber} Diagram`,
              caption: data.caption,
              elements: data.elements || [],
            },
          };

          const updated = insertVisualBlockAtSourcePage(
            latestBlocksRef.current,
            diagramBlock
          );
          latestBlocksRef.current = updated;
          onChangeBlocks(updated);
        } catch {
          // Continue cleanly if an individual figure fails so the rest of the PDF remains intact
        }
      }
    } finally {
      setIsStructuringAi(false);
      setAiProgressLabel(null);
    }
  };

  const runOcrOnPage = async (
    page: ExtractedPdfPage,
    fileNameHint: string,
    setDocTitleIfFirst = false
  ): Promise<boolean> => {
    if (!page.thumbnailDataUrl) return false;
    const data = await postJson<{
      title?: string;
      blocks?: Array<{
        type: BlockType;
        content: string;
        diagramTitle?: string;
        table?: TableSpec;
        sourcePage?: number;
      }>;
      rawLines?: Array<{ text: string; isHeading: boolean }>;
    }>(
      "/api/ocr-pdf-page",
      {
        pageNumber: page.pageNumber,
        imageBase64: page.thumbnailDataUrl,
        mimeType: "image/jpeg",
        fileName: fileNameHint,
      },
      32000
    );

    if (setDocTitleIfFirst && data.title && data.title.trim()) {
      onChangeDocTitle(data.title.trim());
    }

    const ocrBlocksRaw = Array.isArray(data.blocks) ? data.blocks : [];
    const ocrRawLines = Array.isArray(data.rawLines) ? data.rawLines : [];

    // Update page lines & text so Full Document Line Picker works on scanned pages
    const extractedLines: ExtractedPdfLine[] = ocrRawLines.map((ln, idx) => ({
      id: `ocr-p${page.pageNumber}-l${idx}`,
      text: ln.text,
      avgFontSize: ln.isHeading ? 14 : 11,
      isBold: ln.isHeading,
      isHeadingLikely: ln.isHeading,
      assignedType: ln.isHeading ? "heading" : "body",
    }));
    const joinedText = extractedLines.map((l) => l.text).join("\n");
    const ocrTableCount = ocrBlocksRaw.filter((b) => b.type === "table").length;

    const updatedPages = latestPagesRef.current.map((p) =>
      p.pageNumber === page.pageNumber
        ? {
            ...p,
            text: joinedText || p.text,
            lines: extractedLines.length > 0 ? extractedLines : p.lines,
            detectedTableCount: Math.max(p.detectedTableCount || 0, ocrTableCount),
          }
        : p
    );
    latestPagesRef.current = updatedPages;
    onChangePdfPages(updatedPages);

    if (ocrBlocksRaw.length === 0) return false;

    const newBlocks: NoteBlock[] = ocrBlocksRaw.map((b, idx) => {
      const resolvedTable =
        b.type === "table"
          ? b.table && b.table.headers.length > 0
            ? b.table
            : parsePipeTextToTableSpec(b.content)
          : undefined;
      return {
        id: `ocr-${page.pageNumber}-${Date.now()}-${idx}`,
        type: b.type,
        content: resolvedTable ? tableToPipeString(resolvedTable) : b.content,
        table: resolvedTable,
        sourcePage: page.pageNumber,
        isGeneratingDiagram: b.type === "diagram",
        diagram:
          b.type === "diagram"
            ? {
                title: b.diagramTitle || `Page ${page.pageNumber} Diagram`,
                elements: [],
              }
            : undefined,
      };
    });

    // Replace previous blocks for this scanned page while keeping all other pages intact in reading order
    const otherBlocks = latestBlocksRef.current.filter(
      (b) => b.sourcePage !== page.pageNumber
    );
    let merged = otherBlocks;
    for (const nb of newBlocks) {
      merged = insertVisualBlockAtSourcePage(merged, nb);
    }
    latestBlocksRef.current = merged;
    onChangeBlocks(merged);

    // Sketch any diagrams found inside the scanned page using the page snapshot
    for (const diagBlk of newBlocks.filter((b) => b.type === "diagram")) {
      try {
        const diagData = await postJson<{
          title?: string;
          caption?: string;
          elements?: DiagramSpec["elements"];
        }>("/api/generate-diagram", {
          conceptText: diagBlk.content,
          title: diagBlk.diagram?.title,
          imageBase64: page.thumbnailDataUrl,
          mimeType: "image/jpeg",
        });
        const withSketch = latestBlocksRef.current.map((item) =>
          item.id === diagBlk.id
            ? {
                ...item,
                isGeneratingDiagram: false,
                diagram: {
                  title: diagData.title || diagBlk.diagram?.title || "Concept Sketch",
                  caption: diagData.caption,
                  elements: diagData.elements || [],
                },
              }
            : item
        );
        latestBlocksRef.current = withSketch;
        onChangeBlocks(withSketch);
      } catch {
        const stopped = latestBlocksRef.current.map((item) =>
          item.id === diagBlk.id ? { ...item, isGeneratingDiagram: false } : item
        );
        latestBlocksRef.current = stopped;
        onChangeBlocks(stopped);
      }
    }

    return true;
  };

  const ocrScannedPagesSequential = async (
    scannedPages: ExtractedPdfPage[],
    fileNameHint: string,
    maxAutoCount = 10
  ) => {
    const subset = scannedPages.filter((p) => p.thumbnailDataUrl).slice(0, maxAutoCount);
    if (subset.length === 0) return;

    setIsStructuringAi(true);
    let extractedAny = false;
    try {
      for (let i = 0; i < subset.length; i++) {
        const page = subset[i];
        setAiProgressLabel(
          `Reading scanned PDF page ${page.pageNumber} (${i + 1}/${subset.length})...`
        );
        try {
          const ok = await runOcrOnPage(page, fileNameHint, i === 0);
          if (ok) extractedAny = true;
        } catch {
          // Continue to remaining scanned pages cleanly
        }
      }
      if (!extractedAny && latestBlocksRef.current.length === 0) {
        setErrorMsg(
          "Could not read readable text from these PDF pages. Try uploading a clearer PDF or use Paste Text."
        );
      }
    } finally {
      setIsStructuringAi(false);
      setAiProgressLabel(null);
    }
  };

  const handleOcrSinglePage = async (page: ExtractedPdfPage) => {
    if (!page.thumbnailDataUrl) return;
    setErrorMsg(null);
    setOcrBusyPage(page.pageNumber);
    try {
      await runOcrOnPage(page, docTitle || "Document", false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : `Could not read text on PDF page ${page.pageNumber}.`
      );
    } finally {
      setOcrBusyPage(null);
    }
  };

  const handlePdfUpload = async (file: File) => {
    setErrorMsg(null);
    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setErrorMsg("Please upload a valid .pdf document.");
      return;
    }

    setIsParsingPdf(true);
    try {
      const parsed = await parsePdfFile(file);
      const cleanName = parsed.fileName.replace(/\.pdf$/i, "");
      onChangeDocTitle(cleanName);
      latestPagesRef.current = parsed.pages;
      onChangePdfPages(parsed.pages);
      latestBlocksRef.current = parsed.initialBlocks;
      onChangeBlocks(parsed.initialBlocks);
      setActivePageFilter("all");
      setSelectedBlockIds(new Set());
      setTextSelection(null);
      setHasPendingLineSync(false);

      const scannedPages = parsed.pages.filter(
        (p) => !p.text.trim() && p.thumbnailDataUrl
      );
      const textGraphicPages = parsed.pages.filter(
        (p) =>
          p.text.trim().length > 0 &&
          p.hasGraphics &&
          p.thumbnailDataUrl &&
          (!p.detectedTableCount || Boolean(p.figureHint))
      );

      setIsParsingPdf(false);

      // Automatically OCR scanned/image/outlined PDF pages into full headings, body, tables, and diagrams
      if (scannedPages.length > 0) {
        await ocrScannedPagesSequential(scannedPages, cleanName, 10);
      } else if (parsed.initialBlocks.length === 0) {
        setErrorMsg(
          "This PDF contained no extractable text or page images. You can paste study text directly using Paste Text."
        );
      }

      // Automatically convert embedded figures on selectable-text pages into hand-sketched SVG diagrams
      if (textGraphicPages.length > 0) {
        await convertFigurePagesSequential(textGraphicPages, 5);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to parse the uploaded PDF file."
      );
    } finally {
      setIsParsingPdf(false);
    }
  };

  const handleAiRefineDocument = async () => {
    setErrorMsg(null);
    const prevTablesByPage = new Map<number, NoteBlock[]>();
    for (const blk of latestBlocksRef.current) {
      if (blk.type === "table") {
        const sp = blk.sourcePage || 1;
        const arr = prevTablesByPage.get(sp) || [];
        arr.push(blk);
        prevTablesByPage.set(sp, arr);
      }
    }

    const blocksByPageText = (pageNum: number) =>
      latestBlocksRef.current
        .filter((b) => (b.sourcePage || 1) === pageNum)
        .map((b) =>
          b.type === "table"
            ? tableToPipeString(b.table || parsePipeTextToTableSpec(b.content))
            : b.content
        )
        .join("\n\n");

    const sourcePages =
      latestPagesRef.current.length > 0
        ? latestPagesRef.current.map((p) => {
            const editedText = blocksByPageText(p.pageNumber);
            const hasPageTables = prevTablesByPage.has(p.pageNumber);
            return {
              pageNumber: p.pageNumber,
              text: hasPageTables && editedText.trim() ? editedText : p.text,
            };
          })
        : [
            {
              pageNumber: 1,
              text: latestBlocksRef.current
                .map((b) =>
                  b.type === "table"
                    ? tableToPipeString(b.table || parsePipeTextToTableSpec(b.content))
                    : b.content
                )
                .join("\n\n"),
            },
          ];

    const nonEmptyPages = sourcePages.filter((p) => p.text.trim().length > 0);
    if (nonEmptyPages.length === 0) {
      const scannedWithImages = latestPagesRef.current.filter(
        (p) => p.thumbnailDataUrl
      );
      if (scannedWithImages.length > 0) {
        await ocrScannedPagesSequential(scannedWithImages, docTitle || "Document", 10);
        return;
      }
      setErrorMsg("Upload a PDF or add study text before refining.");
      return;
    }

    setIsStructuringAi(true);
    try {
      // Preserve any natively detected tables if Gemini doesn't return tables for a page,
      // while allowing AI to also extract tables & diagrams cleanly across all batches
      const BATCH_SIZE = 3;
      const allStructuredRaw: Array<{
        type: BlockType;
        content: string;
        diagramTitle?: string;
        table?: TableSpec;
        sourcePage: number;
      }> = [];
      let detectedTitle = docTitle;

      for (let start = 0; start < nonEmptyPages.length; start += BATCH_SIZE) {
        const batch = nonEmptyPages.slice(start, start + BATCH_SIZE);
        const firstP = batch[0].pageNumber;
        const lastP = batch[batch.length - 1].pageNumber;
        setAiProgressLabel(
          nonEmptyPages.length > BATCH_SIZE
            ? `Analyzing pages ${firstP}–${lastP} of ${nonEmptyPages[nonEmptyPages.length - 1].pageNumber}...`
            : `Detecting headings, tables & diagrams across ${nonEmptyPages.length} ${nonEmptyPages.length === 1 ? "page" : "pages"}...`
        );

        const data = await postJson<{
          title?: string;
          blocks?: Array<{
            type: BlockType;
            content: string;
            diagramTitle?: string;
            table?: TableSpec;
            sourcePage?: number;
          }>;
        }>("/api/structure-document", {
          pages: batch,
          fileName: docTitle,
          batchLabel: `Pages ${firstP}-${lastP}`,
        });

        if (start === 0 && data.title) {
          detectedTitle = data.title;
          onChangeDocTitle(data.title);
        }

        if (Array.isArray(data.blocks)) {
          for (const b of data.blocks) {
            allStructuredRaw.push({
              type: b.type,
              content: b.content,
              diagramTitle: b.diagramTitle,
              table: b.table,
              sourcePage:
                typeof b.sourcePage === "number" && b.sourcePage > 0
                  ? b.sourcePage
                  : firstP,
            });
          }
        }
      }

      if (detectedTitle && detectedTitle !== docTitle) {
        onChangeDocTitle(detectedTitle);
      }

      const structuredBlocks: NoteBlock[] = allStructuredRaw.map((b, idx) => ({
        id: `ai-${Date.now()}-${idx}`,
        type: b.type,
        content: b.content,
        table: b.type === "table" ? b.table || parsePipeTextToTableSpec(b.content) : undefined,
        sourcePage: b.sourcePage,
        isGeneratingDiagram: b.type === "diagram",
      }));

      // Preserve existing user/detected table blocks if AI omitted tables on a page that already had tables
      const aiTablePages = new Set(
        structuredBlocks
          .filter((b) => b.type === "table")
          .map((b) => b.sourcePage || 1)
      );
      let finalStructured = structuredBlocks;
      for (const [sp, oldTables] of prevTablesByPage.entries()) {
        if (!aiTablePages.has(sp)) {
          for (const tblBlk of oldTables) {
            finalStructured = insertVisualBlockAtSourcePage(finalStructured, tblBlk);
          }
        }
      }

      latestBlocksRef.current = finalStructured;
      onChangeBlocks(finalStructured);
      setSelectedBlockIds(new Set());
      setTextSelection(null);
      setHasPendingLineSync(false);
      setViewMode("blocks");

      // Generate rough sketches for any suggested diagram blocks sequentially
      let workingBlocks = [...finalStructured];
      const diagIndices = workingBlocks
        .map((blk, i) => (blk.type === "diagram" ? i : -1))
        .filter((i) => i >= 0);

      for (let d = 0; d < diagIndices.length; d++) {
        const i = diagIndices[d];
        const blk = workingBlocks[i];
        setAiProgressLabel(
          `Sketching student diagram ${d + 1} of ${diagIndices.length}...`
        );
        try {
          const matchingPage = latestPagesRef.current.find(
            (p) => p.pageNumber === blk.sourcePage && p.thumbnailDataUrl
          );
          const diagData = await postJson<{
            title?: string;
            caption?: string;
            elements?: DiagramSpec["elements"];
          }>("/api/generate-diagram", {
            conceptText: blk.content,
            title: allStructuredRaw[i]?.diagramTitle,
            imageBase64: matchingPage?.thumbnailDataUrl,
            mimeType: matchingPage?.thumbnailDataUrl ? "image/jpeg" : undefined,
          });
          workingBlocks = workingBlocks.map((item) =>
            item.id === blk.id
              ? {
                  ...item,
                  isGeneratingDiagram: false,
                  diagram: {
                    title: diagData.title || "Concept Sketch",
                    caption: diagData.caption,
                    elements: diagData.elements || [],
                  },
                }
              : item
          );
          latestBlocksRef.current = workingBlocks;
          onChangeBlocks(workingBlocks);
        } catch {
          workingBlocks = workingBlocks.map((item) =>
            item.id === blk.id ? { ...item, isGeneratingDiagram: false } : item
          );
          latestBlocksRef.current = workingBlocks;
          onChangeBlocks(workingBlocks);
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to structure document."
      );
    } finally {
      setIsStructuringAi(false);
      setAiProgressLabel(null);
    }
  };

  const handleConvertFigurePage = async (page: ExtractedPdfPage) => {
    if (!page.thumbnailDataUrl) return;
    setErrorMsg(null);
    setGeneratingFigurePage(page.pageNumber);
    try {
      const data = await postJson<{
        title?: string;
        caption?: string;
        elements?: DiagramSpec["elements"];
      }>("/api/generate-diagram", {
        conceptText: `Extract and convert the main figure or chart on page ${page.pageNumber} into a clean student-style sketch. ${page.figureHint ? `Caption: ${page.figureHint}. ` : ""}Context: ${page.text.slice(0, 500)}`,
        title: page.figureHint || `Figure from Page ${page.pageNumber}`,
        imageBase64: page.thumbnailDataUrl,
        mimeType: "image/jpeg",
      });
      const newBlock: NoteBlock = {
        id: `fig-${Date.now()}`,
        type: "diagram",
        content:
          page.figureHint || `Hand-drawn figure from PDF page ${page.pageNumber}`,
        sourcePage: page.pageNumber,
        diagram: {
          title: data.title || `Page ${page.pageNumber} Figure`,
          caption: data.caption,
          elements: data.elements || [],
        },
      };
      onChangeBlocks(insertVisualBlockAtSourcePage(latestBlocksRef.current, newBlock));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to sketch PDF figure."
      );
    } finally {
      setGeneratingFigurePage(null);
    }
  };

  const handleExtractTableFromPage = async (page: ExtractedPdfPage) => {
    if (!page.thumbnailDataUrl && !page.text.trim()) return;
    setErrorMsg(null);
    setExtractingTablePage(page.pageNumber);
    try {
      const data = await postJson<TableSpec>("/api/extract-table", {
        text: page.text,
        title: `Table from Page ${page.pageNumber}`,
        imageBase64: page.thumbnailDataUrl,
        mimeType: page.thumbnailDataUrl ? "image/jpeg" : undefined,
      });
      const tableSpec: TableSpec = {
        title: data.title || `Page ${page.pageNumber} Table`,
        caption: data.caption,
        headers: data.headers?.length ? data.headers : ["Concept", "Details"],
        rows: data.rows?.length ? data.rows : [["", ""]],
      };
      const newBlock: NoteBlock = {
        id: `tbl-vis-${Date.now()}`,
        type: "table",
        content: tableToPipeString(tableSpec),
        table: tableSpec,
        sourcePage: page.pageNumber,
      };
      onChangeBlocks(insertVisualBlockAtSourcePage(latestBlocksRef.current, newBlock));
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to extract table from PDF page."
      );
    } finally {
      setExtractingTablePage(null);
    }
  };

  const handleExtractTableForBlock = async (blockId: string, sourceText: string) => {
    setErrorMsg(null);
    onChangeBlocks(
      latestBlocksRef.current.map((b) =>
        b.id === blockId ? { ...b, isExtractingTable: true } : b
      )
    );
    try {
      const data = await postJson<TableSpec>("/api/extract-table", {
        text: sourceText,
      });
      const tableSpec: TableSpec = {
        title: data.title,
        caption: data.caption,
        headers: data.headers?.length ? data.headers : ["Item", "Details"],
        rows: data.rows?.length ? data.rows : [["", ""]],
      };
      onChangeBlocks(
        latestBlocksRef.current.map((b) =>
          b.id === blockId
            ? {
                ...b,
                type: "table",
                isExtractingTable: false,
                table: tableSpec,
                content: tableToPipeString(tableSpec),
              }
            : b
        )
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not organize block into a table."
      );
      onChangeBlocks(
        latestBlocksRef.current.map((b) =>
          b.id === blockId ? { ...b, isExtractingTable: false } : b
        )
      );
    }
  };

  const handleSwitchBlockType = (block: NoteBlock, nextType: BlockType) => {
    if (nextType === block.type) return;

    if (nextType === "table") {
      const existingTable =
        block.table && block.table.headers.length > 0
          ? block.table
          : parsePipeTextToTableSpec(block.content);
      const next = latestBlocksRef.current.map((b) =>
        b.id === block.id
          ? {
              ...b,
              type: "table" as const,
              table: existingTable,
              content: tableToPipeString(existingTable),
            }
          : b
      );
      latestBlocksRef.current = next;
      onChangeBlocks(next);
      return;
    }

    if (nextType === "diagram" && !block.diagram) {
      const updated = latestBlocksRef.current.map((b) =>
        b.id === block.id
          ? { ...b, type: nextType, table: undefined, isGeneratingDiagram: true }
          : b
      );
      latestBlocksRef.current = updated;
      onChangeBlocks(updated);
      postJson<{
        title?: string;
        caption?: string;
        elements?: DiagramSpec["elements"];
      }>("/api/generate-diagram", { conceptText: block.content })
        .then((data) => {
          const next = latestBlocksRef.current.map((b) =>
            b.id === block.id
              ? {
                  ...b,
                  type: "diagram" as const,
                  table: undefined,
                  isGeneratingDiagram: false,
                  diagram: {
                    title: data.title || "Concept Sketch",
                    caption: data.caption,
                    elements: data.elements || [],
                  },
                }
              : b
          );
          latestBlocksRef.current = next;
          onChangeBlocks(next);
        })
        .catch((err) => {
          setErrorMsg(
            err instanceof Error ? err.message : "Diagram generation failed."
          );
          const next = latestBlocksRef.current.map((b) =>
            b.id === block.id ? { ...b, isGeneratingDiagram: false } : b
          );
          latestBlocksRef.current = next;
          onChangeBlocks(next);
        });
      return;
    }

    const next = latestBlocksRef.current.map((b) =>
      b.id === block.id ? { ...b, type: nextType, table: undefined } : b
    );
    latestBlocksRef.current = next;
    onChangeBlocks(next);
  };

  const updateBlockTable = (
    blockId: string,
    updater: TableSpec | ((prev: TableSpec) => TableSpec)
  ) => {
    const next = latestBlocksRef.current.map((b) => {
      if (b.id !== blockId) return b;
      const prevTable =
        b.table && b.table.headers.length > 0
          ? b.table
          : parsePipeTextToTableSpec(b.content);
      const nextTable =
        typeof updater === "function" ? updater(prevTable) : updater;
      return {
        ...b,
        table: nextTable,
        content: tableToPipeString(nextTable),
      };
    });
    latestBlocksRef.current = next;
    onChangeBlocks(next);
  };

  const moveBlock = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= blocks.length) return;
    const copy = [...blocks];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    onChangeBlocks(copy);
  };

  const mergeWithNext = (idx: number) => {
    if (idx >= blocks.length - 1) return;
    const current = blocks[idx];
    const next = blocks[idx + 1];
    const merged: NoteBlock = {
      ...current,
      content: `${current.content}\n${next.content}`.trim(),
    };
    const copy = [...blocks];
    copy.splice(idx, 2, merged);
    onChangeBlocks(copy);
  };

  const deleteBlock = (idx: number) => {
    const copy = [...blocks];
    const [removed] = copy.splice(idx, 1);
    onChangeBlocks(copy);
    if (removed) {
      setSelectedBlockIds((prev) => {
        if (!prev.has(removed.id)) return prev;
        const next = new Set(prev);
        next.delete(removed.id);
        return next;
      });
    }
  };

  const splitBlockByLines = (idx: number) => {
    const blk = blocks[idx];
    if (!blk || blk.type === "diagram" || blk.type === "table") return;
    const lines = blk.content
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length <= 1) return;

    const newBlocks: NoteBlock[] = lines.map((line, i) => ({
      id: `${blk.id}-line-${i}-${Math.random().toString(36).slice(2, 5)}`,
      type: blk.type,
      content: line,
      sourcePage: blk.sourcePage,
    }));
    const copy = [...blocks];
    copy.splice(idx, 1, ...newBlocks);
    onChangeBlocks(copy);
    setTextSelection(null);
  };

  const handleCaptureSelection = (
    blockId: string,
    target: HTMLInputElement | HTMLTextAreaElement
  ) => {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? 0;
    if (end <= start) {
      setTextSelection((prev) => (prev?.blockId === blockId ? null : prev));
      return;
    }
    const selectedText = target.value.slice(start, end);
    if (!selectedText.trim()) {
      setTextSelection(null);
      return;
    }
    setTextSelection({
      blockId,
      start,
      end,
      selectedText,
    });
  };

  const applySelectionPenType = (
    idx: number,
    targetType: "heading" | "body"
  ) => {
    if (!textSelection) return;
    const blk = blocks[idx];
    if (!blk || blk.id !== textSelection.blockId) return;

    const full = blk.content;
    const before = full.slice(0, textSelection.start).trim();
    const selected = full
      .slice(textSelection.start, textSelection.end)
      .trim();
    const after = full.slice(textSelection.end).trim();

    if (!selected) return;

    if (!before && !after) {
      handleSwitchBlockType(blk, targetType);
      setTextSelection(null);
      return;
    }

    const replacement: NoteBlock[] = [];
    const baseType: BlockType =
      blk.type === "diagram" || blk.type === "table" ? "body" : blk.type;
    if (before) {
      replacement.push({
        id: `${blk.id}-pre-${Math.random().toString(36).slice(2, 5)}`,
        type: baseType,
        content: before,
        sourcePage: blk.sourcePage,
      });
    }
    replacement.push({
      id: `${blk.id}-sel-${Math.random().toString(36).slice(2, 5)}`,
      type: targetType,
      content: selected,
      sourcePage: blk.sourcePage,
    });
    if (after) {
      replacement.push({
        id: `${blk.id}-post-${Math.random().toString(36).slice(2, 5)}`,
        type: baseType,
        content: after,
        sourcePage: blk.sourcePage,
      });
    }

    const copy = [...blocks];
    copy.splice(idx, 1, ...replacement);
    onChangeBlocks(copy);
    setTextSelection(null);
  };

  const toggleSelectBlock = (blockId: string) => {
    setSelectedBlockIds((prev) => {
      const next = new Set(prev);
      if (next.has(blockId)) {
        next.delete(blockId);
      } else {
        next.add(blockId);
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = visibleBlocksWithIndex.map((x) => x.block.id);
    const allSelected =
      visibleIds.length > 0 &&
      visibleIds.every((id) => selectedBlockIds.has(id));
    setSelectedBlockIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const assignPenToSelected = (penType: "heading" | "body") => {
    if (selectedBlockIds.size === 0) return;
    const next = latestBlocksRef.current.map((b) =>
      selectedBlockIds.has(b.id)
        ? { ...b, type: penType, table: undefined, isGeneratingDiagram: false }
        : b
    );
    latestBlocksRef.current = next;
    onChangeBlocks(next);
  };

  const splitSelectedByLines = () => {
    if (selectedBlockIds.size === 0) return;
    const expanded: NoteBlock[] = [];
    for (const b of blocks) {
      if (
        !selectedBlockIds.has(b.id) ||
        b.type === "diagram" ||
        b.type === "table"
      ) {
        expanded.push(b);
        continue;
      }
      const lines = b.content
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (lines.length <= 1) {
        expanded.push(b);
      } else {
        lines.forEach((line, i) => {
          expanded.push({
            id: `${b.id}-l${i}-${Math.random().toString(36).slice(2, 5)}`,
            type: b.type,
            content: line,
            sourcePage: b.sourcePage,
          });
        });
      }
    }
    onChangeBlocks(expanded);
    setSelectedBlockIds(new Set());
  };

  const deleteSelectedBlocks = () => {
    if (selectedBlockIds.size === 0) return;
    onChangeBlocks(blocks.filter((b) => !selectedBlockIds.has(b.id)));
    setSelectedBlockIds(new Set());
  };

  const addBlock = (type: BlockType) => {
    const defaultTable: TableSpec = {
      title: "Comparison Table",
      headers: ["Term", "Definition", "Example"],
      rows: [
        ["Concept A", "Key principle or formula", "Sample case"],
        ["Concept B", "Secondary mechanism", "Measured value"],
      ],
    };

    const newBlk: NoteBlock = {
      id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      sourcePage: activePageFilter === "all" ? undefined : activePageFilter,
      table: type === "table" ? defaultTable : undefined,
      content:
        type === "heading"
          ? "New Section Heading"
          : type === "table"
          ? tableToPipeString(defaultTable)
          : type === "diagram"
          ? "Describe the concept or flowchart to sketch in pen..."
          : "Write or paste study notes here...",
    };
    onChangeBlocks([...blocks, newBlk]);
  };

  const handleInsertDiagramFromBody = async (idx: number, block: NoteBlock) => {
    const newId = `diag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const placeholder: NoteBlock = {
      id: newId,
      type: "diagram",
      content: block.content.slice(0, 260),
      sourcePage: block.sourcePage,
      isGeneratingDiagram: true,
    };
    const nextList = [...blocks];
    nextList.splice(idx + 1, 0, placeholder);
    onChangeBlocks(nextList);

    try {
      const data = await postJson<{
        title?: string;
        caption?: string;
        elements?: DiagramSpec["elements"];
      }>("/api/generate-diagram", { conceptText: block.content });
      onChangeBlocks(
        latestBlocksRef.current.map((b) =>
          b.id === newId
            ? {
                ...b,
                isGeneratingDiagram: false,
                diagram: {
                  title: data.title || "Concept Sketch",
                  caption: data.caption,
                  elements: data.elements || [],
                },
              }
            : b
        )
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not generate diagram."
      );
      onChangeBlocks(
        latestBlocksRef.current.map((b) =>
          b.id === newId ? { ...b, isGeneratingDiagram: false } : b
        )
      );
    }
  };

  const handleDownloadDiagramSvg = (block: NoteBlock) => {
    if (!block.diagram) return;
    const svg = exportDiagramToSvgString(block.diagram, profile, block.id);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = block.diagram.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    a.href = url;
    a.download = `${slug || "student-sketch"}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportPasted = () => {
    const chunks = pastedText
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (chunks.length === 0) return;
    const nextBlocks: NoteBlock[] = chunks.map((chunk, i) => {
      const lines = chunk.split("\n").map((s) => s.trim()).filter(Boolean);
      const delimitedCount = lines.filter((l) => l.includes("|") || l.includes("\t")).length;
      if (lines.length >= 2 && delimitedCount >= 2) {
        const firstHasDelim = lines[0].includes("|") || lines[0].includes("\t");
        const tableText = firstHasDelim ? chunk : lines.slice(1).join("\n");
        const tbl = parsePipeTextToTableSpec(tableText);
        if (!firstHasDelim && lines[0]) {
          tbl.title = lines[0];
        }
        return {
          id: `paste-tbl-${Date.now()}-${i}`,
          type: "table",
          content: tableToPipeString(tbl),
          table: tbl,
          sourcePage: 1,
        };
      }
      const isShort =
        chunk.length < 75 && !chunk.includes("\n") && !/[.]$/.test(chunk);
      return {
        id: `paste-${Date.now()}-${i}`,
        type: isShort ? "heading" : "body",
        content: chunk,
        sourcePage: 1,
      };
    });
    onChangeBlocks(nextBlocks);
    onChangePdfPages([]);
    setPastedText("");
    setShowPasteBox(false);
    setActivePageFilter("all");
    setHasPendingLineSync(false);
  };

  // Full-Document Line Picker helpers
  const updateLineAssignment = (
    pageNumber: number,
    lineIdx: number,
    assignedType: "heading" | "body",
    shiftKey = false
  ) => {
    const source = effectivePages;
    const shouldRange =
      shiftKey &&
      lastClickedLineRef !== null &&
      lastClickedLineRef.pageNumber === pageNumber;
    const minIdx = shouldRange
      ? Math.min(lastClickedLineRef.lineIdx, lineIdx)
      : lineIdx;
    const maxIdx = shouldRange
      ? Math.max(lastClickedLineRef.lineIdx, lineIdx)
      : lineIdx;

    const updatedPages = source.map((p) => {
      if (p.pageNumber !== pageNumber || !p.lines) return p;
      return {
        ...p,
        lines: p.lines.map((line, i) =>
          i >= minIdx && i <= maxIdx ? { ...line, assignedType } : line
        ),
      };
    });

    onChangePdfPages(updatedPages);
    setLastClickedLineRef({ pageNumber, lineIdx });
    setHasPendingLineSync(true);
  };

  const setAllLinesOnPage = (
    pageNumber: number,
    mode: "heading" | "body" | "auto"
  ) => {
    const source = effectivePages;
    const updatedPages = source.map((p) => {
      if (p.pageNumber !== pageNumber || !p.lines) return p;
      return {
        ...p,
        lines: p.lines.map((line) => ({
          ...line,
          assignedType:
            mode === "auto"
              ? line.isHeadingLikely
                ? "heading"
                : "body"
              : mode,
        })),
      };
    });
    onChangePdfPages(updatedPages);
    setHasPendingLineSync(true);
  };

  const applyFullDocumentLinesToBlocks = (switchToBlocks = true) => {
    const existingVisuals = blocks.filter(
      (b) => b.type === "diagram" || b.type === "table"
    );
    const rebuilt = buildBlocksFromExtractedPages(effectivePages, existingVisuals);
    onChangeBlocks(rebuilt);
    setHasPendingLineSync(false);
    setSelectedBlockIds(new Set());
    if (switchToBlocks) {
      setViewMode("blocks");
    }
  };

  const handleContinueToPreview = () => {
    if (hasPendingLineSync && effectivePages.length > 0) {
      const existingVisuals = blocks.filter(
        (b) => b.type === "diagram" || b.type === "table"
      );
      const rebuilt = buildBlocksFromExtractedPages(
        effectivePages,
        existingVisuals
      );
      onChangeBlocks(rebuilt);
      setHasPendingLineSync(false);
    }
    onContinue();
  };

  const visualPages = pdfPages.filter(
    (p) =>
      p.thumbnailDataUrl &&
      (p.isScanned ||
        p.hasGraphics ||
        (p.detectedTableCount && p.detectedTableCount > 0))
  );
  const figureOnlyPages = pdfPages.filter(
    (p) => !p.isScanned && p.hasGraphics && p.thumbnailDataUrl
  );

  const visibleAllSelected =
    visibleBlocksWithIndex.length > 0 &&
    visibleBlocksWithIndex.every(({ block }) => selectedBlockIds.has(block.id));

  const fullDocAssignedHeadingLines = effectivePages.reduce(
    (sum, p) =>
      sum + (p.lines?.filter((l) => l.assignedType === "heading").length || 0),
    0
  );
  const fullDocAssignedBodyLines = effectivePages.reduce(
    (sum, p) =>
      sum + (p.lines?.filter((l) => l.assignedType === "body").length || 0),
    0
  );

  return (
    <div className="mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Header Row */}
      <div className="mb-6 flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            PDF Upload &amp; Heading, Table &amp; Diagram Setup
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-slate-600">
            Loads your entire PDF page-by-page, automatically converting contained tables and diagrams into handwritten notes. Assign{" "}
            <span className="font-semibold text-[#1a1a1d]">Black Pen</span> headings and{" "}
            <span className="font-semibold" style={{ color: bodyInkHex }}>
              Blue Pen
            </span>{" "}
            content before rendering.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Back to Calibration
          </button>
          <button
            type="button"
            onClick={handleContinueToPreview}
            disabled={blocks.length === 0 && effectivePages.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Render Handwritten Notes
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* PDF Dropzone Bar */}
      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handlePdfUpload(file);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex cursor-pointer items-center justify-between gap-4 rounded-xl border-2 border-dashed px-5 py-4 transition-colors lg:col-span-7 ${
            isDragging
              ? "border-blue-600 bg-blue-50/70"
              : "border-slate-300 bg-white hover:border-slate-400"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handlePdfUpload(file);
              e.target.value = "";
            }}
          />

          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-[#FAF9F6] text-slate-700">
              {isParsingPdf ? (
                <Loader2 className="h-5 w-5 animate-spin text-blue-700" />
              ) : (
                <Upload className="h-5 w-5" />
              )}
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {isParsingPdf
                  ? "Extracting every PDF page, table, diagram, and line..."
                  : "Drag & drop your study PDF here, or click to upload"}
              </p>
              <p className="text-xs text-slate-500">
                Extracts full multi-page text, tables, and embedded diagrams for handwritten conversion
              </p>
            </div>
          </div>

          <span className="hidden rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 sm:inline-block whitespace-nowrap shrink-0">
            Choose PDF
          </span>
        </div>

        {/* Quick Actions Card */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 lg:col-span-5">
          <button
            type="button"
            onClick={handleAiRefineDocument}
            disabled={isStructuringAi || (blocks.length === 0 && pdfPages.length === 0)}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900 transition-colors hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isStructuringAi ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Wand2 className="h-3.5 w-3.5" />
            )}
            {aiProgressLabel || "AI Detect Headings, Tables & Diagrams"}
          </button>

          <button
            type="button"
            onClick={() => setShowPasteBox((v) => !v)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Paste Text
          </button>

          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5 text-blue-700" />
            Demo PDF
          </button>
        </div>
      </div>

      {showPasteBox && (
        <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4">
          <label className="mb-2 block text-xs font-semibold text-slate-800">
            Paste Raw Study Notes or Pipe Tables (blank lines split blocks; use &ldquo;|&rdquo; for tables)
          </label>
          <textarea
            rows={5}
            value={pastedText}
            onChange={(e) => setPastedText(e.target.value)}
            placeholder="Paste lecture notes, textbook excerpts, or pipe-separated tables here..."
            className="w-full rounded-lg border border-slate-300 bg-[#FAF9F6] p-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowPasteBox(false)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleImportPasted}
              className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              Import Blocks
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="mb-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Full-Document Mode Bar + Page Filter */}
      {(blocks.length > 0 || effectivePages.length > 0) && (
        <div className="mb-5 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode("blocks")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === "blocks"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  Blocks &amp; Pen Editor ({blocks.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("full-document")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === "full-document"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <ListChecks className="h-3.5 w-3.5" />
                  Full Document Line Picker ({effectivePages.length}{" "}
                  {effectivePages.length === 1 ? "page" : "pages"})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  <span
                    className="h-2.5 w-2.5 rounded-xs border border-black/15"
                    style={{ backgroundColor: headingInkHex }}
                  />
                  Black Pen: {headingCount} headings
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  <span
                    className="h-2.5 w-2.5 rounded-xs border border-black/15"
                    style={{ backgroundColor: bodyInkHex }}
                  />
                  Blue Pen: {bodyCount} content
                </span>
                <span>{tableCount} tables</span>
                <span>·</span>
                <span>{diagramCount} diagrams</span>
              </div>
            </div>

            {hasPendingLineSync && (
              <button
                type="button"
                onClick={() => applyFullDocumentLinesToBlocks(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Apply Line Pen Selections to Blocks
              </button>
            )}
          </div>

          {availablePageNumbers.length > 1 && (
            <div className="mt-3 flex items-center gap-1.5 overflow-x-auto border-t border-slate-100 pt-3">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 whitespace-nowrap shrink-0">
                Loaded Pages:
              </span>
              <button
                type="button"
                onClick={() => setActivePageFilter("all")}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  activePageFilter === "all"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                All Pages ({availablePageNumbers.length})
              </button>
              {availablePageNumbers.map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setActivePageFilter(pageNum)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    activePageFilter === pageNum
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  P.{pageNum}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Split Workspace: Editor (Blocks or Full Document Lines) + Sidebar Outline & Visuals */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          {blocks.length === 0 && effectivePages.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
              <FileText className="mb-3 h-9 w-9 text-slate-300" />
              <h3 className="text-base font-semibold text-slate-900">
                No study document loaded yet
              </h3>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Upload a multi-page PDF above, paste raw text, or load the included Biology lecture sample with handwritten headings, tables, and diagrams.
              </p>
              <button
                type="button"
                onClick={onLoadDemo}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Load Demo Study PDF
              </button>
            </div>
          ) : viewMode === "full-document" ? (
            /* FULL DOCUMENT LINE-BY-LINE HEADING & PEN PICKER */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div className="text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">
                    Click any line to assign Black Pen (Heading) or Blue Pen (Content).
                  </span>{" "}
                  Hold{" "}
                  <kbd className="rounded border border-slate-300 bg-slate-50 px-1 py-0.5 text-[10px] font-semibold">
                    Shift
                  </kbd>{" "}
                  + click for a range.{" "}
                  <span className="text-slate-500 tabular-nums">
                    ({fullDocAssignedHeadingLines} black · {fullDocAssignedBodyLines} blue)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => applyFullDocumentLinesToBlocks(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Apply Pen Selections to Blocks
                </button>
              </div>

              {visiblePages.map((page) => {
                const lines = page.lines || [];
                const pageHeadingCount = lines.filter(
                  (l) => l.assignedType === "heading"
                ).length;

                return (
                  <div
                    key={page.pageNumber}
                    className="rounded-xl border border-slate-200 bg-white p-4"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 tabular-nums">
                          PDF Page {page.pageNumber}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          · {lines.length} lines · {pageHeadingCount} Black-Pen headings
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setAllLinesOnPage(page.pageNumber, "auto")
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          Auto-Detect Headings
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setAllLinesOnPage(page.pageNumber, "body")
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          All Blue Pen (Content)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setAllLinesOnPage(page.pageNumber, "heading")
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          All Black Pen (Heading)
                        </button>
                      </div>
                    </div>

                    {lines.length === 0 ? (
                      <p className="py-3 text-xs italic text-slate-400">
                        No selectable text lines extracted on Page {page.pageNumber}.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-[#FAF9F6]">
                        {lines.map((line, lIdx) => {
                          const isHeading = line.assignedType === "heading";
                          return (
                            <div
                              key={line.id}
                              className={`flex items-start justify-between gap-3 px-3 py-2 transition-colors ${
                                isHeading
                                  ? "bg-slate-100/80"
                                  : "bg-[#FAF9F6] hover:bg-white"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={(e) =>
                                  updateLineAssignment(
                                    page.pageNumber,
                                    lIdx,
                                    isHeading ? "body" : "heading",
                                    e.shiftKey
                                  )
                                }
                                title="Click to toggle Black Pen Heading vs Blue Pen Content (Shift+Click for range)"
                                className="flex-1 text-left"
                              >
                                <span className="mr-2 font-mono text-[10px] text-slate-400 tabular-nums">
                                  {String(lIdx + 1).padStart(2, "0")}
                                </span>
                                <span
                                  className={
                                    isHeading
                                      ? "text-sm font-semibold underline decoration-slate-300 underline-offset-4"
                                      : "text-xs leading-relaxed"
                                  }
                                  style={{
                                    color: isHeading
                                      ? headingInkHex
                                      : bodyInkHex,
                                  }}
                                >
                                  {line.text}
                                </span>
                              </button>

                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={(e) =>
                                    updateLineAssignment(
                                      page.pageNumber,
                                      lIdx,
                                      "heading",
                                      e.shiftKey
                                    )
                                  }
                                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    isHeading
                                      ? "bg-[#1a1a1d] text-white"
                                      : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
                                  }`}
                                >
                                  <span
                                    className="h-2 w-2 rounded-full border border-white/40"
                                    style={{ backgroundColor: headingInkHex }}
                                  />
                                  Black
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) =>
                                    updateLineAssignment(
                                      page.pageNumber,
                                      lIdx,
                                      "body",
                                      e.shiftKey
                                    )
                                  }
                                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    !isHeading
                                      ? "text-white"
                                      : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
                                  }`}
                                  style={
                                    !isHeading
                                      ? { backgroundColor: bodyInkHex }
                                      : undefined
                                  }
                                >
                                  <span
                                    className="h-2 w-2 rounded-full border border-white/40"
                                    style={{ backgroundColor: bodyInkHex }}
                                  />
                                  Blue
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            /* BLOCK EDITOR */
            <>
              {visibleBlocksWithIndex.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={toggleSelectAllVisible}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap shrink-0"
                    >
                      {visibleAllSelected ? (
                        <CheckSquare className="h-4 w-4 text-slate-900" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-400" />
                      )}
                      {visibleAllSelected
                        ? `Deselect visible (${visibleBlocksWithIndex.length})`
                        : `Select visible (${visibleBlocksWithIndex.length})`}
                    </button>
                    {selectedBlockIds.size > 0 && (
                      <span className="text-xs font-semibold text-blue-800 tabular-nums">
                        {selectedBlockIds.size} selected
                      </span>
                    )}
                  </div>

                  {selectedBlockIds.size > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => assignPenToSelected("heading")}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#1a1a1d] px-2.5 py-1 text-xs font-medium text-white hover:bg-black whitespace-nowrap shrink-0"
                      >
                        <TypeIcon className="h-3.5 w-3.5" />
                        Assign Black Pen (Heading)
                      </button>
                      <button
                        type="button"
                        onClick={() => assignPenToSelected("body")}
                        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-white hover:opacity-95 whitespace-nowrap shrink-0"
                        style={{ backgroundColor: bodyInkHex }}
                      >
                        <PenTool className="h-3.5 w-3.5" />
                        Assign Blue Pen (Content)
                      </button>
                      <button
                        type="button"
                        onClick={splitSelectedByLines}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <Scissors className="h-3.5 w-3.5" />
                        Split Lines
                      </button>
                      <button
                        type="button"
                        onClick={deleteSelectedBlocks}
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedBlockIds(new Set())}
                        className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap shrink-0"
                      >
                        Clear
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] text-slate-500">
                      Highlight text in any block to split it, or toggle Heading / Content / Table / Diagram.
                    </span>
                  )}
                </div>
              )}

              {visibleBlocksWithIndex.map(({ block, index: idx }) => {
                const isSelected = selectedBlockIds.has(block.id);
                const hasMultipleLines =
                  block.type !== "diagram" &&
                  block.type !== "table" &&
                  block.content.includes("\n");
                const activeSel =
                  textSelection?.blockId === block.id ? textSelection : null;
                const activeTable: TableSpec =
                  block.table && block.table.headers.length > 0
                    ? block.table
                    : parsePipeTextToTableSpec(block.content);

                return (
                  <div
                    key={block.id}
                    className={`rounded-xl border bg-white p-4 transition-colors ${
                      isSelected
                        ? "border-blue-500 ring-1 ring-blue-500/30"
                        : "border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    {/* Block Controls Toolbar */}
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleSelectBlock(block.id)}
                          aria-label={`Select block ${idx + 1}`}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4 text-blue-700" />
                          ) : (
                            <Square className="h-4 w-4 text-slate-400" />
                          )}
                        </button>

                        {/* 4-Mode Segmented Type Selector */}
                        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                          <button
                            type="button"
                            onClick={() =>
                              handleSwitchBlockType(block, "heading")
                            }
                            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              block.type === "heading"
                                ? "bg-[#1a1a1d] text-white shadow-xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            <span
                              className="h-2 w-2 rounded-full border border-white/40"
                              style={{ backgroundColor: headingInkHex }}
                            />
                            Heading (Black Pen)
                          </button>

                          <button
                            type="button"
                            onClick={() => handleSwitchBlockType(block, "body")}
                            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              block.type === "body"
                                ? "text-white shadow-xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                            style={
                              block.type === "body"
                                ? { backgroundColor: bodyInkHex }
                                : undefined
                            }
                          >
                            <span
                              className="h-2 w-2 rounded-full border border-white/40"
                              style={{ backgroundColor: bodyInkHex }}
                            />
                            Content (Blue Pen)
                          </button>

                          <button
                            type="button"
                            onClick={() => handleSwitchBlockType(block, "table")}
                            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              block.type === "table"
                                ? "bg-slate-900 text-white shadow-xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            <Table2 className="h-3.5 w-3.5" />
                            Handwritten Table
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleSwitchBlockType(block, "diagram")
                            }
                            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              block.type === "diagram"
                                ? "bg-slate-900 text-white shadow-xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            <ImageIcon className="h-3.5 w-3.5" />
                            Student Diagram
                          </button>
                        </div>
                      </div>

                      {/* Block Ordering & Utility Actions */}
                      <div className="flex items-center gap-1 text-xs text-slate-500">
                        <span className="mr-1.5 font-mono text-[11px] text-slate-400 tabular-nums">
                          #{idx + 1}
                          {block.sourcePage ? ` · p.${block.sourcePage}` : ""}
                        </span>
                        {hasMultipleLines && (
                          <button
                            type="button"
                            title="Split each line into its own block"
                            onClick={() => splitBlockByLines(idx)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                          >
                            <Scissors className="h-3 w-3" />
                            Split Lines
                          </button>
                        )}
                        <button
                          type="button"
                          title="Move up"
                          aria-label="Move block up"
                          disabled={idx === 0}
                          onClick={() => moveBlock(idx, -1)}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Move down"
                          aria-label="Move block down"
                          disabled={idx === blocks.length - 1}
                          onClick={() => moveBlock(idx, 1)}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        {idx < blocks.length - 1 &&
                          (block.type === "heading" || block.type === "body") &&
                          (blocks[idx + 1].type === "heading" ||
                            blocks[idx + 1].type === "body") && (
                            <button
                              type="button"
                              title="Merge with next block"
                              aria-label="Merge with next block"
                              onClick={() => mergeWithNext(idx)}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <GitMerge className="h-3.5 w-3.5" />
                            </button>
                          )}
                        <button
                          type="button"
                          title="Delete block"
                          aria-label="Delete block"
                          onClick={() => deleteBlock(idx)}
                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Block Content Editor */}
                    {block.type === "heading" ? (
                      <input
                        type="text"
                        value={block.content}
                        onSelect={(e) =>
                          handleCaptureSelection(block.id, e.currentTarget)
                        }
                        onMouseUp={(e) =>
                          handleCaptureSelection(block.id, e.currentTarget)
                        }
                        onKeyUp={(e) =>
                          handleCaptureSelection(block.id, e.currentTarget)
                        }
                        onChange={(e) =>
                          onChangeBlocks(
                            blocks.map((b) =>
                              b.id === block.id
                                ? { ...b, content: e.target.value }
                                : b
                            )
                          )
                        }
                        className="w-full rounded-lg border border-slate-200 bg-[#FAF9F6] px-3 py-2 text-base font-semibold focus:border-slate-900 focus:outline-none"
                        style={{ color: headingInkHex }}
                      />
                    ) : block.type === "table" ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            placeholder="Optional Table Title (Black Pen)..."
                            value={activeTable.title || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateBlockTable(block.id, (prev) => ({
                                ...prev,
                                title: val || undefined,
                              }));
                            }}
                            className="rounded-lg border border-slate-200 bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#1a1a1d] focus:border-slate-900 focus:outline-none"
                          />
                          <input
                            type="text"
                            placeholder="Optional Table Caption (Blue Pen)..."
                            value={activeTable.caption || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateBlockTable(block.id, (prev) => ({
                                ...prev,
                                caption: val || undefined,
                              }));
                            }}
                            className="rounded-lg border border-slate-200 bg-[#FAF9F6] px-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none"
                            style={{ color: bodyInkHex }}
                          />
                        </div>

                        {/* Interactive Table Grid Editor */}
                        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-[#FAF9F6]">
                          <table className="w-full border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-300 bg-slate-100/80">
                                {activeTable.headers.map((hdr, ci) => (
                                  <th key={`hdr-${ci}`} className="p-1.5">
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="text"
                                        value={hdr}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          updateBlockTable(block.id, (prev) => {
                                            const nextHeaders = [...prev.headers];
                                            nextHeaders[ci] = val;
                                            return {
                                              ...prev,
                                              headers: nextHeaders,
                                            };
                                          });
                                        }}
                                        className="w-full min-w-[90px] rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-[#1a1a1d] focus:border-slate-900 focus:outline-none"
                                      />
                                      {activeTable.headers.length > 2 && (
                                        <button
                                          type="button"
                                          title="Remove column"
                                          onClick={() => {
                                            updateBlockTable(block.id, (prev) => ({
                                              ...prev,
                                              headers: prev.headers.filter(
                                                (_, k) => k !== ci
                                              ),
                                              rows: prev.rows.map((r) =>
                                                r.filter((_, k) => k !== ci)
                                              ),
                                            }));
                                          }}
                                          className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                      )}
                                    </div>
                                  </th>
                                ))}
                                <th className="w-8 p-1.5" />
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {activeTable.rows.map((row, ri) => (
                                <tr key={`row-${ri}`}>
                                  {activeTable.headers.map((_, ci) => (
                                    <td key={`cell-${ri}-${ci}`} className="p-1.5">
                                      <input
                                        type="text"
                                        value={row[ci] ?? ""}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          updateBlockTable(block.id, (prev) => {
                                            const nextRows = prev.rows.map(
                                              (r, rIdx) => {
                                                if (rIdx !== ri) return r;
                                                const copy = [...r];
                                                while (
                                                  copy.length < prev.headers.length
                                                ) {
                                                  copy.push("");
                                                }
                                                copy[ci] = val;
                                                return copy;
                                              }
                                            );
                                            return {
                                              ...prev,
                                              rows: nextRows,
                                            };
                                          });
                                        }}
                                        className="w-full min-w-[90px] rounded border border-slate-200 bg-white px-2 py-1 text-xs focus:border-blue-600 focus:outline-none"
                                        style={{ color: bodyInkHex }}
                                      />
                                    </td>
                                  ))}
                                  <td className="p-1.5 text-center">
                                    {activeTable.rows.length > 1 && (
                                      <button
                                        type="button"
                                        title="Remove row"
                                        onClick={() =>
                                          updateBlockTable(block.id, (prev) => ({
                                            ...prev,
                                            rows: prev.rows.filter(
                                              (_, rIdx) => rIdx !== ri
                                            ),
                                          }))
                                        }
                                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                updateBlockTable(block.id, (prev) => ({
                                  ...prev,
                                  rows: [
                                    ...prev.rows,
                                    new Array(prev.headers.length).fill(""),
                                  ],
                                }))
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <Plus className="h-3 w-3" />
                              Add Row
                            </button>
                            {activeTable.headers.length < 10 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateBlockTable(block.id, (prev) => ({
                                    ...prev,
                                    headers: [
                                      ...prev.headers,
                                      `Col ${prev.headers.length + 1}`,
                                    ],
                                    rows: prev.rows.map((r) => [...r, ""]),
                                  }))
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <Plus className="h-3 w-3" />
                                Add Column
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={block.isExtractingTable}
                            onClick={() =>
                              handleExtractTableForBlock(block.id, block.content)
                            }
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            {block.isExtractingTable ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
                            ) : (
                              <Wand2 className="h-3.5 w-3.5 text-blue-700" />
                            )}
                            AI Clean Table Columns
                          </button>
                        </div>

                        <HandwrittenTablePreview
                          table={activeTable}
                          profile={profile}
                          blockId={block.id}
                        />
                      </div>
                    ) : (
                      <textarea
                        rows={
                          block.type === "diagram"
                            ? 2
                            : Math.min(
                                10,
                                Math.max(2, block.content.split("\n").length + 1)
                              )
                        }
                        value={block.content}
                        onSelect={(e) =>
                          block.type !== "diagram" &&
                          handleCaptureSelection(block.id, e.currentTarget)
                        }
                        onMouseUp={(e) =>
                          block.type !== "diagram" &&
                          handleCaptureSelection(block.id, e.currentTarget)
                        }
                        onKeyUp={(e) =>
                          block.type !== "diagram" &&
                          handleCaptureSelection(block.id, e.currentTarget)
                        }
                        onChange={(e) =>
                          onChangeBlocks(
                            blocks.map((b) =>
                              b.id === block.id
                                ? { ...b, content: e.target.value }
                                : b
                            )
                          )
                        }
                        className="w-full rounded-lg border border-slate-200 bg-[#FAF9F6] px-3 py-2 text-sm leading-relaxed focus:border-blue-600 focus:outline-none"
                        style={{
                          color: block.type === "body" ? bodyInkHex : "#1e293b",
                        }}
                      />
                    )}

                    {/* Inline Highlight-to-Heading / Content Splitter */}
                    {activeSel &&
                      (block.type === "heading" || block.type === "body") && (
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2">
                          <span className="max-w-md truncate text-xs text-slate-700">
                            Selection:{" "}
                            <span className="font-semibold text-slate-900">
                              &ldquo;
                              {activeSel.selectedText.trim().slice(0, 64)}
                              {activeSel.selectedText.trim().length > 64 ? "…" : ""}
                              &rdquo;
                            </span>
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                applySelectionPenType(idx, "heading")
                              }
                              className="inline-flex items-center gap-1.5 rounded-md bg-[#1a1a1d] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-black whitespace-nowrap shrink-0"
                            >
                              <Scissors className="h-3 w-3" />
                              Split as Heading (Black Pen)
                            </button>
                            <button
                              type="button"
                              onClick={() => applySelectionPenType(idx, "body")}
                              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-95 whitespace-nowrap shrink-0"
                              style={{ backgroundColor: bodyInkHex }}
                            >
                              <Scissors className="h-3 w-3" />
                              Split as Content (Blue Pen)
                            </button>
                          </div>
                        </div>
                      )}

                    {/* Body Block Quick Table & Diagram Helpers */}
                    {block.type === "body" && (
                      <div className="mt-2 flex flex-wrap items-center justify-end gap-4">
                        <button
                          type="button"
                          disabled={block.isExtractingTable}
                          onClick={() =>
                            handleExtractTableForBlock(block.id, block.content)
                          }
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {block.isExtractingTable ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
                          ) : (
                            <Table2 className="h-3.5 w-3.5" />
                          )}
                          Convert to Handwritten Table
                        </button>
                        <button
                          type="button"
                          onClick={() => handleInsertDiagramFromBody(idx, block)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-800 hover:text-blue-950 whitespace-nowrap shrink-0"
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                          Sketch Explanatory SVG Diagram Below
                        </button>
                      </div>
                    )}

                    {/* Diagram Controls & Live Rough SVG Preview */}
                    {block.type === "diagram" && (
                      <div className="mt-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-slate-500">
                            Rough double-pass SVG sketch with hand-lettered labels
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            {block.diagram && (
                              <button
                                type="button"
                                onClick={() => handleDownloadDiagramSvg(block)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Save SVG
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={block.isGeneratingDiagram}
                              onClick={() =>
                                generateDiagramForBlock(
                                  block.id,
                                  block.content,
                                  block.diagram?.title
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              {block.isGeneratingDiagram ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
                              ) : (
                                <RefreshCw className="h-3.5 w-3.5" />
                              )}
                              {block.diagram
                                ? "Regenerate Sketch"
                                : "Generate Student Sketch"}
                            </button>
                          </div>
                        </div>

                        {block.diagram && (
                          <MiniDiagramPreview
                            diagram={block.diagram}
                            profile={profile}
                            blockId={block.id}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Add New Block Bar */}
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => addBlock("heading")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Heading (Black Pen)
                </button>
                <button
                  type="button"
                  onClick={() => addBlock("body")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Content (Blue Pen)
                </button>
                <button
                  type="button"
                  onClick={() => addBlock("table")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Handwritten Table
                </button>
                <button
                  type="button"
                  onClick={() => addBlock("diagram")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Diagram Block
                </button>
              </div>
            </>
          )}
        </div>

        {/* Right Summary & Detected Figures / Tables Rail */}
        <aside className="space-y-5 lg:sticky lg:top-20 lg:col-span-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <label className="mb-1.5 block text-xs font-medium text-slate-500">
              Notebook Document Title
            </label>
            <input
              type="text"
              value={docTitle}
              onChange={(e) => onChangeDocTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-[#FAF9F6] px-3 py-2 text-sm font-semibold text-slate-900 focus:border-slate-900 focus:outline-none"
            />

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 text-xs text-slate-600 tabular-nums">
              {pdfPages.length > 0 && (
                <>
                  <span className="font-semibold text-slate-900">
                    {pdfPages.length} PDF {pdfPages.length === 1 ? "page" : "pages"}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>{blocks.length} blocks</span>
              <span aria-hidden="true">·</span>
              <span>{headingCount} headings</span>
              <span aria-hidden="true">·</span>
              <span>{tableCount} tables</span>
              <span aria-hidden="true">·</span>
              <span>{diagramCount} diagrams</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-slate-900">
                ~{estimatedPages} notebook {estimatedPages === 1 ? "page" : "pages"}
              </span>
            </div>

            {headingCount > 0 && (
              <div className="mt-4 border-t border-slate-200 pt-3">
                <p className="mb-2 text-xs font-semibold text-slate-800">
                  Black-Ink Heading Outline
                </p>
                <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1 text-xs text-slate-600">
                  {blocks
                    .filter((b) => b.type === "heading")
                    .map((h, i) => (
                      <li
                        key={h.id}
                        className="flex items-baseline justify-between gap-2"
                      >
                        <span className="truncate">
                          <span className="font-mono text-slate-400 tabular-nums">
                            {String(i + 1).padStart(2, "0")}.{" "}
                          </span>
                          <span className="font-medium text-[#1a1a1d]">
                            {h.content}
                          </span>
                        </span>
                        {h.sourcePage && (
                          <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                            p.{h.sourcePage}
                          </span>
                        )}
                      </li>
                    ))}
                </ul>
              </div>
            )}
          </div>

          {visualPages.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Detected PDF Figures &amp; Tables ({visualPages.length})
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Convert any PDF page graphic or image-based table into handwritten notes.
                  </p>
                </div>
              </div>

              {figureOnlyPages.length > 0 && (
                <button
                  type="button"
                  disabled={isStructuringAi}
                  onClick={() =>
                    convertFigurePagesSequential(figureOnlyPages, figureOnlyPages.length)
                  }
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                >
                  {isStructuringAi ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  Convert All {figureOnlyPages.length} PDF Diagrams
                </button>
              )}

              <div className="mt-3 max-h-[460px] space-y-3 overflow-y-auto pr-1">
                {visualPages.map((page) => (
                  <div
                    key={page.pageNumber}
                    className="rounded-lg border border-slate-200 bg-[#FAF9F6] p-2.5"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5 text-xs text-slate-600">
                      <span className="font-medium text-slate-800">
                        PDF Page {page.pageNumber}
                        {page.detectedTableCount
                          ? ` · ${page.detectedTableCount} table`
                          : ""}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {page.isScanned && (
                          <button
                            type="button"
                            disabled={ocrBusyPage === page.pageNumber || isStructuringAi}
                            onClick={() => handleOcrSinglePage(page)}
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-900 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            {ocrBusyPage === page.pageNumber ? (
                              <Loader2 className="h-3 w-3 animate-spin text-blue-700" />
                            ) : (
                              <Sparkles className="h-3 w-3" />
                            )}
                            OCR
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={extractingTablePage === page.pageNumber}
                          onClick={() => handleExtractTableFromPage(page)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {extractingTablePage === page.pageNumber ? (
                            <Loader2 className="h-3 w-3 animate-spin text-blue-700" />
                          ) : (
                            <Table2 className="h-3 w-3" />
                          )}
                          Table
                        </button>
                        <button
                          type="button"
                          disabled={generatingFigurePage === page.pageNumber}
                          onClick={() => handleConvertFigurePage(page)}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {generatingFigurePage === page.pageNumber ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <PenTool className="h-3 w-3" />
                          )}
                          Diagram
                        </button>
                      </div>
                    </div>
                    {page.figureHint && (
                      <p className="mb-1.5 truncate text-[11px] text-slate-500">
                        {page.figureHint}
                      </p>
                    )}
                    {page.thumbnailDataUrl && (
                      <img
                        src={page.thumbnailDataUrl}
                        alt={`PDF page ${page.pageNumber} visual`}
                        referrerPolicy="no-referrer"
                        className="max-h-32 w-full rounded border border-slate-200 bg-white object-contain"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
