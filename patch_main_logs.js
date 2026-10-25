const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetPrintBlock = `         let printWin = new BrowserWindow({ 
           show: false,
           webPreferences: { plugins: true }
         });
         
         const readyPromise = new Promise(resolve => {
           printWin.once('ready-to-show', resolve);
         });

         await printWin.loadURL(job.documentUrl);`;

const replacementPrintBlock = `         let printWin = new BrowserWindow({ 
           show: false,
           webPreferences: { plugins: true }
         });
         
         printWin.webContents.on('did-fail-load', (e, errorCode, errorDescription, validatedURL) => {
           addLog(\`Failed to load PDF: \${errorDescription} (\${errorCode}) at \${validatedURL}\`, 'error', 'PrintSpooler', 'Failed');
         });

         printWin.webContents.session.on('will-download', (event, item, webContents) => {
            event.preventDefault();
            addLog(\`URL triggered a download instead of rendering: \${item.getFilename()}\`, 'error', 'PrintSpooler', 'Failed');
         });

         addLog(\`Loading document URL for job \${job.id}: \${job.documentUrl.substring(0, 50)}...\`, 'info', 'PrintSpooler', 'In Progress');

         const readyPromise = new Promise((resolve, reject) => {
           const timeout = setTimeout(() => reject(new Error('Timeout waiting for document to render')), 15000);
           printWin.once('ready-to-show', () => {
             clearTimeout(timeout);
             resolve(true);
           });
         });

         await printWin.loadURL(job.documentUrl);`;

content = content.replace(targetPrintBlock, replacementPrintBlock);
fs.writeFileSync(file, content);
