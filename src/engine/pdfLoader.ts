import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPdfPlan {
  imageUrl: string;
  width: number;
  height: number;
  page: number;
  totalPages: number;
}

/**
 * Renders a floor plan page from an uploaded PDF blueprint into a crisp raster image.
 */
export async function renderPdfFloorPlan(
  file: File,
  pageNumber = 1
): Promise<RenderedPdfPlan> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const clampedPage = Math.max(1, Math.min(totalPages, pageNumber));
  const page = await pdf.getPage(clampedPage);

  // Render at 2.0x scale capped reasonably so large A1 architectural sheets stay responsive
  const baseViewport = page.getViewport({ scale: 1 });
  const targetScale = Math.min(2.2, 2200 / Math.max(baseViewport.width, baseViewport.height));
  const viewport = page.getViewport({ scale: Math.max(1.2, targetScale) });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);

  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Could not obtain 2D canvas context for PDF rendering.');
  }

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvas, canvasContext: context, viewport }).promise;

  return {
    imageUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
    page: clampedPage,
    totalPages,
  };
}
