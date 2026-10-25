const fs = require('fs');
const file = 'services/connector/connector-service.ts';
let content = fs.readFileSync(file, 'utf8');

const targetImport = `import { randomBytes } from "node:crypto";`;
const replacementImport = `import { randomBytes } from "node:crypto";
import { createSignedFileUrl } from "@/services/storage/supabase-storage";`;

const targetFn = `export async function getPendingJobsForOrganization(organizationId: string) {
  return prisma.printJob.findMany({
    where: {
      organizationId,
      status: { in: ["PRINTING", "OTP_VERIFIED", "WAITING_FOR_PRINTER"] },
    },
    select: {
      id: true,
      title: true,
      status: true,
      copies: true,
      color: true,
      duplex: true,
      pageCount: true,
      estimatedCost: true,
      printerId: true,
      files: {
        select: { id: true, fileName: true, fileSize: true, mimeType: true, storageKey: true },
      },
      printer: { select: { id: true, name: true, status: true, macAddress: true } },
    },
  });
}`;

const replacementFn = `export async function getPendingJobsForOrganization(organizationId: string) {
  const jobs = await prisma.printJob.findMany({
    where: {
      organizationId,
      status: { in: ["PRINTING", "OTP_VERIFIED", "WAITING_FOR_PRINTER"] },
    },
    select: {
      id: true,
      title: true,
      status: true,
      copies: true,
      color: true,
      duplex: true,
      pageCount: true,
      estimatedCost: true,
      printerId: true,
      files: {
        select: { id: true, fileName: true, fileSize: true, mimeType: true, storageKey: true },
      },
      printer: { select: { id: true, name: true, status: true, macAddress: true } },
    },
  });

  const jobsWithUrls = await Promise.all(
    jobs.map(async (job) => {
      const filesWithUrls = await Promise.all(
        job.files.map(async (file) => {
          if (file.storageKey) {
            try {
              const url = await createSignedFileUrl(file.storageKey, 3600);
              return { ...file, url };
            } catch (e) {
              console.error("Failed to sign url for", file.storageKey, e);
              return file;
            }
          }
          return file;
        })
      );
      return {
        ...job,
        files: filesWithUrls,
        documentUrl: filesWithUrls.length > 0 ? filesWithUrls[0].url : undefined,
      };
    })
  );

  return jobsWithUrls;
}`;

content = content.replace(targetImport, replacementImport);
content = content.replace(targetFn, replacementFn);
fs.writeFileSync(file, content);
