import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';

GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

/**
 * Formats text items from a PDF.js page into clean text with line breaks.
 * @param {Array<{ str?: string, hasEOL?: boolean }>} items
 * @returns {string}
 */
function formatPageText(items) {
  let text = '';
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    text += item.str;
    text += item.hasEOL ? '\n' : ' ';
  }
  return text.replace(/[ \t]+\n/g, '\n').trim();
}

/**
 * Extracts selectable text from a PDF File or Blob.
 * Throws if the PDF contains no selectable text (e.g. scanned image-only PDF).
 *
 * @param {File|Blob} file
 * @returns {Promise<string>}
 */
export async function extractTextFromPdf(file) {
  const data = await file.arrayBuffer();
  const loadingTask = getDocument({ data });
  const pdf = await loadingTask.promise;

  try {
    const pages = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const pageText = formatPageText(content.items);
      if (pageText) {
        pages.push(pageText);
      }
    }

    const fullText = pages.join('\n\n').trim();
    if (!fullText) {
      throw new Error(
        'No selectable text found in this PDF. It may be a scanned or image-only PDF, so please upload a photo or screenshot instead.',
      );
    }

    return fullText;
  } finally {
    await pdf.destroy();
  }
}
