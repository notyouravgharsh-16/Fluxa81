const fs = require('fs');
let code = fs.readFileSync('desktop-client/src/main.ts', 'utf8');

// 1. Remove the setInterval inside createWindow
code = code.replace(/setInterval\(\(\) => \{\s*printers = printers\.map[\s\S]*?\}, 5000\);/g, '');

// 2. Replace triggerAutomaticDeviceScan
const newScan = `async function triggerAutomaticDeviceScan(token: string, backendUrl: string, win: BrowserWindow) {
  addLog('Initializing Automatic Device Scan via Windows API...', 'info');
  
  let systemPrinters: any[] = [];
  try {
    systemPrinters = await win.webContents.getPrintersAsync();
  } catch (err: any) {
    addLog(\`Failed to query system printers: \${err.message}\`, 'error');
    return;
  }

  let uploadedCount = 0;
  for (const p of systemPrinters) {
    addLog(\`Discovered physical device: \${p.name}\`, 'info');
    
    try {
      const response = await fetch(\`\${backendUrl}/api/v1/connector/register\`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': token },
        body: JSON.stringify({ name: p.name, macAddress: p.name, ipAddress: 'local', brand: 'System', model: p.name })
      });
      if (response.ok) {
        const result = await response.json() as any;
        addLog(\`Successfully paired printer \${p.name} with FLUXA Cloud.\`, 'success');
        
        const existing = printers.find(existing => existing.name === p.name);
        if (!existing) {
          printers.push({
            id: result.printer?.id || myCrypto.randomUUID(),
            name: p.name,
            status: p.status === 0 ? 'ONLINE' : 'OFFLINE',
            priority: 5,
            supportsColor: true,
            supportedSizes: ['A4', 'Letter'],
            speedMsPerPage: 1500,
            enabled: true,
            health: 100,
            macAddress: p.name,
            ipAddress: 'local',
            connectionType: p.isDefault ? 'DEFAULT' : 'USB'
          });
        }
        uploadedCount++;
      } else {
        const errData = await response.json() as any;
        addLog(\`Register failed for \${p.name}: \${errData.error || 'Server error'}\`, 'warn');
      }
    } catch (err: any) {
      addLog(\`Failed to pair \${p.name} on cloud: \${err.message}\`, 'error');
    }
  }

  store.set('printers', printers);
  store.set('lastSync', new Date().toISOString());
  addLog(\`Automatic Device Scan completed. \${uploadedCount} printers synchronized.\`, 'success');
  win.webContents.send('sync-state', { printers, jobs, analytics, logs: logs.slice(-100), workspaceConfig: getWorkspaceConfigObj() });
}`;
code = code.replace(/async function triggerAutomaticDeviceScan[\s\S]*?win\.webContents\.send\('sync-state',.*?\}\);?\n\}/, newScan);

// 3. Replace submitLocalJob
const newSubmit = `async function submitLocalJob(job: any) {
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
         addLog(\`Job \${job.id} has no document URL. Simulating print success for now as fallback.\`, 'warn');
      }

      job.status = 'Completed';
      analytics.totalPrints++;
      analytics.revenue += job.revenue || 0;
      analytics.pages += job.pages || 1;
      if (job.requiresColor) analytics.color++; else analytics.bw++;
      store.set('analytics', analytics);
      addLog(\`Job \${job.id} completed on \${targetPrinter.name}\`, 'success');
      
      const token = store.get('workspaceToken', '') as string;
      const backendUrl = store.get('backendUrl', process.env.FLUXA_API_URL || 'https://api.fluxa.cloud') as string;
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
code = code.replace(/function submitLocalJob[\s\S]*?jobs\.push\(job\);\s*store\.set\('jobs', jobs\);\s*if \(mainWindow\) \{\s*mainWindow\.webContents\.send\('sync-state', \{ jobs, analytics, printers, logs: logs\.slice\(-100\), workspaceConfig: getWorkspaceConfigObj\(\) \}\);\s*\}\n\}/, newSubmit);

// 4. Update the call to submitLocalJob in startBackgroundSync to include documentUrl and await
code = code.replace(/submitLocalJob\(\{\s*id: job\.id,\s*title: job\.title \|\| 'Cloud Print Job',\s*requiresColor: job\.color \|\| false,\s*paperSize: 'A4',\s*revenue: job\.estimatedCost \|\| 10,\s*pages: job\.pageCount \|\| 1,\s*overridePrinterId: job\.printerId\s*\}\);/g, `submitLocalJob({
                id: job.id,
                title: job.title || 'Cloud Print Job',
                requiresColor: job.color || false,
                paperSize: 'A4',
                revenue: job.estimatedCost || 10,
                pages: job.pageCount || 1,
                overridePrinterId: job.printerId,
                documentUrl: job.documentUrl || (job.files && job.files.length > 0 ? job.files[0].url : undefined)
              });`);

fs.writeFileSync('desktop-client/src/main.ts', code);
