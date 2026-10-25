const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetPrint = `      if (job.documentUrl) {
         let printWin = new BrowserWindow({ show: false });
         await printWin.loadURL(job.documentUrl);
         
         const printPromise = new Promise((resolve, reject) => {`;

const replacementPrint = `      if (job.documentUrl) {
         let printWin = new BrowserWindow({ 
           show: false,
           webPreferences: { plugins: true }
         });
         
         await printWin.loadURL(job.documentUrl);
         
         // Give the built-in PDF viewer a moment to initialize and render the pages
         await new Promise(r => setTimeout(r, 2000));
         
         const printPromise = new Promise((resolve, reject) => {`;

content = content.replace(targetPrint, replacementPrint);
fs.writeFileSync(file, content);
