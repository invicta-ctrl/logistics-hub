import { MAX_PRINT_PAGES } from "./printing-policy";

function validPageCount(n: number): number | null {
  return Number.isInteger(n) && n >= 1 && n <= MAX_PRINT_PAGES ? n : null;
}

/** Zero-dependency page count detector for images, PDFs, PPTX, XLSX, and uncompressed DOCX metadata. */
export function detectPageCountFromBytes(bytes: Uint8Array, fileName: string): number | null {
  if (bytes.byteLength === 0) return null;
  const lower = fileName.trim().toLowerCase();

  if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp")) {
    return 1;
  }

  const text = new TextDecoder("latin1").decode(bytes);

  if (lower.endsWith(".pdf")) {
    const pageMatches = text.match(/\/Type\s*\/Page(?![sA-Za-z0-9_])/g);
    if (pageMatches && pageMatches.length > 0) {
      return validPageCount(pageMatches.length);
    }
    let maxCount = 0;
    const countRe = /\/Count\s+(\d+)/g;
    let m: RegExpExecArray | null;
    while ((m = countRe.exec(text)) !== null) {
      const val = Number(m[1]);
      if (Number.isInteger(val) && val > maxCount) maxCount = val;
    }
    return maxCount > 0 ? validPageCount(maxCount) : null;
  }

  if (lower.endsWith(".pptx")) {
    const slides = new Set(text.match(/ppt\/slides\/slide\d+\.xml/g) ?? []);
    return slides.size > 0 ? validPageCount(slides.size) : null;
  }

  if (lower.endsWith(".xlsx")) {
    const sheets = new Set(text.match(/xl\/worksheets\/sheet\d+\.xml/g) ?? []);
    return sheets.size > 0 ? validPageCount(sheets.size) : null;
  }

  if (lower.endsWith(".docx")) {
    const match = /<Pages>(\d+)<\/Pages>/i.exec(text);
    if (match) return validPageCount(Number(match[1]));
    return null;
  }

  return null;
}

export async function detectFilePageCount(file: File): Promise<number | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return detectPageCountFromBytes(bytes, file.name);
  } catch {
    return null;
  }
}
