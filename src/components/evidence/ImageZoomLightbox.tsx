import React, { useEffect, useState } from 'react';
import { X, ZoomIn, ZoomOut } from 'lucide-react';

interface ImageZoomLightboxProps {
  open: boolean;
  src: string;
  alt: string;
  onClose: () => void;
}

const ZOOM_LEVELS = [0.75, 1, 1.5, 2, 2.5];

export const ImageZoomLightbox: React.FC<ImageZoomLightboxProps> = ({
  open,
  src,
  alt,
  onClose,
}) => {
  const [zoomIdx, setZoomIdx] = useState(1);

  useEffect(() => {
    if (!open) return;
    setZoomIdx(1);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onClose]);

  if (!open) return null;
  const zoom = ZOOM_LEVELS[zoomIdx] ?? 1;

  return (
    <div
      className="fixed inset-0 z-80 flex flex-col bg-ink/90 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Full-screen image preview: ${alt}`}
      data-testid="image-zoom-lightbox"
    >
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 rounded-t-[6px] border border-white/15 bg-[#1B1F1D] px-4 py-2.5 text-white">
        <span className="font-mono text-xs truncate">{alt}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
            disabled={zoomIdx <= 0}
            aria-label="Zoom out image"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-white/20 bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setZoomIdx(1)}
            aria-label="Reset image zoom to 100%"
            className="h-8 rounded-[4px] border border-white/20 bg-white/10 px-2.5 font-mono text-xs hover:bg-white/20 cursor-pointer"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoomIdx((i) => Math.min(ZOOM_LEVELS.length - 1, i + 1))}
            disabled={zoomIdx >= ZOOM_LEVELS.length - 1}
            aria-label="Zoom in image"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-white/20 bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close full-screen image preview"
            className="ml-1 inline-flex h-8 items-center gap-1 rounded-[4px] border border-white/20 bg-white/10 px-2.5 text-xs font-medium hover:bg-white/20 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            Close
          </button>
        </div>
      </div>

      <div
        className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center overflow-auto rounded-b-[6px] border-x border-b border-white/15 bg-black/70 p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <img
          src={src}
          alt={alt}
          style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
          className="max-h-[78vh] max-w-full object-contain transition-transform duration-150 rounded-[2px] bg-white"
        />
      </div>
    </div>
  );
};
