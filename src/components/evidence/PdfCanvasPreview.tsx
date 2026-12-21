import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { SecondaryButton } from '../ui/Button';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerSrc;

interface PdfCanvasPreviewProps {
  blob: Blob;
  fileName: string;
  compact?: boolean;
  onRetry?: () => void;
}

const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2];

export const PdfCanvasPreview: React.FC<PdfCanvasPreviewProps> = ({
  blob,
  fileName,
  compact = false,
  onRetry,
}) => {
  const inlineCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [docLoading, setDocLoading] = useState(true);
  const [docError, setDocError] = useState<string | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoomIdx, setZoomIdx] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [renderTick, setRenderTick] = useState(0);
  const [renderedPage, setRenderedPage] = useState<number | null>(null);

  const zoom = ZOOM_STEPS[zoomIdx] ?? 1;

  // Load PDF document once per blob
  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    setDocLoading(true);
    setDocError(null);
    setPageCount(0);
    setCurrentPage(1);
    setRenderedPage(null);

    const load = async () => {
      try {
        const ab = await blob.arrayBuffer();
        if (cancelled) return;
        const data = new Uint8Array(ab);
        loadingTask = pdfjsLib.getDocument({
          data,
          disableAutoFetch: true,
          disableStream: true,
        });
        const pdf = await loadingTask.promise;
        if (cancelled) {
          return;
        }
        pdfDocRef.current = pdf;
        setPageCount(pdf.numPages);
        setCurrentPage(1);
        setDocLoading(false);
        setRenderTick((t) => t + 1);
      } catch (err) {
        if (cancelled) return;
        setDocError(
          err instanceof Error
            ? `PDF preview could not be rendered: ${err.message}`
            : 'PDF preview could not be rendered.'
        );
        setDocLoading(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
      pdfDocRef.current = null;
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [blob, reloadNonce]);

  // Render active page onto inline or fullscreen canvas
  useEffect(() => {
    const pdf = pdfDocRef.current;
    const canvas = fullscreen ? fullCanvasRef.current : inlineCanvasRef.current;
    if (!pdf || !canvas || pageCount < 1) return;

    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const renderPage = async () => {
      try {
        const safePageNum = Math.min(Math.max(1, currentPage), pageCount);
        const page = await pdf.getPage(safePageNum);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const containerWidth = canvas.parentElement?.clientWidth || (fullscreen ? 900 : 680);
        const fitScale = Math.max(0.5, Math.min(2.2, (containerWidth - 24) / baseViewport.width));
        const effectiveScale = fitScale * zoom;
        const viewport = page.getViewport({ scale: effectiveScale });
        const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);

        canvas.width = Math.ceil(viewport.width * dpr);
        canvas.height = Math.ceil(viewport.height * dpr);
        canvas.style.width = `${Math.ceil(viewport.width)}px`;
        canvas.style.height = `${Math.ceil(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        renderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
        if (!cancelled) {
          setRenderedPage(safePageNum);
        }
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'RenderingCancelledException') return;
        setDocError('Unable to draw this PDF page. Try retrying or downloading the file.');
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore cancellation race
        }
      }
    };
  }, [currentPage, fullscreen, pageCount, renderTick, zoom]);

  // Escape closes fullscreen modal
  useEffect(() => {
    if (!fullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.stopPropagation();
        setFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [fullscreen]);

  const handleRetry = () => {
    if (onRetry) {
      onRetry();
    } else {
      setReloadNonce((n) => n + 1);
    }
  };

  if (docError) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] p-3 text-xs text-[#8C2323]"
      >
        <div className="flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{docError}</span>
        </div>
        <SecondaryButton size="sm" onClick={handleRetry}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </SecondaryButton>
      </div>
    );
  }

  const toolbar = (inModal: boolean) => (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border bg-ivory px-3 py-2 text-xs">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
          disabled={currentPage <= 1 || docLoading}
          aria-label="Previous PDF page"
          className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-neutral-border bg-white text-ink hover:bg-ivory-elevated disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <span className="font-mono text-[11px] text-slate px-1.5">
          {pageCount > 0 ? `Page ${currentPage} of ${pageCount}` : 'Loading PDF...'}
        </span>
        <button
          type="button"
          onClick={() => setCurrentPage((p) => Math.min(pageCount, p + 1))}
          disabled={currentPage >= pageCount || docLoading}
          aria-label="Next PDF page"
          className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-neutral-border bg-white text-ink hover:bg-ivory-elevated disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
          disabled={zoomIdx <= 0}
          aria-label="Zoom out PDF"
          className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-neutral-border bg-white text-ink hover:bg-ivory-elevated disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
        >
          <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setZoomIdx(1)}
          aria-label="Reset PDF zoom to 100%"
          className="rounded-[3px] border border-neutral-border bg-white px-2 h-7 font-mono text-[11px] text-ink hover:bg-ivory-elevated cursor-pointer"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
          disabled={zoomIdx >= ZOOM_STEPS.length - 1}
          aria-label="Zoom in PDF"
          className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] border border-neutral-border bg-white text-ink hover:bg-ivory-elevated disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
        >
          <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        {!inModal ? (
          <button
            type="button"
            onClick={() => setFullscreen(true)}
            aria-label={`Open full-screen PDF preview for ${fileName}`}
            className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 text-[11px] font-medium text-ink hover:bg-ivory-elevated cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Full Screen</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setFullscreen(false)}
            aria-label="Close full-screen PDF preview"
            className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 text-[11px] font-medium text-ink hover:bg-ivory-elevated cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Close
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div
        className="rounded-[4px] border border-neutral-border bg-white overflow-hidden"
        data-testid="pdf-canvas-preview"
        data-page-count={pageCount}
        data-rendered-page={renderedPage ?? 0}
      >
        {toolbar(false)}
        <div
          className={`${compact ? 'max-h-[380px]' : 'max-h-[500px]'} overflow-auto bg-[#F3F1EC] p-3 flex justify-center`}
        >
          {docLoading ? (
            <div className="py-12 text-xs text-slate">Rendering PDF page preview...</div>
          ) : (
            <canvas
              ref={inlineCanvasRef}
              aria-label={`PDF preview of ${fileName}, page ${currentPage} of ${pageCount}`}
              className="block rounded-[2px] shadow-sm bg-white max-w-none"
            />
          )}
        </div>
      </div>

      {fullscreen && (
        <div
          className="fixed inset-0 z-80 flex flex-col bg-ink/85 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`Full-screen PDF preview: ${fileName}`}
        >
          <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col overflow-hidden rounded-[6px] border border-neutral-border bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-neutral-border bg-white px-4 py-2.5">
              <span className="font-mono text-xs font-semibold text-ink truncate">{fileName}</span>
            </div>
            {toolbar(true)}
            <div className="flex-1 overflow-auto bg-[#E9E6DE] p-4 flex justify-center items-start">
              <canvas
                ref={fullCanvasRef}
                aria-label={`Full-screen PDF page ${currentPage} of ${fileName}`}
                className="block rounded-[2px] shadow-md bg-white max-w-none"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
