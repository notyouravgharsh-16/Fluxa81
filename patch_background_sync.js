const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

const targetLoop = `    // 1. Send Heartbeats for all active printers
    for (const printer of printers) {`;

const replacementLoop = `    // Refresh printer status from system
    try {
      const systemPrinters = await win.webContents.getPrintersAsync();
      for (const p of printers) {
        const sp = systemPrinters.find(sp => sp.name === p.name);
        if (sp) {
          // Status mapping
          if (sp.status === 0) p.status = 'ONLINE';
          else if (sp.status === 1) p.status = 'PAUSED';
          else if (sp.status === 2) p.status = 'ERROR';
          else if (sp.status === 4) p.status = 'PAPER JAM';
          else if (sp.status === 5) p.status = 'PAPER OUT';
          else if (sp.status === 8) p.status = 'OFFLINE';
          else if (sp.status === 11) p.status = 'PRINTING';
          else p.status = 'UNKNOWN';
        } else {
          p.status = 'OFFLINE';
        }
      }
      store.set('printers', printers);
    } catch (e) {
      // Ignore
    }

    // 1. Send Heartbeats for all active printers
    for (const printer of printers) {`;

content = content.replace(targetLoop, replacementLoop);

fs.writeFileSync(file, content);
