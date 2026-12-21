import React, { useState } from 'react';
import { AlertCircle, Check, Copy } from 'lucide-react';
import { copyToClipboard } from '../../utils/clipboard';

interface CopyFeedbackProps {
  value: string;
  label?: string;
}

export const CopyFeedback: React.FC<CopyFeedbackProps> = ({ value, label = 'Copy' }) => {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const handleCopy = async () => {
    const ok = await copyToClipboard(value);
    if (ok) {
      setState('copied');
      window.setTimeout(() => setState('idle'), 1800);
    } else {
      setState('failed');
      window.setTimeout(() => setState('idle'), 2200);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={
        state === 'copied'
          ? 'Copied to clipboard'
          : state === 'failed'
            ? 'Copy blocked by browser'
            : `${label}: ${value}`
      }
      className="inline-flex items-center gap-1.5 rounded-[4px] border border-neutral-border bg-white px-2.5 py-1 text-xs font-medium text-ink hover:bg-ivory transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      {state === 'copied' ? (
        <>
          <Check className="h-3.5 w-3.5 text-[#1C5332]" aria-hidden="true" />
          <span>Copied</span>
        </>
      ) : state === 'failed' ? (
        <>
          <AlertCircle className="h-3.5 w-3.5 text-[#8C2323]" aria-hidden="true" />
          <span>Copy unavailable</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5 text-slate" aria-hidden="true" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
};
