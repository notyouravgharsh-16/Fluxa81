const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetFunction = `async function submitLocalJob(job: any) {
  job.id = job.id || myCrypto.randomUUID();
  job.status = 'Queued';
  job.timestamp = new Date().toISOString();
  
  let targetPrinter: Printer | null = null;
  const availablePrinters = printers.filter(p => p.enabled && p.status === 'ONLINE').sort((a,b) => b.priority - a.priority);
  
  if (job.overridePrinterId) {
    targetPrinter = availablePrinters.find(p => p.id === job.overridePrinterId) || null;
  } else {
    targetPrinter = availablePrinters.find(p => (job.requiresColor ? p.supportsColor : true) && p.supportedSizes.includes(job.paperSize)) || null;
  }

  if (targetPrinter) {
    job.printerId = targetPrinter.id;
    job.status = 'Printing';
    addLog(\`Job \${job.id} routed to \${targetPrinter.name}\`, 'info');
    
    try {
      if (job.documentUrl) {
         let printWin = new BrowserWindow({ show: false });
         await printWin.loadURL(job.documentUrl);
         
         const printPromise = new Promise((resolve, reject) => {
             printWin.webContents.print({ silent: true, deviceName: targetPrinter!.name }, (success, failureReason) => {
                 if (success) resolve(true);
                 else reject(new Error(failureReason || 'Print failed'));
             });
         });
         await printPromise;
         printWin.close();
      } else {
         throw new Error(\`Job \${job.id} has no document URL. Real printing requires a document URL.\`);
      }

      job.status = 'Completed';
      analytics.totalPrints++;
      analytics.revenue += job.revenue || 0;
      analytics.pages += job.pages || 1;
      if (job.requiresColor) analytics.color++; else analytics.bw++;
      store.set('analytics', analytics);
      addLog(\`Job \${job.id} completed on \${targetPrinter.name}\`, 'success');
      
      const token = store.get('workspaceToken', '') as string;
      const backendUrl = store.get('backendUrl', process.env.FLUXA_API_URL || 'https://fluxa16.vercel.app') as string;
      if (token) {
        fetch(\`\${backendUrl}/api/v1/connector/jobs/\${job.id}/status\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': token },
          body: JSON.stringify({ status: 'COMPLETED' })
        }).catch(e => console.error("Cloud status update failed:", e));
      }
    } catch (e: any) {
       job.status = 'Failed';
       addLog(\`Job \${job.id} failed to print on \${targetPrinter.name}: \${e.message}\`, 'error');
    }
    
    if (mainWindow) {
      mainWindow.webContents.send('sync-state', { printers, jobs, analytics, logs: logs.slice(-100), workspaceConfig: getWorkspaceConfigObj() });
    }
  } else {
    job.status = 'Failed';
    addLog(\`Job \${job.id} failed: No matching printer found.\`, 'error');
  }

  jobs.push(job);
  store.set('jobs', jobs);
  if (mainWindow) {
    mainWindow.webContents.send('sync-state', { jobs, analytics, printers, logs: logs.slice(-100), workspaceConfig: getWorkspaceConfigObj() });
  }
}`;

const replacementFunction = `async function submitLocalJob(job: any) {
  job.id = job.id || myCrypto.randomUUID();
  job.status = 'Queued';
  job.timestamp = new Date().toISOString();
  
  // Add immediately to prevent duplicate fetches
  const existingIndex = jobs.findIndex(j => j.id === job.id);
  if (existingIndex >= 0) return; // already in queue!
  jobs.push(job);
  store.set('jobs', jobs);
  
  if (mainWindow) {
    mainWindow.webContents.send('sync-state', { jobs, analytics, printers, logs: logs.slice(-100), workspaceConfig: getWorkspaceConfigObj() });
  }

  let targetPrinter: Printer | null = null;
  const availablePrinters = printers.filter(p => p.enabled && p.status === 'ONLINE').sort((a,b) => b.priority - a.priority);
  
  if (job.overridePrinterId) {
    targetPrinter = availablePrinters.find(p => p.id === job.overridePrinterId) || null;
  } else {
    targetPrinter = availablePrinters.find(p => (job.requiresColor ? p.supportsColor : true) && p.supportedSizes.includes(job.paperSize)) || null;
  }

  if (targetPrinter) {
    job.printerId = targetPrinter.id;
    job.status = 'Printing';
    store.set('jobs', jobs);
    if (mainWindow) mainWindow.webContents.send('sync-state', { jobs, analytics, printers, logs: logs.slice(-100), workspaceConfig: getWorkspaceConfigObj() });
    addLog(\`Job \${job.id} routed to \${targetPrinter.name}\`, 'info');
    
    try {
      if (job.documentUrl) {
         let printWin = new BrowserWindow({ show: false });
         await printWin.loadURL(job.documentUrl);
         
         const printPromise = new Promise((resolve, reject) => {
             printWin.webContents.print({ silent: true, deviceName: targetPrinter!.name }, (success, failureReason) => {
                 if (success) resolve(true);
                 else reject(new Error(failureReason || 'Print failed'));
             });
         });
         await printPromise;
         printWin.close();
      } else {
         throw new Error(\`Job \${job.id} has no document URL. Real printing requires a document URL.\`);
      }

      job.status = 'Completed';
      analytics.totalPrints++;
      analytics.revenue += job.revenue || 0;
      analytics.pages += job.pages || 1;
      if (job.requiresColor) analytics.color++; else analytics.bw++;
      store.set('analytics', analytics);
      addLog(\`Job \${job.id} completed on \${targetPrinter.name}\`, 'success');
      
      const token = store.get('workspaceToken', '') as string;
      const backendUrl = store.get('backendUrl', process.env.FLUXA_API_URL || 'https://fluxa16.vercel.app') as string;
      if (token) {
        fetch(\`\${backendUrl}/api/v1/connector/jobs/\${job.id}/status\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': token },
          body: JSON.stringify({ status: 'COMPLETED' })
        }).catch(e => console.error("Cloud status update failed:", e));
      }
    } catch (e: any) {
       job.status = 'Failed';
       addLog(\`Job \${job.id} failed to print on \${targetPrinter.name}: \${e.message}\`, 'error');
       
       const token = store.get('workspaceToken', '') as string;
       const backendUrl = store.get('backendUrl', process.env.FLUXA_API_URL || 'https://fluxa16.vercel.app') as string;
       if (token) {
         fetch(\`\${backendUrl}/api/v1/connector/jobs/\${job.id}/status\`, {
           method: 'POST',
           headers: { 'Content-Type': 'application/json', 'x-api-key': token },
           body: JSON.stringify({ status: 'FAILED', reason: e.message })
         }).catch(e => console.error("Cloud status update failed:", e));
       }
    }
  } else {
    job.status = 'Failed';
    addLog(\`Job \${job.id} failed: No matching printer found.\`, 'error');
  }

  store.set('jobs', jobs);
  if (mainWindow) {
    mainWindow.webContents.send('sync-state', { jobs, analytics, printers, logs: logs.slice(-100), workspaceConfig: getWorkspaceConfigObj() });
  }
}`;

content = content.replace(targetFunction, replacementFunction);
fs.writeFileSync(file, content);
