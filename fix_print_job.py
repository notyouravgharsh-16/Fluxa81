with open('services/print-jobs/print-job-service.ts', 'r') as f:
    c = f.read()

c = c.replace(
'''        const ocrJob = await createOcrJob(organizationId!, actorUserId || "system", {
          printJobFileId: file.id,
          priority: "HIGH",
        });''',
'''        const ocrJob = await createOcrJob(organizationId!, actorUserId || "system", {
          printJobFileId: file.id,
          priority: "HIGH",
          timeoutMs: 60000,
          maxAttempts: 3,
          requestedFeatures: {
            extractText: true,
            analyzeLayout: true,
            detectBlankPages: true,
            detectDuplicatePages: true,
            estimatePrintMetrics: true,
          }
        });'''
)
with open('services/print-jobs/print-job-service.ts', 'w') as f:
    f.write(c)
