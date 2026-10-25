const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

const targetStatusField = `<div id="status-field" className="space-y-0.5">
                      <p className="text-[9px] font-bold text-zinc-500 uppercase tracking-wider">Status</p>
                      <div className="flex items-center gap-1.5">
                        <span className="size-2 rounded-full bg-emerald-500" />
                        <span className="text-xs font-black text-white uppercase tracking-wide">Connected</span>
                      </div>
                    </div>`;

const replacementStatusField = `{(()=>{
                      const isConnected = workspaceConfig.lastSync && (Date.now() - new Date(workspaceConfig.lastSync).getTime() < 30000);
                      return (
                      <div id="status-field" className="space-y-0.5">
                        <p className="text-[9px] font-bold text-zinc-500 uppercase tracking-wider">Status</p>
                        <div className="flex items-center gap-1.5">
                          <span className={\`size-2 rounded-full \${isConnected ? 'bg-emerald-500' : 'bg-rose-500'}\`} />
                          <span className={\`text-xs font-black uppercase tracking-wide \${isConnected ? 'text-white' : 'text-rose-400'}\`}>{isConnected ? 'Connected' : 'Disconnected'}</span>
                        </div>
                      </div>
                      )
                    })()}`;

content = content.replace(targetStatusField, replacementStatusField);

fs.writeFileSync(file, content);
