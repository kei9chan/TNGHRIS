import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
export default function MemoPreview({
  file,
  name,
  onClose,
}: {
  file: Blob;
  name: string;
  onClose: () => void;
}) {
  const [url, setUrl] = useState('');
  const frame = useRef<HTMLIFrameElement>(null),
    close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    close.current?.focus();
    const u = URL.createObjectURL(file);
    setUrl(u);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', key);
    return () => {
      URL.revokeObjectURL(u);
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, [file]);
  return createPortal(
    <div className="memo-overlay" role="dialog" aria-modal="true" aria-label="Employee copy">
      <div className="memo-preview-head">
        <strong>Employee copy</strong>
        <div>
          <a href={url} download={name + '.pdf'}>
            Download PDF
          </a>
          <button onClick={() => frame.current?.contentWindow?.print()}>Print</button>
          <button ref={close} onClick={onClose}>
            Close preview
          </button>
        </div>
      </div>
      {url && <iframe ref={frame} src={url} title="Employee memo and selected annexes" />}
    </div>,
    document.body,
  );
}
