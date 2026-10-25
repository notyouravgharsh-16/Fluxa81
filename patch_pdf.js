const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetStr = `let printWin = new BrowserWindow({ show: false });`;
const replacementStr = `let printWin = new BrowserWindow({ 
           show: false,
           webPreferences: { plugins: true }
         });`;

content = content.replace(targetStr, replacementStr);

const targetWaitStr = `await printWin.loadURL(job.documentUrl);`;
const replacementWaitStr = `await printWin.loadURL(job.documentUrl);
         
         // Give the built-in PDF viewer a moment to initialize and render the pages
         await new Promise(r => setTimeout(r, 2000));`;

content = content.replace(targetWaitStr, replacementWaitStr);

fs.writeFileSync(file, content);
