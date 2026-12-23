import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import { nativeImage } from 'electron';
import { PDFDocument } from 'pdf-lib';
import { sanitizeFileSegment } from './security';

export interface NormalizationResult {
  success: boolean;
  outputPath?: string;
  outputMimeType?: string;
  outputSize?: number;
  pageCount?: number;
  sourceFormat?: string;
  errorCode?: string;
  errorDetails?: string;
}

export interface NormalizationOptions {
  paperSize?: string;
  orientation?: 'PORTRAIT' | 'LANDSCAPE' | 'AUTO';
  fileIndex?: number;
}

const PAPER_SIZES_PT: Record<string, [number, number]> = {
  A4: [595.28, 841.89],
  LETTER: [612, 792],
  LEGAL: [612, 1008],
  A3: [841.89, 1190.55],
  A5: [419.53, 595.28],
};

function resolvePageDimensions(
  imageWidth: number,
  imageHeight: number,
  paperSize?: string,
  orientation?: 'PORTRAIT' | 'LANDSCAPE' | 'AUTO'
): [number, number] {
  const key = (paperSize || '').trim().toUpperCase();
  const base = PAPER_SIZES_PT[key];
  if (!base) {
    // Preserve native aspect ratio when no standard paper size was specified
    return [imageWidth, imageHeight];
  }
  const [w, h] = base;
  const isLandscape =
    orientation === 'LANDSCAPE'
      ? true
      : orientation === 'AUTO'
        ? imageWidth > imageHeight
        : false;
  return isLandscape ? [h, w] : [w, h];
}

export async function normalizeDocument(
  inputPath: string,
  jobId: string,
  fileId: string,
  mimeType: string,
  spoolDir: string,
  options: NormalizationOptions = {}
): Promise<NormalizationResult> {
  const normalizedDir = path.join(spoolDir, 'normalized');
  if (!fs.existsSync(normalizedDir)) {
    await fsPromises.mkdir(normalizedDir, { recursive: true });
  }

  const safeJob = sanitizeFileSegment(jobId, 'job');
  const safeFile = sanitizeFileSegment(fileId || 'default', 'default');
  const indexSegment = typeof options.fileIndex === 'number' ? `F${options.fileIndex}_` : '';
  const outputPath = path.join(normalizedDir, `FLUXA_JOB_${safeJob}_${indexSegment}${safeFile}-ready.pdf`);
  const tempOutputPath = `${outputPath}.${process.pid}.${Date.now()}.tmp`;

  try {
    const inputBuffer = await fsPromises.readFile(inputPath);
    const lowerMime = (mimeType || '').toLowerCase();
    const sourceFormat = lowerMime.split('/')[1]?.toUpperCase() || 'UNKNOWN';

    if (lowerMime === 'application/pdf') {
      try {
        const pdfDoc = await PDFDocument.load(inputBuffer, { ignoreEncryption: false });
        const pageCount = pdfDoc.getPageCount();
        if (pageCount === 0) {
          return { success: false, errorCode: 'NORMALIZED_PDF_EMPTY', sourceFormat };
        }

        await fsPromises.copyFile(inputPath, tempOutputPath);
        await fsPromises.rename(tempOutputPath, outputPath);
        const stats = await fsPromises.stat(outputPath);
        return {
          success: true,
          outputPath,
          outputMimeType: 'application/pdf',
          outputSize: stats.size,
          pageCount,
          sourceFormat,
        };
      } catch (err: any) {
        const msg = err?.message || String(err);
        if (msg.toLowerCase().includes('encrypted')) {
          return {
            success: false,
            errorCode: 'DOCUMENT_PDF_ENCRYPTED',
            errorDetails: 'PDF is password-protected or encrypted and cannot be validated for silent printing.',
            sourceFormat,
          };
        }
        return { success: false, errorCode: 'DOCUMENT_PDF_INVALID', errorDetails: msg, sourceFormat };
      }
    }

    if (lowerMime.startsWith('image/')) {
      try {
        const pdfDoc = await PDFDocument.create();
        let image;

        if (lowerMime === 'image/png') {
          image = await pdfDoc.embedPng(inputBuffer);
        } else if (lowerMime === 'image/jpeg' || lowerMime === 'image/jpg') {
          image = await pdfDoc.embedJpg(inputBuffer);
        } else if (lowerMime === 'image/webp') {
          const native = nativeImage.createFromPath(inputPath);
          if (native.isEmpty()) {
            return { success: false, errorCode: 'DOCUMENT_WEBP_INVALID', sourceFormat };
          }
          image = await pdfDoc.embedPng(native.toPNG());
        } else {
          return { success: false, errorCode: 'UNSUPPORTED_IMAGE_FORMAT', sourceFormat };
        }

        const [pageWidth, pageHeight] = resolvePageDimensions(
          image.width,
          image.height,
          options.paperSize,
          options.orientation
        );
        const page = pdfDoc.addPage([pageWidth, pageHeight]);
        const scale = Math.min(pageWidth / image.width, pageHeight / image.height);
        const drawW = image.width * scale;
        const drawH = image.height * scale;
        page.drawImage(image, {
          x: (pageWidth - drawW) / 2,
          y: (pageHeight - drawH) / 2,
          width: drawW,
          height: drawH,
        });

        const pdfBytes = await pdfDoc.save();
        await fsPromises.writeFile(tempOutputPath, pdfBytes);
        await fsPromises.rename(tempOutputPath, outputPath);

        const stats = await fsPromises.stat(outputPath);
        return {
          success: true,
          outputPath,
          outputMimeType: 'application/pdf',
          outputSize: stats.size,
          pageCount: 1,
          sourceFormat,
        };
      } catch (err: any) {
        return { success: false, errorCode: 'DOCUMENT_IMAGE_INVALID', errorDetails: err?.message, sourceFormat };
      }
    }

    if (lowerMime.includes('officedocument') || lowerMime.includes('msword') || lowerMime.includes('ms-excel') || lowerMime.includes('ms-powerpoint')) {
      return {
        success: false,
        errorCode: 'DOCUMENT_CONVERTER_UNAVAILABLE',
        errorDetails: 'Office document conversion requires an external converter (e.g., LibreOffice) not configured on this connector.',
        sourceFormat,
      };
    }

    return { success: false, errorCode: 'UNSUPPORTED_DOCUMENT_FORMAT', sourceFormat };
  } catch (err: any) {
    if (fs.existsSync(tempOutputPath)) await fsPromises.unlink(tempOutputPath).catch(() => {});
    return { success: false, errorCode: 'NORMALIZATION_FAILED', errorDetails: err?.message };
  }
}
