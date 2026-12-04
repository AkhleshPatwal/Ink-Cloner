import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
]);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function extractApiError(err: unknown): { status: number; message: string } {
  if (err && typeof err === "object") {
    const anyErr = err as { status?: number; message?: string };
    let msg = anyErr.message || "Upstream AI service error";
    let status =
      typeof anyErr.status === "number" && anyErr.status >= 400 && anyErr.status < 600
        ? anyErr.status
        : 500;

    // Unwrap nested JSON error string returned by @google/genai SDK
    if (msg.trim().startsWith("{")) {
      try {
        const inner = JSON.parse(msg) as {
          error?: { code?: number; message?: string };
        };
        if (inner?.error?.message) {
          msg = inner.error.message;
        }
        if (
          typeof inner?.error?.code === "number" &&
          inner.error.code >= 400 &&
          inner.error.code < 600
        ) {
          status = inner.error.code;
        }
      } catch {
        // Keep original string if not valid JSON
      }
    }

    // Avoid HTTP 403/502/503/504 on Express responses because the reverse proxy
    // intercepts those status codes and replaces the JSON body with HTML pages.
    if (status === 503 || status === 502 || status === 504) {
      msg =
        status === 504
          ? "The AI service took too long to respond. Please try again."
          : "The AI model is temporarily experiencing high demand. Please try again in a moment.";
      status = 429;
    } else if (status === 403) {
      status = 400;
    }
    return { status, message: msg };
  }
  return { status: 500, message: "Unexpected server error" };
}

async function callWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error("Upstream AI request timed out.") as Error & {
            status?: number;
          };
          timeoutErr.status = 504;
          reject(timeoutErr);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateWithResilience(
  ai: GoogleGenAI,
  params: {
    contents: unknown;
    responseSchema: Record<string, unknown>;
  }
) {
  const attempts: Array<{
    model: string;
    thinkingLevel: ThinkingLevel;
    timeoutMs: number;
  }> = [
    { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 16500 },
    { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 14000 },
  ];

  let lastErr: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    try {
      return await callWithTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: params.contents as never,
          config: {
            thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
            responseMimeType: "application/json",
            responseSchema: params.responseSchema as never,
          },
        }),
        attempt.timeoutMs
      );
    } catch (err) {
      lastErr = err;
      const anyErr = err as { status?: number };
      const rawStatus = anyErr?.status;
      const isTransient =
        rawStatus === 503 ||
        rawStatus === 429 ||
        rawStatus === 504 ||
        rawStatus === 500 ||
        !rawStatus;
      if (!isTransient || i === attempts.length - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: "25mb" }));

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  // 1. Analyze uploaded handwriting sample using Gemini Vision
  app.post("/api/analyze-handwriting", async (req, res) => {
    try {
      const { imageBase64, mimeType } = req.body ?? {};
      if (typeof imageBase64 !== "string" || imageBase64.length < 32) {
        res.status(400).json({ error: "A valid base64 handwriting image is required." });
        return;
      }
      const normalizedMime =
        typeof mimeType === "string" ? mimeType.toLowerCase().trim() : "image/jpeg";
      if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
        res.status(400).json({ error: "Unsupported image format. Use PNG, JPEG, or WebP." });
        return;
      }

      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "");
      const ai = getGeminiClient();

      const prompt = `Analyze the handwriting sample in this image with precision so a digital handwriting synthesizer can faithfully mimic the writer's natural style.

Evaluate carefully:
1. styleFamily: Pick the closest structural match out of these 16 profiles:
   - "neat-print": crisp, steady, separated block/print letters (like careful textbook notes)
   - "airy-print": open, bubbly, slightly rounded upright print with breathing room
   - "compact-notes": tight, slightly boxy, small, uniform upright print
   - "rounded-print": soft, broad, friendly marker/rollerball block lettering
   - "brisk-print": quick, upright-slanted angular student print
   - "tall-condensed": narrow, tall, vertically compressed study notes
   - "student-hybrid": natural fast student mix of print capitals and lightly joined lowercase letters
   - "casual-script": rounded, relaxed ballpoint semi-script with soft curves
   - "journal-script": slender, breezy, open-loop natural journal handwriting
   - "rapid-lecture": narrow, agile, hurried lecture script with organic letter height variation
   - "exam-rush": thin, energetic, spiky fast exam-speed handwriting
   - "clean-pen": tidy, rhythmic semi-cursive with gentle uniform tilt
   - "expressive-cursive": tall, energetic, slanted semi-cursive with pronounced ascenders/descenders
   - "fluid-ballpoint": smooth, slanted ballpoint cursive with clean downstrokes
   - "everyday-cursive": authentic fast everyday cursive with natural stroke irregularity
   - "flowing-cursive": classic looped, continuously connected cursive handwriting
2. slantDeg: average slant angle in degrees (-15 for leftward backslant, 0 for upright, +5 to +18 for rightward slant).
3. strokeThickness: estimated pen stroke thickness on a 0.6 to 2.2 scale (0.7 = fine 0.38mm needle-tip gel, 1.1 = standard 0.7mm ballpoint, 1.7 = bold 1.0mm rollerball).
4. letterSpacing: horizontal spacing between characters in px (-1.2 for tight/connected to 3.5 for wide/spaced).
5. wordSpacing: relative gap between words (0.85 for tight to 1.55 for generous).
6. baselineWobble: how much the baseline waves/drifts up and down (0.1 for ruler-straight to 0.95 for bouncy/unruled).
7. messiness: natural organic variation in letter rotation, height, and micro-jitter (0.1 for hyper-consistent to 0.95 for hurried notes).
8. connectionRate: percentage (0 to 100) of adjacent lowercase letters that connect or sweep toward each other.
9. xHeightScale: relative tallness of lowercase letters (0.85 for short compact to 1.2 for tall/loopy).
10. glyphWidthScale: horizontal letter width proportion (0.78 for narrow/tall squeezed letters, 1.0 for balanced, 1.25 for wide/round stretched letters).
11. inkPressureVariation: how much ink density & nib weight varies within strokes (0.15 for smooth uniform gel/fineliner to 0.9 for textured ballpoint).
12. capitalScale: height/scale of uppercase letters & word-opening capitals relative to body lowercase height (0.88 = modest capitals, 1.08 = balanced, 1.35 = bold oversized initials).
13. numeralScale: size of visible numbers/digits (0-9, dates, quantities) relative to prose lowercase (0.84 = small tucked digits, 0.96 = clean balanced digits, 1.16 = large bold numbers).
14. numeralSlantDelta: angle difference in degrees between digits/numbers and regular words (-8 if digits sit noticeably more upright than slanted words, 0 if identical, +5 if digits lean further right).
15. wordSlopeVariance: how much individual words tilt slightly upward/downward or vary in baseline/size compared to neighboring words (0.1 = super consistent, 0.5 = natural organic word tilt, 0.9 = loose energetic word bounce).
16. terminalTaper: how noticeably the last 1-2 letters of words shrink, trail lightly, or sweep outward with a pen-lift flick (0.1 = blunt endings, 0.5 = normal quick taper, 0.9 = sharp faded exit tails).
17. annotationEmphasis: how distinct punctuation, arrows (->), bullets, parentheses (...), underlines, and side annotations appear compared to prose text (0.2 = subtle, 0.55 = clear note emphasis, 0.9 = expressive hand-drawn arrows/marks).
18. inkShade: closest ink category visible ("classic-bic", "deep-royal", "gel-navy", or "faded-ballpoint").
19. observations: 2 concise, concrete sentences describing overall letter shape proportions, slant, connections, and pen texture.
20. wordHabitsSummary: 1-2 crisp sentences summarizing how the writer writes: (a) individual words (initial capitals, mid-word rhythm, end-of-word taper), (b) numbers/formulas/dates, and (c) annotations/symbols/arrows seen in the photo.
21. alphabetSummary: 1-2 crisp sentences highlighting the most distinctive individual alphabets (e.g. how their 't', 'g', 'y', 'r', 's', 'a', 'e', 'm' look in the photo).
22. alphabetProfiles: Analyze EVERY SINGLE ALPHABET from 'a' to 'z' (all 26 letters). For each letter visible in the photo (and consistently inferred from matching stroke families for any letter not shown), provide compact flat traits:
   - l: lowercase letter ('a'..'z')
   - h: heightRatio (0.82 to 1.32 vs average x-height; ascenders like b,d,f,h,k,l,t typically 1.04-1.22 if tall)
   - w: widthRatio (0.78 to 1.28; squeezed narrow letters <0.95, wide round letters >1.05)
   - s: slantDelta (-8 to +8 deg deviation from overall slantDeg for this specific letter)
   - y: baselineOffset (-2.5 to +2.5 px; negative if letter floats above line, positive if descender/letter dips)
   - p: pressureBias (0.84 to 1.18 stroke darkness/emphasis for this letter)
   - cue: 2-4 word visual description (e.g. "open round bowl", "high angled crossbar", "long descender loop")`;

      const response = await generateWithResilience(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime === "image/jpg" ? "image/jpeg" : normalizedMime,
                data: cleanBase64,
              },
            },
            { text: prompt },
          ],
        },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            styleFamily: { type: Type.STRING },
            slantDeg: { type: Type.NUMBER },
            strokeThickness: { type: Type.NUMBER },
            letterSpacing: { type: Type.NUMBER },
            wordSpacing: { type: Type.NUMBER },
            baselineWobble: { type: Type.NUMBER },
            messiness: { type: Type.NUMBER },
            connectionRate: { type: Type.NUMBER },
            xHeightScale: { type: Type.NUMBER },
            glyphWidthScale: { type: Type.NUMBER },
            inkPressureVariation: { type: Type.NUMBER },
            capitalScale: { type: Type.NUMBER },
            numeralScale: { type: Type.NUMBER },
            numeralSlantDelta: { type: Type.NUMBER },
            wordSlopeVariance: { type: Type.NUMBER },
            terminalTaper: { type: Type.NUMBER },
            annotationEmphasis: { type: Type.NUMBER },
            inkShade: { type: Type.STRING },
            observations: { type: Type.STRING },
            wordHabitsSummary: { type: Type.STRING },
            alphabetSummary: { type: Type.STRING },
            alphabetProfiles: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  l: { type: Type.STRING },
                  h: { type: Type.NUMBER },
                  w: { type: Type.NUMBER },
                  s: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  p: { type: Type.NUMBER },
                  cue: { type: Type.STRING },
                },
                required: ["l", "h", "w", "s", "y", "p", "cue"],
              },
            },
          },
          required: [
            "styleFamily",
            "slantDeg",
            "strokeThickness",
            "letterSpacing",
            "wordSpacing",
            "baselineWobble",
            "messiness",
            "connectionRate",
            "xHeightScale",
            "glyphWidthScale",
            "inkPressureVariation",
            "capitalScale",
            "numeralScale",
            "numeralSlantDelta",
            "wordSlopeVariance",
            "terminalTaper",
            "annotationEmphasis",
            "inkShade",
            "observations",
            "wordHabitsSummary",
            "alphabetSummary",
            "alphabetProfiles",
          ],
        },
      });

      const raw = JSON.parse((response.text ?? "{}").trim());
      const validFamilies = new Set([
        "neat-print",
        "airy-print",
        "compact-notes",
        "rounded-print",
        "brisk-print",
        "tall-condensed",
        "student-hybrid",
        "casual-script",
        "journal-script",
        "rapid-lecture",
        "exam-rush",
        "clean-pen",
        "expressive-cursive",
        "fluid-ballpoint",
        "everyday-cursive",
        "flowing-cursive",
      ]);
      const validShades = new Set([
        "classic-bic",
        "deep-royal",
        "gel-navy",
        "faded-ballpoint",
      ]);

      // Normalize full a..z alphabet map from AI Vision output
      const alphabetTraits: Record<
        string,
        {
          letter: string;
          heightRatio: number;
          widthRatio: number;
          slantDelta: number;
          baselineOffset: number;
          pressureBias: number;
          strokeCue: string;
        }
      > = {};

      if (Array.isArray(raw.alphabetProfiles)) {
        for (const item of raw.alphabetProfiles) {
          const ch =
            typeof item?.l === "string"
              ? item.l.trim().toLowerCase().slice(0, 1)
              : "";
          if (!/^[a-z]$/.test(ch)) continue;
          alphabetTraits[ch] = {
            letter: ch,
            heightRatio: Number(clamp(Number(item.h) || 1.0, 0.82, 1.32).toFixed(2)),
            widthRatio: Number(clamp(Number(item.w) || 1.0, 0.78, 1.28).toFixed(2)),
            slantDelta: Math.round(clamp(Number(item.s) || 0, -8, 8)),
            baselineOffset: Number(clamp(Number(item.y) || 0, -2.5, 2.5).toFixed(2)),
            pressureBias: Number(clamp(Number(item.p) || 1.0, 0.82, 1.18).toFixed(2)),
            strokeCue:
              typeof item.cue === "string" && item.cue.trim()
                ? item.cue.trim().slice(0, 48)
                : "natural balanced stroke",
          };
        }
      }

      // Guarantee all 26 letters a-z are populated even if sample skipped rare letters
      const asciiA = "a".charCodeAt(0);
      for (let idx = 0; idx < 26; idx++) {
        const ch = String.fromCharCode(asciiA + idx);
        if (!alphabetTraits[ch]) {
          const isAsc = /[bdfhklt]/.test(ch);
          const isDesc = /[gjpqy]/.test(ch);
          alphabetTraits[ch] = {
            letter: ch,
            heightRatio: isAsc ? 1.06 : isDesc ? 1.03 : 0.99,
            widthRatio: /[mw]/.test(ch) ? 1.06 : /[ilj]/.test(ch) ? 0.94 : 1.0,
            slantDelta: isAsc ? 1 : 0,
            baselineOffset: isDesc ? 0.35 : 0,
            pressureBias: 1.0,
            strokeCue: isAsc
              ? "steady tall stem"
              : isDesc
              ? "swept descender"
              : "inferred from sample rhythm",
          };
        }
      }

      res.json({
        styleFamily: validFamilies.has(raw.styleFamily)
          ? raw.styleFamily
          : "student-hybrid",
        slantDeg: clamp(Number(raw.slantDeg) || 4, -15, 20),
        strokeThickness: clamp(Number(raw.strokeThickness) || 1.1, 0.6, 2.2),
        letterSpacing: clamp(Number(raw.letterSpacing) || 0.2, -1.5, 4.0),
        wordSpacing: clamp(Number(raw.wordSpacing) || 1.05, 0.8, 1.7),
        baselineWobble: clamp(Number(raw.baselineWobble) || 0.35, 0.05, 1.0),
        messiness: clamp(Number(raw.messiness) || 0.38, 0.05, 1.0),
        connectionRate: clamp(Math.round(Number(raw.connectionRate) || 35), 0, 100),
        xHeightScale: clamp(Number(raw.xHeightScale) || 1.0, 0.85, 1.25),
        glyphWidthScale: clamp(Number(raw.glyphWidthScale) || 1.0, 0.78, 1.28),
        inkPressureVariation: clamp(
          Number(raw.inkPressureVariation) || 0.48,
          0.1,
          1.0
        ),
        capitalScale: clamp(Number(raw.capitalScale) || 1.08, 0.85, 1.45),
        numeralScale: clamp(Number(raw.numeralScale) || 0.96, 0.8, 1.22),
        numeralSlantDelta: clamp(Math.round(Number(raw.numeralSlantDelta) ?? -3), -10, 8),
        wordSlopeVariance: clamp(Number(raw.wordSlopeVariance) || 0.42, 0.05, 1.0),
        terminalTaper: clamp(Number(raw.terminalTaper) || 0.48, 0.0, 1.0),
        annotationEmphasis: clamp(Number(raw.annotationEmphasis) || 0.52, 0.1, 1.0),
        alphabetTraits,
        alphabetSummary:
          typeof raw.alphabetSummary === "string" && raw.alphabetSummary.trim()
            ? raw.alphabetSummary.trim()
            : "Captured individual height, width, slant, and pressure habits across A–Z from your uploaded handwriting.",
        inkShade: validShades.has(raw.inkShade) ? raw.inkShade : "classic-bic",
        observations:
          typeof raw.observations === "string" && raw.observations.trim()
            ? raw.observations.trim()
            : "Balanced student print-script hybrid with light rightward slant and moderate spacing.",
        wordHabitsSummary:
          typeof raw.wordHabitsSummary === "string" && raw.wordHabitsSummary.trim()
            ? raw.wordHabitsSummary.trim()
            : "Words open slightly taller and taper toward word endings; digits stay upright and clean; annotations and arrows stand out naturally.",
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // 2. Structure extracted PDF text into clean Headings, Body blocks, and Diagram suggestions
  app.post("/api/structure-document", async (req, res) => {
    try {
      const { pages, fileName, batchLabel } = req.body ?? {};
      if (!Array.isArray(pages) || pages.length === 0) {
        res.status(400).json({ error: "Document pages array is required." });
        return;
      }

      const normalizedPages = pages.map(
        (p: { pageNumber?: number; text?: string }, idx: number) => ({
          pageNumber: Number(p.pageNumber) || idx + 1,
          text: String(p.text || "").trim(),
        })
      );

      const perPageCap = Math.max(
        2500,
        Math.floor(28000 / Math.max(1, normalizedPages.length))
      );

      const combinedText = normalizedPages
        .map(
          (p) =>
            `--- PAGE ${p.pageNumber} ---\n${p.text.slice(0, perPageCap)}`
        )
        .join("\n\n");

      const firstPage = normalizedPages[0]?.pageNumber ?? 1;
      const lastPage =
        normalizedPages[normalizedPages.length - 1]?.pageNumber ?? firstPage;

      const ai = getGeminiClient();
      const prompt = `You are structuring ${batchLabel ? `section (${String(batchLabel)}) of ` : ""}an uploaded study PDF ("${String(fileName || "Document")}") into complete handwritten notebook note blocks.

CRITICAL COMPLETENESS RULE:
- Process EVERY page provided below (Pages ${firstPage} to ${lastPage}) from top to bottom.
- Preserve ALL study facts, definitions, formulas, examples, and bullet points faithfully. Do NOT summarize away paragraphs or skip later pages.

Break the text into an ordered list of blocks:
- "heading": Section titles, topic headers, or key subheadings (these will be assigned to the user's Black Pen). Keep headings crisp.
- "body": Complete study paragraphs or bulleted lists (these will be assigned to the user's Blue Pen; start bullet items with "• " separated by newlines). Clean up broken PDF line-wrap hyphenation while keeping all content intact.
- "table": REQUIRED whenever the provided pages contain a table, comparison grid, formula/units table, pipe-delimited rows, or space-aligned multi-column data. Set "type" to "table", optional "tableTitle", optional "tableCaption", and put ALL rows inside "content" formatted strictly with " | " between columns and one row per line (first line = column headers). CRITICAL: Copy EVERY row and EVERY word/number inside every cell verbatim — NEVER summarize, shorten, or omit cell content, and NEVER classify a table as a "diagram".
- "diagram": Insert helpful student diagram blocks ONLY where the provided pages explicitly reference a figure/diagram OR describe a visual process, cycle, hierarchy, graph, or architecture (NOT for data tables). Set "content" to a concise concept description and "diagramTitle" to a short title.
- "sourcePage": Exact integer page number (between ${firstPage} and ${lastPage}) where that block originates.

Return JSON with a short document "title" and "blocks" array.`;

      const response = await generateWithResilience(ai, {
        contents: `${prompt}\n\nSOURCE DOCUMENT:\n${combinedText}`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            blocks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type: { type: Type.STRING },
                  content: { type: Type.STRING },
                  diagramTitle: { type: Type.STRING },
                  tableTitle: { type: Type.STRING },
                  tableCaption: { type: Type.STRING },
                  sourcePage: { type: Type.INTEGER },
                },
                required: ["type", "content", "sourcePage"],
              },
            },
          },
          required: ["title", "blocks"],
        },
      });

      const parseDelimitedTable = (rawText: string) => {
        const lines = rawText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0 && !/^\|?[\s:-]+\|?$/.test(l));
        if (lines.length === 0) return null;

        const splitCells = (l: string): string[] => {
          if (l.includes("|")) {
            return l
              .replace(/^\|/, "")
              .replace(/\|$/, "")
              .split("|")
              .map((c) => c.trim());
          }
          if (l.includes("\t")) {
            return l.split("\t").map((c) => c.trim());
          }
          if (/\s{2,}/.test(l)) {
            return l.split(/\s{2,}/).map((c) => c.trim());
          }
          return [l];
        };

        const rows2d: string[][] = [];
        for (const line of lines) {
          const cells = splitCells(line);
          if (cells.length >= 2) {
            rows2d.push(cells);
          } else if (rows2d.length > 0 && cells[0]) {
            // Preserve wrapped single-line cell continuation instead of dropping it
            const prev = rows2d[rows2d.length - 1];
            let targetIdx = prev.length - 1;
            for (let k = prev.length - 1; k >= 0; k--) {
              if (prev[k]) {
                targetIdx = k;
                break;
              }
            }
            prev[targetIdx] = prev[targetIdx]
              ? `${prev[targetIdx]} ${cells[0]}`
              : cells[0];
          }
        }
        if (rows2d.length < 1) return null;
        const maxCols = Math.max(
          2,
          Math.min(
            10,
            rows2d.reduce((m, r) => Math.max(m, r.length), 0)
          )
        );
        const norm = (r: string[]) => {
          if (r.length <= maxCols) {
            const c = [...r];
            while (c.length < maxCols) c.push("");
            return c;
          }
          const c = r.slice(0, maxCols - 1);
          c.push(r.slice(maxCols - 1).join(" · "));
          return c;
        };
        const headers = norm(rows2d[0]).map((h, ci) => h || `Col ${ci + 1}`);
        const rows =
          rows2d.length > 1 ? rows2d.slice(1).map(norm) : [norm([])];
        return { headers, rows };
      };

      const parsed = JSON.parse((response.text ?? "{}").trim());
      const blocks = Array.isArray(parsed.blocks)
        ? parsed.blocks
            .filter(
              (b: { content?: unknown }) =>
                typeof b?.content === "string" && b.content.trim().length > 0
            )
            .map(
              (b: {
                type?: string;
                content?: string;
                diagramTitle?: string;
                tableTitle?: string;
                tableCaption?: string;
                sourcePage?: unknown;
              }) => {
                const rawPage = Number(b.sourcePage);
                const sourcePage =
                  Number.isFinite(rawPage) && rawPage >= 1
                    ? Math.round(rawPage)
                    : firstPage;

                const trimmedContent = (b.content || "").trim();
                const parsedPipe =
                  b.type === "table" ? parseDelimitedTable(trimmedContent) : null;

                const normalizedType =
                  b.type === "heading" ||
                  b.type === "diagram" ||
                  (b.type === "table" && parsedPipe)
                    ? b.type
                    : "body";

                return {
                  type: normalizedType,
                  content: trimmedContent,
                  diagramTitle:
                    typeof b.diagramTitle === "string"
                      ? b.diagramTitle.trim()
                      : undefined,
                  table:
                    normalizedType === "table" && parsedPipe
                      ? {
                          title:
                            typeof b.tableTitle === "string" && b.tableTitle.trim()
                              ? b.tableTitle.trim()
                              : undefined,
                          caption:
                            typeof b.tableCaption === "string" && b.tableCaption.trim()
                              ? b.tableCaption.trim()
                              : undefined,
                          headers: parsedPipe.headers,
                          rows: parsedPipe.rows,
                        }
                      : undefined,
                  sourcePage,
                };
              }
            )
        : [];

      res.json({
        title: typeof parsed.title === "string" ? parsed.title.trim() : "Study Notes",
        blocks,
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // 2a. Vision OCR & layout structuring for scanned / image-based PDF pages with no selectable text layer
  app.post("/api/ocr-pdf-page", async (req, res) => {
    try {
      const { pageNumber, imageBase64, mimeType, fileName } = req.body ?? {};
      if (typeof imageBase64 !== "string" || imageBase64.length < 32) {
        res.status(400).json({ error: "A valid page image is required for PDF OCR." });
        return;
      }
      const normalizedMime =
        typeof mimeType === "string" ? mimeType.toLowerCase().trim() : "image/jpeg";
      if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
        res.status(400).json({ error: "Unsupported page image format." });
        return;
      }

      const pageNum = Math.max(1, Math.round(Number(pageNumber) || 1));
      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "");
      const ai = getGeminiClient();

      const prompt = `Perform faithful OCR and layout extraction on page ${pageNum} of PDF "${String(fileName || "Document")}".

Read EVERY visible word, heading, bullet point, equation, number, table, and diagram from top to bottom cleanly without skipping text.

Return an ordered "blocks" list classifying each section:
- "heading": Title, chapter/section heading, or bold topic header (Black Pen).
- "body": Complete transcribed paragraphs, definitions, equations, or bullet lists (start bullets with "• " separated by newlines, Blue Pen). Fix line-wrap hyphenation while keeping exact facts/numbers.
- "table": Any table, schedule, or multi-column grid visible on the page. Put ALL rows inside "content" separated by " | " between columns and one row per line (first line = headers), with optional "tableTitle" and "tableCaption". CRITICAL: Transcribe EVERY row and EVERY word/number inside EVERY cell verbatim — do NOT omit, abbreviate, summarize, or leave filled cells blank, and NEVER label a bordered data table as a "diagram".
- "diagram": Any visual diagram, flowchart, labeled chart, graph, or biological/scientific illustration visible on the page (NOT bordered text/data tables). Set "diagramTitle" and write a concise description of its parts & arrows in "content".

Also return a concise "title" (if a document/chapter title is visible on this page).`;

      const response = await generateWithResilience(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime === "image/jpg" ? "image/jpeg" : normalizedMime,
                data: cleanBase64,
              },
            },
            { text: prompt },
          ],
        },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            blocks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type: { type: Type.STRING },
                  content: { type: Type.STRING },
                  diagramTitle: { type: Type.STRING },
                  tableTitle: { type: Type.STRING },
                  tableCaption: { type: Type.STRING },
                },
                required: ["type", "content"],
              },
            },
          },
          required: ["blocks"],
        },
      });

      const parsePipe = (rawText: string) => {
        const lines = rawText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0 && !/^\|?[\s:-]+\|?$/.test(l));
        if (lines.length === 0) return null;

        const splitCells = (l: string): string[] => {
          if (l.includes("|")) {
            return l
              .replace(/^\|/, "")
              .replace(/\|$/, "")
              .split("|")
              .map((c) => c.trim());
          }
          if (l.includes("\t")) {
            return l.split("\t").map((c) => c.trim());
          }
          if (/\s{2,}/.test(l)) {
            return l.split(/\s{2,}/).map((c) => c.trim());
          }
          return [l];
        };

        const rows2d: string[][] = [];
        for (const line of lines) {
          const cells = splitCells(line);
          if (cells.length >= 2) {
            rows2d.push(cells);
          } else if (rows2d.length > 0 && cells[0]) {
            const prev = rows2d[rows2d.length - 1];
            let targetIdx = prev.length - 1;
            for (let k = prev.length - 1; k >= 0; k--) {
              if (prev[k]) {
                targetIdx = k;
                break;
              }
            }
            prev[targetIdx] = prev[targetIdx]
              ? `${prev[targetIdx]} ${cells[0]}`
              : cells[0];
          }
        }
        if (rows2d.length < 1) return null;
        const maxCols = Math.max(
          2,
          Math.min(
            10,
            rows2d.reduce((m, r) => Math.max(m, r.length), 0)
          )
        );
        const norm = (r: string[]) => {
          if (r.length <= maxCols) {
            const c = [...r];
            while (c.length < maxCols) c.push("");
            return c;
          }
          const c = r.slice(0, maxCols - 1);
          c.push(r.slice(maxCols - 1).join(" · "));
          return c;
        };
        const headers = norm(rows2d[0]).map((h, ci) => h || `Col ${ci + 1}`);
        const rows = rows2d.length > 1 ? rows2d.slice(1).map(norm) : [norm([])];
        return { headers, rows };
      };

      const parsed = JSON.parse((response.text ?? "{}").trim());
      const blocks = Array.isArray(parsed.blocks)
        ? parsed.blocks
            .filter(
              (b: { content?: unknown }) =>
                typeof b?.content === "string" && b.content.trim().length > 0
            )
            .map(
              (b: {
                type?: string;
                content?: string;
                diagramTitle?: string;
                tableTitle?: string;
                tableCaption?: string;
              }) => {
                const trimmedContent = (b.content || "").trim();
                const parsedPipe =
                  b.type === "table" ? parsePipe(trimmedContent) : null;
                const normalizedType =
                  b.type === "heading" ||
                  b.type === "diagram" ||
                  (b.type === "table" && parsedPipe)
                    ? b.type
                    : "body";
                return {
                  type: normalizedType,
                  content: trimmedContent,
                  diagramTitle:
                    typeof b.diagramTitle === "string"
                      ? b.diagramTitle.trim()
                      : undefined,
                  table:
                    normalizedType === "table" && parsedPipe
                      ? {
                          title:
                            typeof b.tableTitle === "string" && b.tableTitle.trim()
                              ? b.tableTitle.trim()
                              : undefined,
                          caption:
                            typeof b.tableCaption === "string" && b.tableCaption.trim()
                              ? b.tableCaption.trim()
                              : undefined,
                          headers: parsedPipe.headers,
                          rows: parsedPipe.rows,
                        }
                      : undefined,
                  sourcePage: pageNum,
                };
              }
            )
        : [];

      const rawLines: Array<{ text: string; isHeading: boolean }> = [];
      for (const b of blocks) {
        if (b.type === "heading") {
          rawLines.push({ text: b.content, isHeading: true });
        } else if (b.type === "body") {
          for (const ln of b.content.split(/\r?\n/)) {
            const trimmed = ln.trim();
            if (trimmed) rawLines.push({ text: trimmed, isHeading: false });
          }
        }
      }

      res.json({
        title: typeof parsed.title === "string" ? parsed.title.trim() : "",
        blocks,
        rawLines,
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // 2b. Extract a structured handwritten TableSpec from PDF text or a PDF page snapshot image
  app.post("/api/extract-table", async (req, res) => {
    try {
      const { text, title, imageBase64, mimeType } = req.body ?? {};
      if (typeof text !== "string" && typeof imageBase64 !== "string") {
        res.status(400).json({ error: "Provide text or a PDF page image to extract a table." });
        return;
      }

      const ai = getGeminiClient();
      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [];

      if (typeof imageBase64 === "string" && imageBase64.length > 32) {
        const normalizedMime =
          typeof mimeType === "string" ? mimeType.toLowerCase().trim() : "image/jpeg";
        if (ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
          parts.push({
            inlineData: {
              mimeType: normalizedMime === "image/jpg" ? "image/jpeg" : normalizedMime,
              data: imageBase64.replace(/^data:[^;]+;base64,/, ""),
            },
          });
        }
      }

      const prompt = `Extract or organize the ${imageBase64 ? "main table visible in this PDF page image" : "tabular content below"} into a clean student notebook table.
Title hint: "${String(title || "")}"
Source text: "${String(text || "").slice(0, 12000)}"

Rules:
- Preserve ALL rows and EVERY word, number, unit, symbol, and detail written inside every cell verbatim. NEVER summarize, shorten, or omit cell text.
- Preserve all columns (2 to 8 columns in "headers") so no cell content is dropped.
- Return "title", optional "caption", "headers" (array of strings), and "rows" (array of string arrays, each row matching headers length).`;

      parts.push({ text: prompt });

      const response = await generateWithResilience(ai, {
        contents: { parts },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            caption: { type: Type.STRING },
            headers: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            rows: {
              type: Type.ARRAY,
              items: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
          },
          required: ["headers", "rows"],
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      const rawHeaders = Array.isArray(parsed.headers)
        ? parsed.headers.map((h: unknown) => String(h ?? "").trim())
        : [];
      const rawRows = Array.isArray(parsed.rows)
        ? parsed.rows.filter((r: unknown) => Array.isArray(r))
        : [];
      const maxRowLen = rawRows.reduce(
        (m: number, r: unknown[]) => Math.max(m, r.length),
        0
      );
      const colCount = Math.max(2, rawHeaders.length, maxRowLen);
      const safeHeaders: string[] = [];
      for (let i = 0; i < colCount; i++) {
        safeHeaders.push(rawHeaders[i] || `Col ${i + 1}`);
      }
      const rows = rawRows.map((r: unknown[]) => {
        const cells = r.map((c) => String(c ?? "").trim());
        while (cells.length < colCount) cells.push("");
        return cells.slice(0, colCount);
      });

      res.json({
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title.trim()
            : title || "Study Summary Table",
        caption:
          typeof parsed.caption === "string" && parsed.caption.trim()
            ? parsed.caption.trim()
            : undefined,
        headers: safeHeaders,
        rows,
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // 3. Generate structured hand-sketched student diagram primitives from text or an embedded figure image
  app.post("/api/generate-diagram", async (req, res) => {
    try {
      const { conceptText, title, imageBase64, mimeType } = req.body ?? {};
      if (typeof conceptText !== "string" && typeof imageBase64 !== "string") {
        res.status(400).json({ error: "Provide conceptText or an image to sketch." });
        return;
      }

      const ai = getGeminiClient();
      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [];

      if (typeof imageBase64 === "string" && imageBase64.length > 32) {
        const normalizedMime =
          typeof mimeType === "string" ? mimeType.toLowerCase().trim() : "image/png";
        if (ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
          parts.push({
            inlineData: {
              mimeType: normalizedMime === "image/jpg" ? "image/jpeg" : normalizedMime,
              data: imageBase64.replace(/^data:[^;]+;base64,/, ""),
            },
          });
        }
      }

      const prompt = `Convert this study concept${imageBase64 ? " / figure image" : ""} into a clean, clear, student-style notebook diagram using simple 2D vector primitives in a normalized 0..100 coordinate canvas (width 100, height 62).

Concept / Title: "${String(title || "")}"
Details: "${String(conceptText || "").slice(0, 1500)}"

Rules for clean, readable student sketches:
- Keep layouts uncluttered with 4 to 14 primitives total.
- Use "black" color for main structural boxes, axes, primary outlines, and headers; use "blue" for flow arrows, secondary notes, curves, and annotations.
- Supported element kinds:
  - "box": rectangle at (x, y) top-left, width w, height h, optional short centered "label"
  - "circle": circle centered at (x, y), radius r, optional centered "label"
  - "ellipse": ellipse centered at (x, y), radii rx, ry, optional centered "label"
  - "arrow": directional arrow from (x, y) to (x2, y2), optional short midpoint "label"
  - "line": straight segment from (x, y) to (x2, y2), optional "dashed": true
  - "curve": smooth arc/curve from (x, y) to (x2, y2) curving via control offset, optional "label"
  - "label": standalone hand-lettered annotation text at (x, y)
- Keep all coordinates safely inside x: 6..94, y: 8..56 so labels never clip.
- Keep every "label" ultra-concise (1 to 4 words max) so it fits cleanly inside or beside shapes in handwriting.`;

      parts.push({ text: prompt });

      const response = await generateWithResilience(ai, {
        contents: { parts },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            caption: { type: Type.STRING },
            elements: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  kind: { type: Type.STRING },
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  x2: { type: Type.NUMBER },
                  y2: { type: Type.NUMBER },
                  w: { type: Type.NUMBER },
                  h: { type: Type.NUMBER },
                  r: { type: Type.NUMBER },
                  rx: { type: Type.NUMBER },
                  ry: { type: Type.NUMBER },
                  label: { type: Type.STRING },
                  color: { type: Type.STRING },
                  dashed: { type: Type.BOOLEAN },
                  fontSize: { type: Type.STRING },
                },
                required: ["kind", "x", "y", "color"],
              },
            },
          },
          required: ["title", "elements"],
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      const validKinds = new Set([
        "box",
        "circle",
        "ellipse",
        "arrow",
        "line",
        "curve",
        "label",
      ]);

      const elements = Array.isArray(parsed.elements)
        ? parsed.elements
            .filter((el: { kind?: string }) => validKinds.has(el?.kind || ""))
            .map((el: Record<string, unknown>) => ({
              kind: String(el.kind),
              x: clamp(Number(el.x) || 50, 2, 98),
              y: clamp(Number(el.y) || 30, 2, 60),
              x2: el.x2 !== undefined ? clamp(Number(el.x2) || 60, 2, 98) : undefined,
              y2: el.y2 !== undefined ? clamp(Number(el.y2) || 30, 2, 60) : undefined,
              w: el.w !== undefined ? clamp(Number(el.w) || 22, 6, 86) : undefined,
              h: el.h !== undefined ? clamp(Number(el.h) || 12, 5, 45) : undefined,
              r: el.r !== undefined ? clamp(Number(el.r) || 8, 2, 26) : undefined,
              rx: el.rx !== undefined ? clamp(Number(el.rx) || 12, 3, 40) : undefined,
              ry: el.ry !== undefined ? clamp(Number(el.ry) || 8, 3, 25) : undefined,
              label: typeof el.label === "string" ? el.label.trim().slice(0, 48) : undefined,
              color: el.color === "black" ? "black" : "blue",
              dashed: Boolean(el.dashed),
              fontSize:
                el.fontSize === "lg" || el.fontSize === "sm" ? el.fontSize : "md",
            }))
        : [];

      res.json({
        title:
          typeof parsed.title === "string" && parsed.title.trim()
            ? parsed.title.trim()
            : title || "Concept Diagram",
        caption: typeof parsed.caption === "string" ? parsed.caption.trim() : undefined,
        elements,
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // 4. Optional Gemini Vision refinement for uploaded custom blank notebook/exam sheet pages
  app.post("/api/analyze-paper", async (req, res) => {
    try {
      const { imageBase64, mimeType } = req.body ?? {};
      if (typeof imageBase64 !== "string" || imageBase64.length < 32) {
        res.status(400).json({ error: "A valid blank page image is required." });
        return;
      }
      const normalizedMime =
        typeof mimeType === "string" ? mimeType.toLowerCase().trim() : "image/jpeg";
      if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
        res.status(400).json({ error: "Unsupported image format. Use PNG, JPEG, or WebP." });
        return;
      }

      const ai = getGeminiClient();
      const prompt = `Inspect this blank notebook or exam sheet page (normalized to a 1240 x 1754 pixel canvas).
Estimate the exact writing area coordinates in 1240x1754 space:
- topMargin: Y pixel (80..360) where the first line of student writing should sit.
- leftMargin: X pixel (60..340) immediately to the right of any vertical red/gray margin line (or ~110 if unruled).
- rightMargin: distance in pixels (40..280) from the right edge of the 1240px canvas so writing stays safely inside the sheet.
- lineHeight: vertical distance in pixels (28..76) between consecutive horizontal ruled lines (use ~46 if unruled).
- note: 1 short sentence summarizing the detected page layout.`;

      const response = await generateWithResilience(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime === "image/jpg" ? "image/jpeg" : normalizedMime,
                data: imageBase64.replace(/^data:[^;]+;base64,/, ""),
              },
            },
            { text: prompt },
          ],
        },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            topMargin: { type: Type.NUMBER },
            leftMargin: { type: Type.NUMBER },
            rightMargin: { type: Type.NUMBER },
            lineHeight: { type: Type.NUMBER },
            note: { type: Type.STRING },
          },
          required: ["topMargin", "leftMargin", "rightMargin", "lineHeight", "note"],
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      res.json({
        topMargin: clamp(Math.round(Number(parsed.topMargin) || 162), 60, 360),
        leftMargin: clamp(Math.round(Number(parsed.leftMargin) || 152), 60, 340),
        rightMargin: clamp(Math.round(Number(parsed.rightMargin) || 82), 40, 280),
        lineHeight: clamp(Math.round(Number(parsed.lineHeight) || 48), 28, 76),
        note:
          typeof parsed.note === "string" && parsed.note.trim()
            ? parsed.note.trim()
            : "AI vision calibrated page margins and ruled spacing.",
      });
    } catch (err) {
      const { status, message } = extractApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Ensure /api/* routes always return JSON on 404 or middleware errors
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  app.use(
    (
      err: { status?: number; type?: string; message?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith("/api")) {
        const status =
          err.type === "entity.too.large"
            ? 413
            : typeof err.status === "number"
            ? err.status
            : 500;
        const message =
          err.type === "entity.too.large"
            ? "Uploaded image is too large. Please try a smaller photo."
            : err.message || "Unexpected server error.";
        res.status(status).json({ error: message });
        return;
      }
      next(err);
    }
  );

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`InkClone Notes server running on http://0.0.0.0:${PORT}`);
  });
}

createApp();
