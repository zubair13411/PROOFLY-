import React, { useState } from 'react';
import { FileCheck2 } from 'lucide-react';

interface SafeImageProps {
  src: string;
  alt: string;
  caption?: string;
  aspectClass?: string;
  className?: string;
}

export const SafeImage: React.FC<SafeImageProps> = ({
  src,
  alt,
  caption,
  aspectClass = 'aspect-[16/10]',
  className = '',
}) => {
  const [errored, setErrored] = useState(false);

  return (
    <figure className={`overflow-hidden rounded-[6px] border border-neutral-border bg-charcoal ${className}`}>
      <div className={`relative w-full ${aspectClass} overflow-hidden bg-charcoal`}>
        {!errored ? (
          <img
            src={src}
            alt={alt}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setErrored(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-charcoal px-6 text-center text-ivory/80">
            <FileCheck2 className="h-7 w-7 text-brass" aria-hidden="true" />
            <p className="text-sm font-medium">{alt}</p>
          </div>
        )}
      </div>
      {caption && (
        <figcaption className="border-t border-neutral-border bg-ivory-elevated px-4 py-2.5 text-xs text-slate">
          {caption}
        </figcaption>
      )}
    </figure>
  );
};
