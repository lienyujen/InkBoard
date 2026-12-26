import { useEffect, useRef } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type PdfDoc = pdfjs.PDFDocumentProxy;

export async function loadPdf(base64: string): Promise<PdfDoc> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return pdfjs.getDocument({ data: bytes }).promise;
}

interface Props {
  doc: PdfDoc;
  page: number; // 0-based
  invert: boolean;
}

/** PDF 頁面背景：置中、等比例縮放至畫面；invert 時白紙變黑板（CSS 反色） */
export default function PdfView({ doc, page, invert }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const pdfPage = await doc.getPage(page + 1);
      if (cancelled || !canvasRef.current) return;
      const viewport0 = pdfPage.getViewport({ scale: 1 });
      const scale = Math.min(
        window.innerWidth / viewport0.width,
        window.innerHeight / viewport0.height,
      );
      const dpr = window.devicePixelRatio || 1;
      const viewport = pdfPage.getViewport({ scale: scale * dpr });
      const canvas = canvasRef.current;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = `${viewport.width / dpr}px`;
      canvas.style.height = `${viewport.height / dpr}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [doc, page]);

  return (
    <div className={`doc-background${invert ? ' inverted' : ''}`}>
      <canvas ref={canvasRef} />
    </div>
  );
}
