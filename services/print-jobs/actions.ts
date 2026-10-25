"use server";

import { redirect } from "next/navigation";
import { createPrintJobSchema, uploadFileSchema } from "@/features/print-jobs/schemas";
import { createCustomerPrintJob } from "@/services/print-jobs/print-job-service";
import { addPrintJobUpload } from "@/services/print-jobs/upload-service";

export async function createPrintJobAction(formData: FormData) {
  const parsed = createPrintJobSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description"),
    copies: formData.get("copies") ?? 1,
    color: formData.get("color") === "on",
    duplex: formData.get("duplex") === "on" || formData.get("duplex") === null,
    paperSize: formData.get("paperSize") ?? "A4",
    orientation: formData.get("orientation") ?? "portrait",
    pageRange: formData.get("pageRange"),
    paperQuality: formData.get("paperQuality") ?? "standard",
    specialInstructions: formData.get("specialInstructions"),
    estimatedCost: formData.get("estimatedCost"),
    fileHistory: formData.get("fileHistory"),
    files: JSON.parse(String(formData.get("filesJson") || "[]")),
  });

  if (!parsed.success) {
    console.error("Print job validation failed:", parsed.error.format());
    redirect("/customer/jobs/new?error=invalid_job");
  }

  const job = await createCustomerPrintJob({
    ...parsed.data,
    id: formData.get("jobId") as string || undefined,
  });

  redirect(`/customer/jobs/${job.id}`);
}

export async function addPrintJobUploadAction(formData: FormData) {
  const parsed = uploadFileSchema.safeParse({
    printJobId: formData.get("printJobId"),
    fileName: formData.get("fileName"),
    fileSize: formData.get("fileSize"),
    mimeType: formData.get("mimeType"),
  });
  if (!parsed.success) redirect("/customer/jobs/new?error=invalid_upload");
  await addPrintJobUpload(parsed.data);
  redirect(`/customer/jobs/${parsed.data.printJobId}?uploaded=1`);
}
