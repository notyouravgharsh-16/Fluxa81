import { spawn } from 'child_process';

export interface SpoolerJob {
  id: number;
  printerName: string;
  documentName: string;
  jobStatus: string;
  submittedTime: Date;
}

export type PrintStatusResult = 'COMPLETED' | 'FAILED' | 'PRINTING' | 'TIMEOUT' | 'UNKNOWN';

export async function getWindowsPrintJobs(printerName: string): Promise<SpoolerJob[]> {
  return new Promise((resolve, reject) => {
    // PowerShell command to get print jobs in JSON format
    // Sanitize printerName to prevent injection
    const safePrinterName = printerName.replace(/"/g, '`"');
    const psCommand = `Get-PrintJob -PrinterName "${safePrinterName}" | Select-Object Id, PrinterName, DocumentName, JobStatus, SubmittedTime | ConvertTo-Json`;
    
    const child = spawn('powershell.exe', ['-Command', psCommand]);
    
    let output = '';
    let error = '';

    const timeout = setTimeout(() => {
        child.kill();
        resolve([]);
    }, 10000); // 10s timeout for PowerShell

    child.stdout.on('data', (data) => {
      output += data.toString();
    });

    child.stderr.on('data', (data) => {
      error += data.toString();
    });

    child.on('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0 && !output) {
        // If code is non-zero and no output, it might be that the printer doesn't exist or has no jobs
        resolve([]);
        return;
      }

      try {
        if (!output.trim()) {
          resolve([]);
          return;
        }

        const parsed = JSON.parse(output);
        const jobs = Array.isArray(parsed) ? parsed : [parsed];
        
        resolve(jobs.map((j: any) => ({
          id: j.Id,
          printerName: j.PrinterName,
          documentName: j.DocumentName,
          jobStatus: j.JobStatus?.toString() || 'Unknown',
          submittedTime: new Date(j.SubmittedTime)
        })));
      } catch (e) {
        // Parsing error usually means no jobs or invalid output
        resolve([]);
      }
    });
  });
}

export async function monitorPrintJob(
  jobId: string, 
  printerName: string, 
  onStatusUpdate: (status: PrintStatusResult, details?: any) => void,
  timeoutMs: number = 300000 // 5 minutes default
): Promise<void> {
  const startTime = Date.now();
  const documentIdentifier = `FLUXA_JOB_${jobId}`;
  let jobSeenInSpooler = false;
  let lastSeenStatus = 'Unknown';
  let spoolerJobId: number | null = null;

  const pollInterval = 3000; // 3 seconds

  return new Promise((resolve) => {
    const interval = setInterval(async () => {
      if (Date.now() - startTime > timeoutMs) {
        clearInterval(interval);
        onStatusUpdate('TIMEOUT', { lastStatus: lastSeenStatus });
        resolve();
        return;
      }

      const jobs = await getWindowsPrintJobs(printerName);
      // Look for our job. We correlate by DocumentName containing our identifier.
      const myJob = jobs.find(j => j.documentName.includes(documentIdentifier));

      if (myJob) {
        jobSeenInSpooler = true;
        spoolerJobId = myJob.id;
        lastSeenStatus = myJob.jobStatus;

        if (myJob.jobStatus.toLowerCase().includes('error') || myJob.jobStatus.toLowerCase().includes('offline')) {
          clearInterval(interval);
          onStatusUpdate('FAILED', { errorCode: 'PRINTER_ERROR', message: myJob.jobStatus });
          resolve();
          return;
        }

        if (myJob.jobStatus.toLowerCase().includes('deleting') || myJob.jobStatus.toLowerCase().includes('deleted')) {
          clearInterval(interval);
          onStatusUpdate('FAILED', { errorCode: 'SPOOLER_JOB_CANCELLED', message: 'Job was cancelled or deleted from queue.' });
          resolve();
          return;
        }

        // Job is still there and not in error, so it's "Printing"
        onStatusUpdate('PRINTING', { spoolerJobId: myJob.id, status: myJob.jobStatus });
      } else {
        // Job not found in current queue
        if (jobSeenInSpooler) {
          // It was there but now it's gone. 
          // If it wasn't in an error state last time we saw it, assume success.
          clearInterval(interval);
          onStatusUpdate('COMPLETED', { spoolerJobId });
          resolve();
        } else {
          // Not seen yet. It might take a few seconds to appear after submission.
          // If we haven't seen it for 30 seconds, something might be wrong.
          if (Date.now() - startTime > 30000) {
            clearInterval(interval);
            onStatusUpdate('FAILED', { errorCode: 'SPOOLER_JOB_NOT_FOUND', message: 'Job never appeared in Windows spooler.' });
            resolve();
          }
        }
      }
    }, pollInterval);
  });
}
