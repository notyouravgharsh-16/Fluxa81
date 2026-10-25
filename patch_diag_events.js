const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

const targetDiagGrid = `<div id="diagnostics-grid" className="grid grid-cols-2 gap-4">`;
const replacementDiagGrid = `<div id="diagnostics-grid" className="grid grid-cols-2 gap-4">
                <div id="diag-card-events" className="col-span-2 p-6 rounded-2xl bg-[#12151f] border border-[#1e2333]">
                  <h3 className="text-sm font-bold text-white mb-4 flex items-center gap-2"><Activity className="size-4 text-cyan-400"/> Recent System Events</h3>
                  <div className="space-y-2 text-xs font-mono max-h-40 overflow-y-auto pr-2">
                    {logs.slice(-10).reverse().map((log, i) => (
                      <div key={i} className="flex justify-between border-b border-[#1e2333]/30 pb-1">
                        <span className="text-zinc-500">{new Date(log.time).toLocaleTimeString()}</span>
                        <span className="text-zinc-300 truncate max-w-lg">{log.message}</span>
                        <span className={\`font-bold \${log.status === 'Success' || log.status === 'Ready' ? 'text-emerald-400' : log.status === 'Failed' ? 'text-rose-400' : 'text-blue-400'}\`}>{log.status}</span>
                      </div>
                    ))}
                    {logs.length === 0 && <span className="text-zinc-500">No events recorded.</span>}
                  </div>
                </div>`;

content = content.replace(targetDiagGrid, replacementDiagGrid);
fs.writeFileSync(file, content);
