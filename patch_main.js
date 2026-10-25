const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const target = `ipcMain.handle('add-printer', (e, printer: any) => {
  printer.id = myCrypto.randomUUID();
  printer.health = 100;
  printer.enabled = true;
  printers.push(printer);
  store.set('printers', printers);
  return printers;
});`;

const replacement = `ipcMain.handle('get-system-printers', async () => {
  if (mainWindow) {
    return await mainWindow.webContents.getPrintersAsync();
  }
  return [];
});

ipcMain.handle('add-printer', async (e, name: string) => {
  const token = store.get('workspaceToken', '') as string;
  const backendUrl = store.get('backendUrl', process.env.FLUXA_API_URL || 'https://api.fluxa.cloud') as string;
  if (!token) throw new Error('Not paired.');
  
  if (mainWindow) {
    const systemPrinters = await mainWindow.webContents.getPrintersAsync();
    const p = systemPrinters.find((sp: any) => sp.name === name);
    if (!p) throw new Error('Printer not found on system.');
    
    const response = await fetch(\`\${backendUrl}/api/v1/connector/register\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': token },
      body: JSON.stringify({ name: p.name, macAddress: p.name, ipAddress: 'local', brand: 'System', model: p.name })
    });
    
    if (!response.ok) {
      const errData = await response.json() as any;
      throw new Error(errData.error || \`Failed to register printer on cloud\`);
    }
    
    const result = await response.json() as any;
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
      store.set('printers', printers);
    }
  }
  return printers;
});`;

content = content.replace(target, replacement);

const targetJob = `      if (job.documentUrl) {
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
      }`;

const replacementJob = `      if (job.documentUrl) {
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
      }`;

content = content.replace(targetJob, replacementJob);
fs.writeFileSync(file, content);
