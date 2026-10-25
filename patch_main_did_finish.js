const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetStr = `         const readyPromise = new Promise((resolve, reject) => {
           const timeout = setTimeout(() => reject(new Error('Timeout waiting for document to render')), 15000);
           printWin.once('ready-to-show', () => {
             clearTimeout(timeout);
             resolve(true);
           });
         });`;

const replacementStr = `         const readyPromise = new Promise((resolve, reject) => {
           const timeout = setTimeout(() => reject(new Error('Timeout waiting for document to render')), 15000);
           
           // For PDFs in hidden windows, 'ready-to-show' might not fire. Use did-finish-load.
           printWin.webContents.once('did-finish-load', () => {
             // Add a small delay for the PDF plugin to render the pages
             setTimeout(() => {
               clearTimeout(timeout);
               resolve(true);
             }, 1500);
           });
           
           printWin.once('ready-to-show', () => {
             clearTimeout(timeout);
             resolve(true);
           });
         });`;

content = content.replace(targetStr, replacementStr);
fs.writeFileSync(file, content);
