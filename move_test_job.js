const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

const targetBtn = `<button id="test-print-btn" onClick={triggerTestJob} className="px-4 py-2 bg-[#1e2333] hover:bg-[#252b3d] text-white font-bold text-xs rounded-lg border border-white/5 cursor-pointer">Submit Test Job</button>`;
content = content.replace(targetBtn, ''); // Remove from Printers tab

const diagnosticsTab = `<div id="diagnostics-grid" className="grid grid-cols-2 gap-4">`;
const replacementDiag = `<div className="mb-6"><button id="test-print-btn" onClick={triggerTestJob} className="px-4 py-2 bg-[#1e2333] hover:bg-[#252b3d] text-white font-bold text-xs rounded-lg border border-white/5 cursor-pointer">Submit Diagnostic Test Job</button></div>\\n              <div id="diagnostics-grid" className="grid grid-cols-2 gap-4">`;

content = content.replace(diagnosticsTab, replacementDiag);
fs.writeFileSync(file, content);
