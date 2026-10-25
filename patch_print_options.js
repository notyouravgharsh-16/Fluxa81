const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetPrint = `printWin.webContents.print({ silent: true, deviceName: targetPrinter!.name }, (success, failureReason) => {`;
const replacementPrint = `printWin.webContents.print({ 
                 silent: true, 
                 deviceName: targetPrinter!.name,
                 copies: job.copies || 1,
                 color: job.requiresColor,
                 duplexMode: job.duplex ? 'longEdge' : 'simplex'
             }, (success, failureReason) => {`;

content = content.replace(targetPrint, replacementPrint);
fs.writeFileSync(file, content);
