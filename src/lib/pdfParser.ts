import * as pdfjsLib from "pdfjs-dist";
import type {
  ExtractedPdfLine,
  ExtractedPdfPage,
  NoteBlock,
  TableSpec,
} from "../types/notes";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

interface TextItemLike {
  str: string;
  transform: number[];
  height?: number;
  width?: number;
  fontName?: string;
}

interface TextCellSpan {
  x: number;
  text: string;
}

interface RawTextLine {
  y: number;
  text: string;
  avgFontSize: number;
  isBold: boolean;
  pageNumber: number;
  cells: TextCellSpan[];
}

interface DetectedPageTable {
  startLineIdx: number;
  endLineIdx: number; // inclusive
  table: TableSpec;
}

export interface ParsedPdfResult {
  fileName: string;
  pageCount: number;
  pages: ExtractedPdfPage[];
  initialBlocks: NoteBlock[];
}

function detectLikelyHeading(
  text: string,
  avgFontSize: number,
  isBold: boolean,
  medianSize: number
): boolean {
  const isBullet = /^([•\-*▪◦]|\d+\))\s+/.test(text);
  if (isBullet) return false;

  const isNumberedHeading =
    /^(\d+(\.\d+)*\.?\s+|Chapter\s+\d+|Section\s+\d+|Part\s+[IVX\d]+|Unit\s+\d+|Module\s+\d+)/i.test(
      text
    ) && text.length < 95;

  const isAllCapsHeader =
    text.length >= 3 &&
    text.length <= 75 &&
    /[A-Z]/.test(text) &&
    text === text.toUpperCase() &&
    !/^\d+([./-]\d+)*$/.test(text);

  const isShortTitle =
    (avgFontSize >= medianSize * 1.15 || (isBold && text.length < 85)) &&
    text.length >= 2 &&
    text.length <= 105 &&
    !/[.;]$/.test(text);

  return isShortTitle || isNumberedHeading || isAllCapsHeader;
}

function isMultiColCandidate(line: RawTextLine): boolean {
  if (line.cells.length < 2 || line.cells.length > 9) return false;
  const first = line.cells[0].text.trim();
  if (/^([•\-*▪◦]|\d+[.)])$/.test(first)) return false;
  // Avoid treating prose lines with an accidental wide space as a table
  if (line.cells.length === 2 && first.length > 65 && line.cells[1].text.length > 65) {
    return false;
  }
  return true;
}

function clusterColumnPositions(lines: RawTextLine[]): number[] {
  const xs: number[] = [];
  for (const line of lines) {
    for (const c of line.cells) {
      xs.push(c.x);
    }
  }
  xs.sort((a, b) => a - b);

  const clusters: number[][] = [];
  for (const x of xs) {
    const last = clusters[clusters.length - 1];
    if (!last || x - last[last.length - 1] > 24) {
      clusters.push([x]);
    } else {
      last.push(x);
    }
  }
  return clusters.map((grp) => grp[0]);
}

function detectTablesInPageLines(lines: RawTextLine[]): DetectedPageTable[] {
  const tables: DetectedPageTable[] = [];
  let i = 0;

  while (i < lines.length) {
    if (!isMultiColCandidate(lines[i])) {
      i++;
      continue;
    }

    // Walk forward through multi-column rows, allowing single-cell wrapped continuation lines
    // when followed closely by more multi-column rows
    let end = i;
    const lookaheadMultiCol = (fromIdx: number): boolean => {
      for (let j = fromIdx + 1; j < Math.min(lines.length, fromIdx + 4); j++) {
        const gap = lines[j - 1].y - lines[j].y;
        if (gap > Math.max(46, lines[j - 1].avgFontSize * 3.8)) return false;
        if (isMultiColCandidate(lines[j])) return true;
      }
      return false;
    };

    while (end + 1 < lines.length) {
      const next = lines[end + 1];
      const gap = lines[end].y - next.y;
      if (gap > Math.max(46, lines[end].avgFontSize * 3.8)) break;
      if (isMultiColCandidate(next)) {
        end++;
        continue;
      }
      // Keep single-cell wrapped cell continuations (close vertical gap & another multi-col row follows)
      const isCloseContinuation =
        gap <= Math.max(24, lines[end].avgFontSize * 1.95) &&
        next.cells.length === 1 &&
        next.text.length < 110 &&
        lookaheadMultiCol(end + 1);
      if (isCloseContinuation) {
        end++;
        continue;
      }
      break;
    }

    const slice = lines.slice(i, end + 1);
    const multiColCount = slice.filter(isMultiColCandidate).length;
    if (multiColCount >= 2) {
      const colXs = clusterColumnPositions(slice.filter(isMultiColCandidate));
      if (colXs.length >= 2 && colXs.length <= 9) {
        const mappedRows: string[][] = [];
        for (const row of slice) {
          const isWrapLine = !isMultiColCandidate(row) && mappedRows.length > 0;
          if (isWrapLine && row.cells.length === 1) {
            const cell = row.cells[0];
            let bestIdx = 0;
            let bestDist = Infinity;
            for (let ci = 0; ci < colXs.length; ci++) {
              const dist = Math.abs(cell.x - colXs[ci]);
              if (dist < bestDist) {
                bestDist = dist;
                bestIdx = ci;
              }
            }
            const prevRow = mappedRows[mappedRows.length - 1];
            prevRow[bestIdx] = prevRow[bestIdx]
              ? `${prevRow[bestIdx]} ${cell.text}`
              : cell.text;
            continue;
          }

          const out = new Array<string>(colXs.length).fill("");
          for (const cell of row.cells) {
            let bestIdx = 0;
            let bestDist = Infinity;
            for (let ci = 0; ci < colXs.length; ci++) {
              const dist = Math.abs(cell.x - colXs[ci]);
              if (dist < bestDist) {
                bestDist = dist;
                bestIdx = ci;
              }
            }
            out[bestIdx] = out[bestIdx]
              ? `${out[bestIdx]} ${cell.text}`
              : cell.text;
          }
          mappedRows.push(out.map((s) => s.trim()));
        }

        // Verify at least 2 distinct columns actually contain values across rows
        const nonEmptyCols = colXs.filter((_, ci) =>
          mappedRows.some((r) => r[ci].length > 0)
        );
        if (nonEmptyCols.length >= 2 && mappedRows.length >= 2) {
          const prevLine = i > 0 ? lines[i - 1] : null;
          const prevIsTableTitle =
            prevLine &&
            /^(Table|Comparison|Summary)\s*\d*[:.\-]?/i.test(prevLine.text) &&
            prevLine.text.length < 90;

          const headers = mappedRows[0].map((h, ci) => h || `Col ${ci + 1}`);
          const rows = mappedRows.slice(1);
          tables.push({
            startLineIdx: i,
            endLineIdx: end,
            table: {
              title: prevIsTableTitle ? prevLine.text : undefined,
              headers,
              rows,
            },
          });
          i = end + 1;
          continue;
        }
      }
    }

    i = end + 1;
  }

  return tables;
}

export function buildBlocksFromExtractedPages(
  pages: ExtractedPdfPage[],
  existingVisuals: NoteBlock[] = []
): NoteBlock[] {
  const result: NoteBlock[] = [];
  const visualsByPage = new Map<number, NoteBlock[]>();
  const orphanVisuals: NoteBlock[] = [];

  for (const vis of existingVisuals) {
    if (vis.sourcePage && vis.sourcePage > 0) {
      const list = visualsByPage.get(vis.sourcePage) || [];
      list.push(vis);
      visualsByPage.set(vis.sourcePage, list);
    } else {
      orphanVisuals.push(vis);
    }
  }

  for (const page of pages) {
    const pageLines: Array<{ text: string; assignedType: "heading" | "body" }> =
      page.lines && page.lines.length > 0
        ? page.lines.map((l) => ({
            text: l.text,
            assignedType: l.assignedType,
          }))
        : page.text
            .split(/\r?\n/)
            .map((t) => t.trim())
            .filter(Boolean)
            .map((t) => ({
              text: t,
              assignedType: detectLikelyHeading(t, 11, false, 11)
                ? "heading"
                : "body",
            }));

    let currentBodyLines: string[] = [];

    const flushBody = () => {
      if (currentBodyLines.length === 0) return;
      const joined = currentBodyLines
        .join("\n")
        .replace(/-\n([a-z])/g, "$1")
        .trim();
      if (joined) {
        result.push({
          id: `blk-${page.pageNumber}-${result.length}-${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          type: "body",
          content: joined,
          sourcePage: page.pageNumber,
        });
      }
      currentBodyLines = [];
    };

    for (const line of pageLines) {
      if (line.assignedType === "heading") {
        flushBody();
        result.push({
          id: `blk-${page.pageNumber}-${result.length}-${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          type: "heading",
          content: line.text,
          sourcePage: page.pageNumber,
        });
      } else {
        const isBullet = /^([•\-*▪◦]|\d+\))\s+/.test(line.text);
        if (isBullet) {
          currentBodyLines.push(line.text.replace(/^[-*▪◦]\s+/, "• "));
        } else {
          const prevLine = currentBodyLines[currentBodyLines.length - 1];
          if (
            prevLine &&
            !/[.!?:]$/.test(prevLine) &&
            prevLine.length < 95 &&
            !/^[•\-*]/.test(prevLine)
          ) {
            currentBodyLines[currentBodyLines.length - 1] =
              `${prevLine} ${line.text}`;
          } else {
            currentBodyLines.push(line.text);
          }
        }

        if (currentBodyLines.join("\n").length > 520) {
          flushBody();
        }
      }
    }

    flushBody();

    const pageVisuals = visualsByPage.get(page.pageNumber);
    if (pageVisuals) {
      result.push(...pageVisuals);
    }
  }

  if (orphanVisuals.length > 0) {
    result.push(...orphanVisuals);
  }

  return result;
}

export async function parsePdfFile(file: File): Promise<ParsedPdfResult> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: buffer,
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;

  const rawPages: Array<{
    pageNumber: number;
    lines: RawTextLine[];
    detectedTables: DetectedPageTable[];
    hasGraphics: boolean;
    isScanned: boolean;
    figureHint?: string;
    thumbnailDataUrl?: string;
  }> = [];
  const fontSizes: number[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const styles = (textContent.styles || {}) as Record<
      string,
      { fontFamily?: string }
    >;

    // Group items into lines by rounded Y coordinate
    const lineBuckets = new Map<number, TextItemLike[]>();
    for (const rawItem of textContent.items) {
      if (!("str" in rawItem)) continue;
      const item = rawItem as TextItemLike;
      if (!item.str || !item.str.trim()) continue;
      const yKey = Math.round(item.transform[5] / 4) * 4;
      const bucket = lineBuckets.get(yKey) || [];
      bucket.push(item);
      lineBuckets.set(yKey, bucket);
    }

    const sortedY = Array.from(lineBuckets.keys()).sort((a, b) => b - a);
    const pageLines: RawTextLine[] = [];

    for (const y of sortedY) {
      const items = (lineBuckets.get(y) || []).sort(
        (a, b) => a.transform[4] - b.transform[4]
      );
      let lineText = "";
      let sizeSum = 0;
      let boldVotes = 0;
      const cells: TextCellSpan[] = [];
      let curCellX = items[0]?.transform[4] ?? 0;
      let curCellText = "";

      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const fSize = Math.abs(it.transform[3]) || it.height || 11;
        sizeSum += fSize;

        const prev = i > 0 ? items[i - 1] : null;
        if (prev) {
          const prevEnd = prev.transform[4] + (prev.width || 0);
          const gap = it.transform[4] - prevEnd;
          if (gap > Math.max(11, fSize * 1.15)) {
            if (curCellText.trim()) {
              cells.push({
                x: curCellX,
                text: curCellText.replace(/\s+/g, " ").trim(),
              });
            }
            curCellX = it.transform[4];
            curCellText = it.str;
          } else {
            if (gap > 2.5 && !curCellText.endsWith(" ") && !it.str.startsWith(" ")) {
              curCellText += " ";
            }
            curCellText += it.str;
          }

          if (gap > 2.5 && !lineText.endsWith(" ") && !it.str.startsWith(" ")) {
            lineText += " ";
          }
        } else {
          curCellText += it.str;
        }
        lineText += it.str;

        const fontFamily = it.fontName ? styles[it.fontName]?.fontFamily || "" : "";
        const combinedName = `${it.fontName || ""} ${fontFamily}`.toLowerCase();
        if (
          combinedName.includes("bold") ||
          combinedName.includes("black") ||
          combinedName.includes("heavy") ||
          combinedName.includes("semibold")
        ) {
          boldVotes++;
        }
      }

      if (curCellText.trim()) {
        cells.push({
          x: curCellX,
          text: curCellText.replace(/\s+/g, " ").trim(),
        });
      }

      const cleaned = lineText.replace(/\s+/g, " ").trim();
      if (!cleaned) continue;

      const avgFontSize = sizeSum / items.length;
      fontSizes.push(avgFontSize);

      pageLines.push({
        y,
        text: cleaned,
        avgFontSize,
        isBold: boldVotes >= Math.ceil(items.length * 0.5),
        pageNumber: pageNum,
        cells,
      });
    }

    // Fallback: inspect PDF form fields / annotations if standard text layer had zero lines
    if (pageLines.length === 0) {
      try {
        const annotations = await page.getAnnotations();
        let fallbackY = 700;
        for (const ann of annotations as Array<{
          fieldValue?: unknown;
          contentsObj?: { str?: string };
          contents?: string;
        }>) {
          const val =
            typeof ann.fieldValue === "string" && ann.fieldValue.trim()
              ? ann.fieldValue.trim()
              : typeof ann.contentsObj?.str === "string" && ann.contentsObj.str.trim()
              ? ann.contentsObj.str.trim()
              : typeof ann.contents === "string" && ann.contents.trim()
              ? ann.contents.trim()
              : "";
          if (!val) continue;
          for (const sub of val.split(/\r?\n/)) {
            const cleanSub = sub.replace(/\s+/g, " ").trim();
            if (!cleanSub) continue;
            pageLines.push({
              y: fallbackY,
              text: cleanSub,
              avgFontSize: 11,
              isBold: false,
              pageNumber: pageNum,
              cells: [{ x: 40, text: cleanSub }],
            });
            fontSizes.push(11);
            fallbackY -= 16;
          }
        }
      } catch {
        // Ignore annotation errors cleanly
      }
    }

    // Detect multi-column tables on this page
    const detectedTables = detectTablesInPageLines(pageLines);

    // Detect embedded images / vector diagrams & figure captions on this page
    let hasRasterGraphics = false;
    let vectorDrawOps = 0;
    try {
      const opList = await page.getOperatorList();
      const imageOps = new Set<number>([
        pdfjsLib.OPS.paintImageXObject,
        pdfjsLib.OPS.paintInlineImageXObject,
        pdfjsLib.OPS.paintImageMaskXObject,
      ]);
      const vectorOps = new Set<number>([
        pdfjsLib.OPS.stroke,
        pdfjsLib.OPS.closeStroke,
        pdfjsLib.OPS.fill,
        pdfjsLib.OPS.eoFill,
        pdfjsLib.OPS.fillStroke,
        pdfjsLib.OPS.eoFillStroke,
        pdfjsLib.OPS.constructPath,
        pdfjsLib.OPS.curveTo,
      ]);
      for (const fn of opList.fnArray) {
        if (imageOps.has(fn)) hasRasterGraphics = true;
        if (vectorOps.has(fn)) vectorDrawOps++;
      }
    } catch {
      hasRasterGraphics = false;
    }

    const figureLine = pageLines.find(
      (l) =>
        /^(Fig\.?|Figure|Diagram|Flowchart|Chart|Graph|Schematic)\s*\d*[:.\-]?/i.test(
          l.text
        ) && l.text.length < 130
    );
    const hasSignificantVectors =
      vectorDrawOps >= (detectedTables.length > 0 ? 52 : 14);
    const isScanned = pageLines.length === 0;
    const hasGraphics =
      hasRasterGraphics || hasSignificantVectors || Boolean(figureLine);

    let thumbnailDataUrl: string | undefined;
    if (isScanned || hasGraphics || detectedTables.length > 0 || pageNum <= 5) {
      try {
        const baseViewport = page.getViewport({ scale: 1.0 });
        const maxDim = Math.max(baseViewport.width || 600, baseViewport.height || 800);
        // Render higher crisp resolution for scanned OCR pages while capping canvas size cleanly
        const renderScale = isScanned
          ? Math.min(1.6, Math.max(1.15, 1320 / maxDim))
          : Math.min(1.3, Math.max(1.0, 1080 / maxDim));
        const viewport = page.getViewport({ scale: renderScale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext("2d");
        if (ctx) {
          // Paint opaque white paper backdrop so transparent PDFs don't encode as black JPEGs
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({
            canvasContext: ctx,
            canvas,
            viewport,
          }).promise;
          thumbnailDataUrl = canvas.toDataURL("image/jpeg", isScanned ? 0.88 : 0.84);
        }
      } catch {
        thumbnailDataUrl = undefined;
      }
    }

    rawPages.push({
      pageNumber: pageNum,
      lines: pageLines,
      detectedTables,
      hasGraphics,
      isScanned,
      figureHint: figureLine?.text,
      thumbnailDataUrl,
    });
  }

  // Compute median body font size across the entire PDF for accurate heading heuristics
  const sortedSizes = [...fontSizes].sort((a, b) => a - b);
  const medianSize =
    sortedSizes.length > 0
      ? sortedSizes[Math.floor(sortedSizes.length * 0.5)]
      : 11;

  const pages: ExtractedPdfPage[] = [];
  const initialBlocks: NoteBlock[] = [];

  for (const raw of rawPages) {
    // Map table line ranges so we emit clean table blocks in reading order without duplicating rows as body prose
    const tableByStartIdx = new Map<number, DetectedPageTable>();
    const tableLineIndices = new Set<number>();
    for (const dt of raw.detectedTables) {
      tableByStartIdx.set(dt.startLineIdx, dt);
      for (let k = dt.startLineIdx; k <= dt.endLineIdx; k++) {
        tableLineIndices.add(k);
      }
    }

    const extractedLines: ExtractedPdfLine[] = raw.lines
      .filter((_, idx) => !tableLineIndices.has(idx))
      .map((line, idx) => {
        const isHeadingLikely = detectLikelyHeading(
          line.text,
          line.avgFontSize,
          line.isBold,
          medianSize
        );
        return {
          id: `p${raw.pageNumber}-l${idx}`,
          text: line.text,
          avgFontSize: line.avgFontSize,
          isBold: line.isBold,
          isHeadingLikely,
          assignedType: isHeadingLikely ? "heading" : "body",
        };
      });

    pages.push({
      pageNumber: raw.pageNumber,
      text: raw.lines
        .map((l, idx) =>
          tableLineIndices.has(idx) && l.cells.length >= 2
            ? l.cells.map((c) => c.text).join(" | ")
            : l.text
        )
        .join("\n"),
      hasGraphics: raw.hasGraphics,
      isScanned: raw.isScanned,
      figureHint: raw.figureHint,
      detectedTableCount: raw.detectedTables.length,
      thumbnailDataUrl: raw.thumbnailDataUrl,
      lines: extractedLines,
    });

    // Build initial blocks in exact reading order (headings, body paragraphs, and detected tables)
    let currentBodyLines: string[] = [];
    const flushBody = () => {
      if (currentBodyLines.length === 0) return;
      const joined = currentBodyLines
        .join("\n")
        .replace(/-\n([a-z])/g, "$1")
        .trim();
      if (joined) {
        initialBlocks.push({
          id: `blk-${raw.pageNumber}-${initialBlocks.length}-${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          type: "body",
          content: joined,
          sourcePage: raw.pageNumber,
        });
      }
      currentBodyLines = [];
    };

    for (let li = 0; li < raw.lines.length; li++) {
      const dt = tableByStartIdx.get(li);
      if (dt) {
        flushBody();
        const pipeContent = [
          dt.table.headers.join(" | "),
          ...dt.table.rows.map((r) => r.join(" | ")),
        ].join("\n");
        initialBlocks.push({
          id: `tbl-${raw.pageNumber}-${initialBlocks.length}-${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          type: "table",
          content: pipeContent,
          table: dt.table,
          sourcePage: raw.pageNumber,
        });
        li = dt.endLineIdx;
        continue;
      }

      const line = raw.lines[li];
      const isHeading = detectLikelyHeading(
        line.text,
        line.avgFontSize,
        line.isBold,
        medianSize
      );

      if (isHeading) {
        flushBody();
        initialBlocks.push({
          id: `blk-${raw.pageNumber}-${initialBlocks.length}-${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          type: "heading",
          content: line.text,
          sourcePage: raw.pageNumber,
        });
      } else {
        const isBullet = /^([•\-*▪◦]|\d+\))\s+/.test(line.text);
        if (isBullet) {
          currentBodyLines.push(line.text.replace(/^[-*▪◦]\s+/, "• "));
        } else {
          const prevLine = currentBodyLines[currentBodyLines.length - 1];
          if (
            prevLine &&
            !/[.!?:]$/.test(prevLine) &&
            prevLine.length < 95 &&
            !/^[•\-*]/.test(prevLine)
          ) {
            currentBodyLines[currentBodyLines.length - 1] =
              `${prevLine} ${line.text}`;
          } else {
            currentBodyLines.push(line.text);
          }
        }
        if (currentBodyLines.join("\n").length > 520) {
          flushBody();
        }
      }
    }
    flushBody();
  }

  return {
    fileName: file.name,
    pageCount: pdf.numPages,
    pages,
    initialBlocks,
  };
}
