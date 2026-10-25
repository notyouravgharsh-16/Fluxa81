const fs = require('fs');
const file = 'desktop-client/src/main.ts';
let content = fs.readFileSync(file, 'utf8');

// replace addLog definition
const oldAddLog = `function addLog(msg: string, type = 'info', details: any = {}) {
  logs.push({ id: myCrypto.randomUUID(), time: new Date().toISOString(), message: msg, type, details });
  store.set('logs', logs);
}`;

const newAddLog = `function addLog(msg: string, type = 'info', component = 'System', status = 'OK', details: any = {}) {
  // Sanitize message to prevent exposing tokens
  const cleanMsg = msg.replace(/FLX-TOK-[A-Z0-9-]+/g, '[REDACTED_TOKEN]');
  logs.push({ id: myCrypto.randomUUID(), time: new Date().toISOString(), message: cleanMsg, type, component, status, details });
  // Keep last 500 logs
  if (logs.length > 500) logs = logs.slice(-500);
  store.set('logs', logs);
}`;

content = content.replace(oldAddLog, newAddLog);

content = content.replace(
  `addLog('Initializing Automatic Device Scan via Windows API...', 'info');`,
  `addLog('Initializing Automatic Device Scan via Windows API...', 'info', 'Scanner', 'In Progress');`
);

content = content.replace(
  `addLog(\`Failed to query system printers: \${err.message}\`, 'error');`,
  `addLog(\`Failed to query system printers: \${err.message}\`, 'error', 'Scanner', 'Failed');`
);

content = content.replace(
  `addLog(\`Discovered physical device: \${p.name}\`, 'info');`,
  `addLog(\`Discovered physical device: \${p.name}\`, 'info', 'Scanner', 'OK');`
);

content = content.replace(
  `addLog(\`Successfully paired printer \${p.name} with FLUXA Cloud.\`, 'success');`,
  `addLog(\`Successfully paired printer \${p.name} with FLUXA Cloud.\`, 'success', 'Provisioning', 'Success');`
);

content = content.replace(
  `addLog(\`Register failed for \${p.name}: \${errData.error || 'Server error'}\`, 'warn');`,
  `addLog(\`Register failed for \${p.name}: \${errData.error || 'Server error'}\`, 'warn', 'Provisioning', 'Failed');`
);

content = content.replace(
  `addLog(\`Failed to pair \${p.name} on cloud: \${err.message}\`, 'error');`,
  `addLog(\`Failed to pair \${p.name} on cloud: \${err.message}\`, 'error', 'Provisioning', 'Failed');`
);

content = content.replace(
  `addLog(\`Automatic Device Scan completed. \${uploadedCount} printers synchronized.\`, 'success');`,
  `addLog(\`Automatic Device Scan completed. \${uploadedCount} printers synchronized.\`, 'success', 'Scanner', 'Completed');`
);

content = content.replace(
  `addLog(\`Job \${job.id} routed to \${targetPrinter.name}\`, 'info');`,
  `addLog(\`Job \${job.id} routed to \${targetPrinter.name}\`, 'info', 'PrintSpooler', 'In Progress');`
);

content = content.replace(
  `addLog(\`Job \${job.id} completed on \${targetPrinter.name}\`, 'success');`,
  `addLog(\`Job \${job.id} completed on \${targetPrinter.name}\`, 'success', 'PrintSpooler', 'Success');`
);

content = content.replace(
  `addLog(\`Job \${job.id} failed to print on \${targetPrinter.name}: \${e.message}\`, 'error');`,
  `addLog(\`Job \${job.id} failed to print on \${targetPrinter.name}: \${e.message}\`, 'error', 'PrintSpooler', 'Failed');`
);

content = content.replace(
  `addLog(\`Job \${job.id} failed: No matching printer found.\`, 'error');`,
  `addLog(\`Job \${job.id} failed: No matching printer found.\`, 'error', 'Routing', 'Failed');`
);

content = content.replace(
  `addLog(\`Sync heartbeat failed for \${printer.name}: \${err.message}\`, 'error');`,
  `addLog(\`Sync heartbeat failed for \${printer.name}: \${err.message}\`, 'error', 'Heartbeat', 'Failed');`
);

content = content.replace(
  `addLog(\`Failed to fetch pending jobs: \${err.message}\`, 'error');`,
  `addLog(\`Failed to fetch pending jobs: \${err.message}\`, 'error', 'Sync', 'Failed');`
);

content = content.replace(
  `addLog('Desktop Connector initialized.', 'success');`,
  `addLog('Desktop Connector initialized.', 'success', 'System', 'Ready');`
);

content = content.replace(
  `addLog(\`Initiating pairing request to: \${backendUrl}\`, 'info');`,
  `addLog(\`Initiating pairing request to: \${backendUrl}\`, 'info', 'Auth', 'In Progress');`
);

content = content.replace(
  `addLog(\`Paired with Workspace: \${data.organizationName}\`, 'success');`,
  `addLog(\`Paired with Workspace: \${data.organizationName}\`, 'success', 'Auth', 'Success');`
);

content = content.replace(
  `addLog(\`Pairing failed: \${err.message}\`, 'error');`,
  `addLog(\`Pairing failed: \${err.message}\`, 'error', 'Auth', 'Failed');`
);

fs.writeFileSync(file, content);
