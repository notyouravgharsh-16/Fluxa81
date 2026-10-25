const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

const targetLogs = `<div id="logs-view" className="flex-1 overflow-y-auto space-y-1 pr-2">
                {logs.map((log, i) => (
                  <div key={i} id={\`log-row-\${i}\`} className="flex gap-4 p-1 hover:bg-white/5 rounded">
                    <span className="text-zinc-600 shrink-0">{new Date(log.time).toLocaleTimeString()}</span>
                    <span className={\`shrink-0 font-bold \${log.type === 'error' ? 'text-rose-400' : log.type==='warn' ? 'text-amber-400' : log.type==='success' ? 'text-emerald-400' : 'text-blue-400'}\`}>[{log.type.toUpperCase()}]</span>
                    <span className="text-zinc-300">{log.message}</span>
                  </div>
                ))}
              </div>`;

const replacementLogs = `<div id="logs-view" className="flex-1 overflow-y-auto pr-2">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1e2333] text-zinc-500 uppercase tracking-wider sticky top-0 bg-[#0a0c14] z-10">
                      <th className="p-2 font-bold w-24">Time</th>
                      <th className="p-2 font-bold w-24">Level</th>
                      <th className="p-2 font-bold w-32">Component</th>
                      <th className="p-2 font-bold w-24">Status</th>
                      <th className="p-2 font-bold">Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log, i) => (
                      <tr key={i} className="hover:bg-white/5 border-b border-[#1e2333]/30">
                        <td className="p-2 text-zinc-600 whitespace-nowrap">{new Date(log.time).toLocaleTimeString()}</td>
                        <td className={\`p-2 font-bold \${log.type === 'error' ? 'text-rose-400' : log.type==='warn' ? 'text-amber-400' : log.type==='success' ? 'text-emerald-400' : 'text-blue-400'}\`}>{log.type.toUpperCase()}</td>
                        <td className="p-2 text-zinc-400">{log.component || 'System'}</td>
                        <td className="p-2 text-zinc-500">{log.status || 'OK'}</td>
                        <td className="p-2 text-zinc-300">{log.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>`;

content = content.replace(targetLogs, replacementLogs);

// Also remove Local Development Build string
content = content.replace(
  `<span className="text-cyan-400">FLUXA</span> <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30">DC v3.0</span>`,
  `<span className="text-cyan-400">FLUXA</span> <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30">PRO</span>`
);

fs.writeFileSync(file, content);
