import { useState } from "react";
import { Sparkles } from "lucide-react";
import type {
  ExtractedPdfPage,
  HandwritingProfile,
  NoteBlock,
  PaperRenderOptions,
  WorkspaceStep,
} from "./types/notes";
import {
  DEFAULT_HANDWRITING_PROFILE,
  DEMO_HANDWRITING_PROFILE,
  DEMO_NOTE_BLOCKS,
  DEMO_STUDY_TITLE,
  createDemoSampleImageDataUrl,
} from "./data/demoSample";
import { HandwritingCalibration } from "./components/HandwritingCalibration";
import { PdfBlockEditor } from "./components/PdfBlockEditor";
import { HandwrittenPreview } from "./components/HandwrittenPreview";

export default function App() {
  const [step, setStep] = useState<WorkspaceStep>(1);
  const [profile, setProfile] = useState<HandwritingProfile>(
    DEFAULT_HANDWRITING_PROFILE
  );
  const [docTitle, setDocTitle] = useState<string>("Untitled Study Notes");
  const [blocks, setBlocks] = useState<NoteBlock[]>([]);
  const [pdfPages, setPdfPages] = useState<ExtractedPdfPage[]>([]);
  const [paperOptions, setPaperOptions] = useState<PaperRenderOptions>({
    template: "classic-ruled",
    ambientLighting: true,
    showPageNumbers: true,
    paperGrain: true,
    showAlignmentGuides: false,
  });

  const handleLoadDemoSample = () => {
    const sampleImg = createDemoSampleImageDataUrl();
    setProfile({
      ...DEMO_HANDWRITING_PROFILE,
      sampleImageUrl: sampleImg,
    });
    setDocTitle(DEMO_STUDY_TITLE);
    setBlocks(DEMO_NOTE_BLOCKS.map((b) => ({ ...b })));
    setPdfPages([]);
    if (step === 1) {
      setStep(2);
    }
  };

  const handleResetCalibration = () => {
    setProfile(DEFAULT_HANDWRITING_PROFILE);
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1380px] items-center justify-between gap-8 px-4 py-3 sm:px-6 lg:px-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setStep(1)}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            InkClone Notes
          </button>

          {/* Zone 2: Step Progress Navigation */}
          <nav
            aria-label="Conversion workflow steps"
            className="flex items-center gap-2 overflow-x-auto sm:gap-6"
          >
            <button
              type="button"
              onClick={() => setStep(1)}
              className={`border-b-2 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                step === 1
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              1. Handwriting Sample
            </button>
            <button
              type="button"
              onClick={() => setStep(2)}
              className={`border-b-2 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                step === 2
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              2. PDF & Heading Setup
            </button>
            <button
              type="button"
              onClick={() => setStep(3)}
              className={`border-b-2 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                step === 3
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              3. Handwritten Preview
            </button>
          </nav>

          {/* Zone 3: Single Primary Header Action */}
          <div className="hidden sm:flex items-center shrink-0">
            <button
              type="button"
              onClick={handleLoadDemoSample}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Load Demo Sample
            </button>
          </div>
        </div>
      </header>

      {/* Main Step Viewport */}
      <main className="flex-1">
        {step === 1 && (
          <HandwritingCalibration
            profile={profile}
            onChangeProfile={setProfile}
            onLoadDemo={handleLoadDemoSample}
            onContinue={() => setStep(2)}
            onResetDefault={handleResetCalibration}
          />
        )}

        {step === 2 && (
          <PdfBlockEditor
            docTitle={docTitle}
            onChangeDocTitle={setDocTitle}
            blocks={blocks}
            onChangeBlocks={setBlocks}
            pdfPages={pdfPages}
            onChangePdfPages={setPdfPages}
            profile={profile}
            onLoadDemo={() => {
              handleLoadDemoSample();
              setStep(2);
            }}
            onBack={() => setStep(1)}
            onContinue={() => setStep(3)}
          />
        )}

        {step === 3 && (
          <HandwrittenPreview
            docTitle={docTitle}
            blocks={blocks.length > 0 ? blocks : DEMO_NOTE_BLOCKS}
            profile={profile}
            onChangeProfile={setProfile}
            paperOptions={paperOptions}
            onChangePaperOptions={setPaperOptions}
            onBackToEditor={() => setStep(2)}
          />
        )}
      </main>
    </div>
  );
}
