const fs = require('fs');
const file = 'desktop-client/src/renderer/App.tsx';
let content = fs.readFileSync(file, 'utf8');

// Replace handleAddPrinter to set modal state
content = content.replace(
  `const handleAddPrinter = () => {
    if(!window.electronAPI) return;
    window.electronAPI.addPrinter({
      name: \`FLUXA-PRO-\${Math.floor(Math.random()*1000)}\`,
      status: 'ONLINE',
      priority: Math.floor(Math.random()*10),
      supportsColor: Math.random() > 0.5,
      supportedSizes: ['A4', 'Letter'],
      speedMsPerPage: 1000 + Math.random() * 2000,
      macAddress: \`00:11:22:33:44:\${Math.floor(10 + Math.random() * 89)}\`,
      ipAddress: '127.0.0.1',
      connectionType: 'USB'
    }).then(setPrinters);
  };`,
  `const [showAddPrinterModal, setShowAddPrinterModal] = useState(false);
  const [systemPrinters, setSystemPrinters] = useState([]);
  const [addingPrinter, setAddingPrinter] = useState(false);

  const handleAddPrinter = async () => {
    if(!window.electronAPI) return;
    setShowAddPrinterModal(true);
    const sp = await window.electronAPI.getSystemPrinters();
    setSystemPrinters(sp);
  };

  const handleProvisionSystemPrinter = async (name) => {
    if(!window.electronAPI) return;
    setAddingPrinter(true);
    try {
      const updated = await window.electronAPI.addPrinter(name);
      setPrinters(updated);
      setShowAddPrinterModal(false);
    } catch (e) {
      alert(e.message);
    } finally {
      setAddingPrinter(false);
    }
  };`
);

// We need to inject the modal right before the </main> or at the end of the return statement
const modalJSX = `{showAddPrinterModal && (
  <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
    <div className="bg-[#12151f] border border-[#1e2333] rounded-2xl p-6 w-[500px] max-h-[80vh] flex flex-col">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-white font-bold">Provision New Printer</h3>
        <button onClick={() => setShowAddPrinterModal(false)} className="text-zinc-500 hover:text-white">✕</button>
      </div>
      <div className="flex-1 overflow-y-auto space-y-2">
        {systemPrinters.filter(sp => !printers.find(p => p.name === sp.name)).length === 0 ? (
          <p className="text-zinc-400 text-sm py-8 text-center">No compatible printer found.</p>
        ) : (
          systemPrinters.filter(sp => !printers.find(p => p.name === sp.name)).map(sp => (
            <div key={sp.name} className="flex items-center justify-between p-3 rounded-xl bg-[#0a0c14] border border-[#1e2333]">
              <div>
                <p className="text-sm text-white font-bold">{sp.name}</p>
                <p className="text-[10px] text-zinc-500">{sp.description || sp.displayName || 'System Printer'}</p>
              </div>
              <button
                disabled={addingPrinter}
                onClick={() => handleProvisionSystemPrinter(sp.name)}
                className="px-3 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-400 text-xs font-bold rounded"
              >
                {addingPrinter ? 'Provisioning...' : 'Provision'}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  </div>
)}`;

content = content.replace('</main>', modalJSX + '\\n        </main>');
fs.writeFileSync(file, content);
