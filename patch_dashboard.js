const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

const targetHealth = `<p id="metric-system-health" className="text-3xl font-black text-emerald-400 mt-1">100%</p>`;
const replacementHealth = `{(() => {
                    const health = printers.length > 0 ? Math.round(printers.reduce((acc, p) => acc + (p.health || 0), 0) / printers.length) : 0;
                    return (
                      <p id="metric-system-health" className={\`text-3xl font-black mt-1 \${health > 80 ? 'text-emerald-400' : health > 40 ? 'text-amber-400' : 'text-rose-400'}\`}>
                        {printers.length > 0 ? \`\${health}%\` : 'N/A'}
                      </p>
                    );
                  })()}`;
content = content.replace(targetHealth, replacementHealth);

const targetTestBtn = `<button id="trigger-test-job-btn" onClick={triggerTestJob} className="px-4 py-2 rounded-lg bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 text-xs font-bold hover:bg-cyan-500/20 cursor-pointer">Submit Test Job</button>`;
content = content.replace(targetTestBtn, '');

fs.writeFileSync(file, content);
