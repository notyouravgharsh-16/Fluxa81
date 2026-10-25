import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import { nativeImage } from 'electron';
import { PDFDocument } from 'pdf-lib';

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

export async function normalizeDocument(
  inputPath: string,
  jobId: string,
  fileId: string,
  mimeType: string,
  spoolDir: string
): Promise<NormalizationResult> {
  const result: NormalizationResult = { success: false };
  const normalizedDir = path.join(spoolDir, 'normalized');
  
  if (!fs.existsSync(normalizedDir)) {
    await fsPromises.mkdir(normalizedDir, { recursive: true });
  }

  const outputPath = path.join(normalizedDir, `FLUXA_JOB_${jobId}-ready.pdf`);
  const tempOutputPath = `${outputPath}.tmp`;

  try {
    const inputBuffer = await fsPromises.readFile(inputPath);
    const sourceFormat = mimeType.split('/')[1]?.toUpperCase() || 'UNKNOWN';
    result.sourceFormat = sourceFormat;

    if (mimeType === 'application/pdf') {
      // PDF Passthrough & Validation
      try {
        const pdfDoc = await PDFDocument.load(inputBuffer, { ignoreEncryption: true });
        const pageCount = pdfDoc.getPageCount();
        
        if (pageCount === 0) {
          return { success: false, errorCode: 'NORMALIZED_PDF_EMPTY', sourceFormat };
        }

        // Just copy the file to the output path
        await fsPromises.copyFile(inputPath, outputPath);
        
        const stats = await fsPromises.stat(outputPath);
        return {
          success: true,
          outputPath,
          outputMimeType: 'application/pdf',
          outputSize: stats.size,
          pageCount,
          sourceFormat
        };
      } catch (err: any) {
        return { success: false, errorCode: 'DOCUMENT_PDF_INVALID', errorDetails: err.message, sourceFormat };
      }
    } 
    
    if (mimeType.startsWith('image/')) {
      // Image to PDF
      try {
        const pdfDoc = await PDFDocument.create();
        let image;
        
        if (mimeType === 'image/png') {
          image = await pdfDoc.embedPng(inputBuffer);
        } else if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
          image = await pdfDoc.embedJpg(inputBuffer);
        } else if (mimeType === 'image/webp') {
          // Electron's native image decoder handles WEBP on the same Windows
          // runtime that renders the final document. Convert it to PNG bytes
          // before embedding because pdf-lib only embeds PNG/JPEG directly.
          const native = nativeImage.createFromPath(inputPath);
          if (native.isEmpty()) {
            return { success: false, errorCode: 'DOCUMENT_WEBP_INVALID', sourceFormat };
          }
          image = await pdfDoc.embedPng(native.toPNG());
        } else {
          return { success: false, errorCode: 'UNSUPPORTED_IMAGE_FORMAT', sourceFormat };
        }

        const page = pdfDoc.addPage([image.width, image.height]);
        page.drawImage(image, {
          x: 0,
          y: 0,
          width: image.width,
          height: image.height,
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
          sourceFormat
        };
      } catch (err: any) {
        return { success: false, errorCode: 'DOCUMENT_IMAGE_INVALID', errorDetails: err.message, sourceFormat };
      }
    }

    if (mimeType.includes('officedocument')) {
      // Office to PDF (Stub for environment)
      // In a real Windows environment, we'd check for LibreOffice or MS Office
      return { 
        success: false, 
        errorCode: 'DOCUMENT_CONVERTER_UNAVAILABLE', 
        errorDetails: 'Office document conversion requires an external engine (e.g., LibreOffice) not present in this sandbox.',
        sourceFormat
      };
    }

    return { success: false, errorCode: 'UNSUPPORTED_DOCUMENT_FORMAT', sourceFormat };

  } catch (err: any) {
    if (fs.existsSync(tempOutputPath)) await fsPromises.unlink(tempOutputPath).catch(() => {});
    return { success: false, errorCode: 'NORMALIZATION_FAILED', errorDetails: err.message };
  }
}
