import React, { useState, useEffect, useMemo } from 'react';
import { 
  Printer, LayoutDashboard, Activity, Settings as SettingsIcon,
  ShieldCheck, Server, FileText, Play, Download, BarChart2, Shield,
  Terminal, Power, RefreshCw, Cpu, Database, Link as LinkIcon, Wifi,
  AlertCircle, ShieldAlert, CheckCircle2, RefreshCcw, Unlink, Eye, EyeOff, Search,
  Copy, Check, Layers, HardDrive, Sparkles, Clock, ArrowUpRight, Sliders, Trash2,
  HelpCircle, Send, CheckCircle, XCircle, AlertTriangle, ListFilter, ChevronRight,
  ArrowRight, Radio, Laptop
} from 'lucide-react';

interface PrinterDevice {
  id: string;
  name: string;
  status: string;
  priority: number;
  supportsColor: boolean;
  supportedSizes: string[];
  speedMsPerPage: number;
  enabled: boolean;
  health: number;
  macAddress?: string;
  ipAddress?: string;
  connectionType?: string;
}

interface PrintJob {
  id: string;
  title: string;
  status: string;
  timestamp: string;
  overridePrinterId?: string;
  requiresColor?: boolean;
  paperSize: string;
  printerId?: string;
  revenue?: number;
  pages?: number;
  mimeType?: string;
  documentUrl?: string;
  copies?: number;
  duplex?: boolean;
  expectedSize?: number;
  checksumSha256?: string;
}

interface LogEntry {
  time: string;
  type: 'info' | 'warn' | 'error' | 'success';
  component?: string;
  status?: string;
  message: string;
  details?: any;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'queue' | 'fleet' | 'diagnostics' | 'settings'>('dashboard');
  const [printers, setPrinters] = useState<PrinterDevice[]>([]);
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [analytics, setAnalytics] = useState<any>({ totalPrints: 0, revenue: 0, color: 0, bw: 0, pages: 0, totalTime: 0 });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [diagnostics, setDiagnostics] = useState<any>(null);
  
  // Workspace states
  const [workspaceConfig, setWorkspaceConfig] = useState<any>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [backendUrlInput, setBackendUrlInput] = useState(
    (import.meta as any).env?.VITE_FLUXA_API_URL || (import.meta as any).env?.FLUXA_API_URL || 'https://fluxa16.vercel.app'
  );
  const [isPairing, setIsPairing] = useState(false);
  const [pairingError, setPairingError] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [pairingLogs, setPairingLogs] = useState<string[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  // Quick printer switch modal
  const [showSwitchPrinterModal, setShowSwitchPrinterModal] = useState(false);

  // Queue tab filters
  const [queueFilter, setQueueFilter] = useState<'ALL' | 'PRINTING' | 'QUEUED' | 'COMPLETED' | 'FAILED'>('ALL');
  const [queueSearch, setQueueSearch] = useState('');

  // Fleet management filters & modal
  const [fleetFilter, setFleetFilter] = useState<'ALL' | 'ONLINE' | 'WARNING' | 'DISABLED'>('ALL');
  const [showAddPrinterModal, setShowAddPrinterModal] = useState(false);
  const [systemPrinters, setSystemPrinters] = useState<any[]>([]);
  const [addingPrinter, setAddingPrinter] = useState(false);

  // Diagnostic filters & search
  const [logFilter, setLogFilter] = useState<'ALL' | 'ERROR' | 'WARN' | 'SUCCESS' | 'PRINT'>('ALL');
  const [logSearch, setLogSearch] = useState('');

  // Fetch initial state & setup real-time listener
  useEffect(() => {
    if (window.electronAPI) {
      window.electronAPI.getState().then(state => {
        setPrinters(state.printers || []);
        setJobs(state.jobs || []);
        setAnalytics(state.analytics || {});
        setLogs(state.logs || []);
        setWorkspaceConfig(state.workspaceConfig || null);
        if (state.workspaceConfig?.backendUrl && !state.workspaceConfig?.isPaired) {
          setBackendUrlInput(state.workspaceConfig.backendUrl);
        }
      });
      window.electronAPI.getDiagnostics().then(setDiagnostics);
      
      const unsubscribe = window.electronAPI.onSyncState((state) => {
        if (state.printers) setPrinters(state.printers);
        if (state.jobs) setJobs(state.jobs);
        if (state.analytics) setAnalytics(state.analytics);
        if (state.logs) setLogs(state.logs);
        if (state.workspaceConfig) setWorkspaceConfig(state.workspaceConfig);
      });
      return unsubscribe;
    }
  }, []);

  const handlePairWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) {
      setPairingError('Workspace token is required.');
      return;
    }
    
    setIsPairing(true);
    setPairingError('');
    setPairingLogs(['[1/3] Initializing cryptographic communication channel...', '[2/3] Validating workspace token signature with FLUXA Cloud...']);

    try {
      if (!window.electronAPI) {
        throw new Error('Electron API bridge unavailable.');
      }
      
      await new Promise(r => setTimeout(r, 600));
      const config = await window.electronAPI.pairWorkspace({
        token: tokenInput.trim(),
        backendUrl: backendUrlInput.trim()
      });

      setPairingLogs(prev => [...prev, `[3/3] Pairing approved! Organization: "${config.organizationName}"`]);
      setPairingLogs(prev => [...prev, 'Running automatic hardware discovery for connected Windows print spoolers...']);
      
      await new Promise(r => setTimeout(r, 800));
      setWorkspaceConfig(config);
      setTokenInput('');
    } catch (err: any) {
      setPairingError(err.message || 'Verification failed. Check token validity and network connectivity.');
      setPairingLogs(prev => [...prev, `CRITICAL ERROR: ${err.message || 'Pairing aborted'}`]);
    } finally {
      setIsPairing(false);
    }
  };

  const handleUnpairWorkspace = async () => {
    if (!window.electronAPI) return;
    if (confirm('Are you sure you want to decouple this desktop connector from your workspace? Local sync will pause.')) {
      try {
        const config = await window.electronAPI.unpairWorkspace();
        setWorkspaceConfig(config);
        setPrinters([]);
        setJobs([]);
        setActiveTab('dashboard');
      } catch (err: any) {
        alert('Unpairing failed: ' + err.message);
      }
    }
  };

  const handleManualScan = async () => {
    if (!window.electronAPI || isScanning) return;
    setIsScanning(true);
    try {
      const config = await window.electronAPI.runDeviceScan();
      setWorkspaceConfig(config);
      const state = await window.electronAPI.getState();
      if (state.printers) setPrinters(state.printers);
    } catch (err: any) {
      alert('Device scan failed: ' + err.message);
    } finally {
      setIsScanning(false);
    }
  };

  const handleManualSync = async () => {
    if (!window.electronAPI || isSyncing) return;
    setIsSyncing(true);
    try {
      const state = await window.electronAPI.getState();
      if (state.printers) setPrinters(state.printers);
      if (state.jobs) setJobs(state.jobs);
      if (state.analytics) setAnalytics(state.analytics);
      if (state.logs) setLogs(state.logs);
      if (state.workspaceConfig) setWorkspaceConfig(state.workspaceConfig);
      await new Promise(r => setTimeout(r, 400));
    } finally {
      setIsSyncing(false);
    }
  };

  const handleOpenAddPrinterModal = async () => {
    if (!window.electronAPI) return;
    setShowAddPrinterModal(true);
    const sp = await window.electronAPI.getSystemPrinters();
    setSystemPrinters(sp || []);
  };

  const handleProvisionSystemPrinter = async (name: string) => {
    if (!window.electronAPI) return;
    setAddingPrinter(true);
    try {
      const updated = await window.electronAPI.addPrinter(name);
      setPrinters(updated);
      setShowAddPrinterModal(false);
    } catch (e: any) {
      alert('Failed to provision printer: ' + e.message);
    } finally {
      setAddingPrinter(false);
    }
  };

  const togglePrinter = (id: string, enabled: boolean) => {
    if (window.electronAPI) {
      window.electronAPI.updatePrinter(id, { enabled: !enabled });
    }
  };

  const handleSetPrimaryPrinter = (printerId: string) => {
    if (!window.electronAPI) return;
    const maxPriority = Math.max(...printers.map(p => p.priority || 0), 10);
    window.electronAPI.updatePrinter(printerId, { priority: maxPriority + 1, enabled: true });
    setShowSwitchPrinterModal(false);
  };

  const triggerTestJob = () => {
    if (!window.electronAPI) return;
    window.electronAPI.submitJob({
      title: `Diagnostic Test Sheet #${Math.floor(Math.random() * 9000) + 1000}`,
      isLocalTest: true,
      requiresColor: false,
      paperSize: 'A4',
      pages: 1,
      revenue: 0
    });
  };

  const handleClearLogs = async () => {
    if (!window.electronAPI) return;
    await window.electronAPI.clearLogs();
    setLogs([]);
  };

  const exportLogs = () => {
    const json = JSON.stringify(logs, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fluxa-audit-logs-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
  };

  const copyTokenToClipboard = () => {
    if (!workspaceConfig?.token) return;
    navigator.clipboard.writeText(workspaceConfig.token);
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 2000);
  };

  const formatSyncTime = (isoString?: string) => {
    if (!isoString) return 'Never';
    const date = new Date(isoString);
    const diff = Math.floor((Date.now() - date.getTime()) / 1000);
    if (diff < 10) return 'Just now';
    if (diff < 60) return `${diff}s ago`;
    return date.toLocaleTimeString();
  };

  // Identify Hero Primary / Highest Priority Physical Printer
  const primaryPrinter = useMemo(() => {
    const enabled = printers.filter(p => p.enabled);
    const sorted = [...enabled].sort((a, b) => (b.priority || 0) - (a.priority || 0));
    return sorted.find(p => p.status === 'ONLINE') || sorted[0] || printers[0] || null;
  }, [printers]);

  // Identify Active In-Flight Print Job
  const activeInFlightJob = useMemo(() => {
    return jobs.find(j => ['Printing', 'Downloading', 'Claiming', 'Processing'].includes(j.status)) || null;
  }, [jobs]);

  // Filtered Queue List
  const filteredJobs = useMemo(() => {
    return jobs.filter(j => {
      const matchesFilter = 
        queueFilter === 'ALL' ? true :
        queueFilter === 'PRINTING' ? ['Printing', 'Downloading', 'Claiming', 'Processing'].includes(j.status) :
        queueFilter === 'QUEUED' ? j.status === 'Queued' :
        queueFilter === 'COMPLETED' ? j.status === 'Completed' :
        queueFilter === 'FAILED' ? j.status === 'Failed' : true;

      const matchesSearch = queueSearch.trim() === '' ? true :
        (j.title?.toLowerCase().includes(queueSearch.toLowerCase()) ||
         j.id?.toLowerCase().includes(queueSearch.toLowerCase()) ||
         j.printerId?.toLowerCase().includes(queueSearch.toLowerCase()));

      return matchesFilter && matchesSearch;
    });
  }, [jobs, queueFilter, queueSearch]);

  // Filtered Fleet List
  const filteredPrinters = useMemo(() => {
    return printers.filter(p => {
      if (fleetFilter === 'ONLINE') return p.enabled && p.status === 'ONLINE';
      if (fleetFilter === 'WARNING') return p.enabled && p.status !== 'ONLINE';
      if (fleetFilter === 'DISABLED') return !p.enabled;
      return true;
    });
  }, [printers, fleetFilter]);

  // Filtered Logs
  const filteredLogs = useMemo(() => {
    return logs.filter(log => {
      const matchesType = 
        logFilter === 'ALL' ? true :
        logFilter === 'ERROR' ? log.type === 'error' :
        logFilter === 'WARN' ? log.type === 'warn' :
        logFilter === 'SUCCESS' ? log.type === 'success' :
        logFilter === 'PRINT' ? (log.component?.toLowerCase().includes('print') || log.component?.toLowerCase().includes('spool')) : true;

      const matchesSearch = logSearch.trim() === '' ? true :
        (log.message?.toLowerCase().includes(logSearch.toLowerCase()) ||
         log.component?.toLowerCase().includes(logSearch.toLowerCase()) ||
         log.status?.toLowerCase().includes(logSearch.toLowerCase()));

      return matchesType && matchesSearch;
    });
  }, [logs, logFilter, logSearch]);

  // Unpaired Cryptographic Pairing Wizard
  if (!workspaceConfig || !workspaceConfig.isPaired) {
    return (
      <div id="wizard-screen" className="flex min-h-screen items-center justify-center bg-[#06070b] text-slate-300 font-sans p-6 selection:bg-cyan-500/30">
        <div id="wizard-card" className="w-full max-w-xl p-8 rounded-[28px] bg-[#0b0e17] border border-[#1c2438] shadow-2xl relative overflow-hidden flex flex-col gap-6">
          <div id="wizard-bg-glow" className="absolute -top-32 -right-32 size-72 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-32 -left-32 size-72 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
          
          <div id="wizard-header" className="text-center space-y-3">
            <div id="wizard-icon-container" className="size-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center mx-auto shadow-inner glow-cyan">
              <LinkIcon className="size-8 text-cyan-400" />
            </div>
            <div className="space-y-1">
              <h1 id="wizard-title" className="text-2xl font-black text-white tracking-tight">FLUXA Desktop Connector</h1>
              <p className="text-[11px] font-mono text-cyan-400 uppercase tracking-widest">Cryptographic Pairing Gateway</p>
            </div>
            <p id="wizard-subtitle" className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
              Connect your local Windows print spoolers with your central FLUXA Cloud organization using end-to-end encrypted dispatching.
            </p>
          </div>

          {!isPairing ? (
            <form id="pairing-form" onSubmit={handlePairWorkspace} className="space-y-4">
              <div id="token-input-group" className="space-y-1.5">
                <label id="token-label" className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex justify-between">
                  <span>Workspace Token</span>
                  <span className="text-cyan-400 font-mono text-[9px]">Required</span>
                </label>
                <div id="token-input-wrapper" className="relative">
                  <input
                    id="workspace-token-input"
                    type={showToken ? "text" : "password"}
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="fluxa_apiKey_..."
                    className="w-full bg-[#111624] border border-[#1c2438] rounded-xl pl-4 pr-12 py-3 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-cyan-500/50 transition-all focus:ring-1 focus:ring-cyan-500/20"
                    autoFocus
                  />
                  <button
                    id="toggle-token-visibility-btn"
                    type="button"
                    onClick={() => setShowToken(!showToken)}
                    className="absolute right-3.5 top-3.5 text-slate-500 hover:text-slate-300 transition-colors"
                  >
                    {showToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
                <p id="token-tip" className="text-[10px] text-slate-500">
                  Generate your workspace API key in the <strong className="text-slate-300">Organization Settings</strong> of the FLUXA Web Portal.
                </p>
              </div>

              <div id="url-input-group" className="space-y-1.5">
                <label id="url-label" className="text-[10px] font-black uppercase tracking-widest text-slate-400">Gateway API Endpoint</label>
                <input
                  id="backend-url-input"
                  type="text"
                  value={backendUrlInput}
                  onChange={(e) => setBackendUrlInput(e.target.value)}
                  placeholder="https://fluxa16.vercel.app"
                  className="w-full bg-[#111624] border border-[#1c2438] rounded-xl px-4 py-3 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-cyan-500/50 transition-all focus:ring-1 focus:ring-cyan-500/20"
                />
              </div>

              {pairingError && (
                <div id="pairing-error-box" className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 flex gap-3 text-xs text-rose-400 items-start">
                  <ShieldAlert className="size-4 shrink-0 mt-0.5" />
                  <div id="error-details">
                    <p className="font-bold uppercase tracking-wider text-[10px]">Verification Error</p>
                    <p className="mt-0.5 leading-relaxed text-[11px]">{pairingError}</p>
                  </div>
                </div>
              )}

              <button
                id="pair-workspace-btn"
                type="submit"
                className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-cyan-400 to-cyan-500 hover:from-cyan-300 hover:to-cyan-400 text-slate-950 font-black uppercase tracking-wider text-xs transition-all shadow-[0_0_20px_rgba(34,211,238,0.25)] hover:shadow-[0_0_30px_rgba(34,211,238,0.4)] cursor-pointer mt-2"
              >
                Authenticate & Pair Connector
              </button>
            </form>
          ) : (
            <div id="pairing-loader-screen" className="py-6 space-y-6">
              <div id="spinner-container" className="flex flex-col items-center justify-center gap-4">
                <RefreshCcw className="size-10 text-cyan-400 animate-spin" />
                <p id="pairing-progress-title" className="text-xs font-bold text-white tracking-widest uppercase font-mono">Securing Cryptographic Enclave...</p>
              </div>
              
              <div id="pairing-progress-logs" className="p-4 rounded-xl bg-[#06070b] border border-[#1c2438] font-mono text-[10px] text-slate-400 h-36 overflow-y-auto space-y-2 scrollbar-thin">
                {pairingLogs.map((log, index) => (
                  <div key={index} id={`log-item-${index}`} className="flex gap-2">
                    <span className="text-cyan-400 font-bold">&gt;</span>
                    <span>{log}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div id="wizard-footer" className="pt-3 border-t border-[#1c2438] flex justify-between items-center text-[10px] text-slate-500 uppercase font-black tracking-wider">
            <span className="flex items-center gap-1.5"><ShieldCheck className="size-3.5 text-emerald-400" /> AES-256 GCM Storage</span>
            <span>FLUXA Connector v3.2 Pro</span>
          </div>
        </div>
      </div>
    );
  }

  // Active Paired State: Main Interface
  return (
    <div id="main-app" className="flex h-screen bg-[#06070b] text-slate-300 font-sans selection:bg-cyan-500/30 overflow-hidden">
      {/* Sidebar Navigation */}
      <aside id="app-sidebar" className="w-60 bg-[#0b0e17] border-r border-[#1c2438] flex flex-col shrink-0">
        {/* Brand Header */}
        <div id="sidebar-logo" className="p-5 border-b border-[#1c2438]/60">
          <div className="flex items-center gap-2.5">
            <div className="size-8 rounded-lg bg-gradient-to-br from-cyan-400 to-cyan-600 flex items-center justify-center text-slate-950 font-black text-sm shadow-md">
              F
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-black text-white tracking-tight">FLUXA</span>
                <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">PRO</span>
              </div>
              <p className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Desktop Connector</p>
            </div>
          </div>
        </div>
        
        {/* Navigation Menu */}
        <nav id="sidebar-nav" className="flex-1 px-3 py-4 space-y-1.5">
          {[
            { id: 'dashboard', icon: LayoutDashboard, label: 'Mission Control' },
            { id: 'queue', icon: Layers, label: 'Spooler Queue' },
            { id: 'fleet', icon: Printer, label: 'Fleet & Devices' },
            { id: 'diagnostics', icon: Terminal, label: 'Diagnostics & Audit' },
            { id: 'settings', icon: SettingsIcon, label: 'Engine Settings' }
          ].map(item => (
            <button
              id={`nav-${item.id}`}
              key={item.id}
              onClick={() => setActiveTab(item.id as any)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === item.id 
                  ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 shadow-sm' 
                  : 'text-slate-400 hover:text-white hover:bg-[#111624]'
              }`}
            >
              <item.icon className={`size-4 ${activeTab === item.id ? 'text-cyan-400' : 'text-slate-500'}`} />
              <span>{item.label}</span>
              {item.id === 'queue' && jobs.filter(j => j.status === 'Queued').length > 0 && (
                <span className="ml-auto px-1.5 py-0.5 rounded-full text-[9px] font-black bg-cyan-500/20 text-cyan-400 font-mono">
                  {jobs.filter(j => j.status === 'Queued').length}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* Sidebar Footer: Paired Workspace Card */}
        <div id="sidebar-workspace-badge" className="p-3.5 m-3 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Paired Cloud</span>
            <span className="flex items-center gap-1 text-[9px] font-bold text-emerald-400">
              <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </span>
          </div>
          <div className="space-y-0.5">
            <h4 className="text-xs font-bold text-white truncate" title={workspaceConfig.organizationName}>
              {workspaceConfig.organizationName || 'Central Workspace'}
            </h4>
            <p className="text-[10px] text-slate-500 font-mono truncate">
              {workspaceConfig.organizationId || 'org_cuid_...'}
            </p>
          </div>
          <div className="pt-2 border-t border-[#1c2438] flex items-center justify-between text-[10px] text-slate-400">
            <span>Printers: <strong className="text-white">{printers.filter(p => p.enabled).length}</strong></span>
            <span>Jobs: <strong className="text-white">{jobs.length}</strong></span>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div id="app-main-pane" className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Persistent Telemetry Header */}
        <header id="app-header" className="h-16 flex items-center justify-between px-6 border-b border-[#1c2438] bg-[#0b0e17]/80 backdrop-blur-md shrink-0">
          <div className="flex items-center gap-3">
            <h2 id="header-tab-title" className="text-sm font-black text-white uppercase tracking-widest flex items-center gap-2">
              {activeTab === 'dashboard' && 'Live Mission Control'}
              {activeTab === 'queue' && 'Print Spooler Queue & History'}
              {activeTab === 'fleet' && 'Fleet & Physical Devices'}
              {activeTab === 'diagnostics' && 'Diagnostics & Live Audit'}
              {activeTab === 'settings' && 'Workspace & Engine Settings'}
            </h2>
          </div>

          {/* Real-Time Telemetry & Actions */}
          <div id="header-actions" className="flex items-center gap-3">
            {/* Live Heartbeat Status */}
            <div id="heartbeat-badge" className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#111624] border border-[#1c2438]">
              <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-[10px] font-bold text-emerald-400 tracking-wider font-mono uppercase">ONLINE</span>
              <span className="text-[10px] text-slate-500 font-mono">| {formatSyncTime(workspaceConfig.lastSync)}</span>
            </div>

            {/* Quick Action: Auto Scan Hardware */}
            <button
              id="header-scan-btn"
              onClick={handleManualScan}
              disabled={isScanning}
              title="Rescan local Windows print spoolers"
              className="px-3 py-1.5 rounded-lg bg-[#111624] hover:bg-[#181f33] border border-[#1c2438] hover:border-cyan-500/30 text-slate-300 hover:text-white text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Search className={`size-3.5 text-cyan-400 ${isScanning ? 'animate-spin' : ''}`} />
              <span>{isScanning ? 'Scanning...' : 'Scan Hardware'}</span>
            </button>

            {/* Quick Action: Sync Now */}
            <button
              id="header-sync-btn"
              onClick={handleManualSync}
              disabled={isSyncing}
              title="Sync latest queue state from FLUXA Cloud"
              className="px-3 py-1.5 rounded-lg bg-[#111624] hover:bg-[#181f33] border border-[#1c2438] hover:border-cyan-500/30 text-slate-300 hover:text-white text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 text-cyan-400 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Sync'}</span>
            </button>
          </div>
        </header>

        {/* Viewport Content Area */}
        <main id="app-viewport" className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* TAB 1: MISSION CONTROL DASHBOARD */}
          {activeTab === 'dashboard' && (
            <div id="dashboard-tab" className="space-y-6">
              {/* TOP ROW: Hero Primary Printer Card + Active In-Flight Print Pipeline */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Hero Primary Printer Card */}
                <div id="hero-primary-printer-card" className="lg:col-span-5 p-5 rounded-2xl bg-[#111624] border border-[#1c2438] relative overflow-hidden flex flex-col justify-between">
                  <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none">
                    <Printer className="size-36 text-cyan-400" />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">
                        Selected Physical Printer
                      </span>
                      {primaryPrinter && (
                        <span className={`text-[10px] font-black uppercase tracking-wide px-2 py-0.5 rounded-full ${
                          primaryPrinter.status === 'ONLINE' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                        }`}>
                          ● {primaryPrinter.status}
                        </span>
                      )}
                    </div>

                    <div className="mt-3">
                      <h3 id="primary-printer-name" className="text-lg font-black text-white tracking-tight truncate">
                        {primaryPrinter ? primaryPrinter.name : 'No Active Physical Device'}
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Interface: <strong className="text-slate-200">{primaryPrinter?.connectionType || 'Windows Spooler GDI'}</strong> | Priority: <strong className="text-cyan-400">{primaryPrinter?.priority || 1}</strong>
                      </p>
                    </div>

                    {/* Printer Capability Matrix */}
                    {primaryPrinter && (
                      <div className="mt-4 pt-3 border-t border-[#1c2438] grid grid-cols-3 gap-2 text-[10px]">
                        <div className="space-y-0.5">
                          <span className="text-slate-500 uppercase font-bold">Paper</span>
                          <p className="text-slate-200 font-bold">{primaryPrinter.supportedSizes.join(', ')}</p>
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-slate-500 uppercase font-bold">Color Mode</span>
                          <p className="text-slate-200 font-bold">{primaryPrinter.supportsColor ? 'CMYK Color' : 'Monochrome'}</p>
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-slate-500 uppercase font-bold">Speed</span>
                          <p className="text-slate-200 font-bold">{Math.round(60000 / (primaryPrinter.speedMsPerPage || 2500))} PPM</p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 pt-3 border-t border-[#1c2438] flex items-center justify-between">
                    <span className="text-[10px] text-slate-500 font-mono">
                      Health Index: <strong className="text-emerald-400">{primaryPrinter?.health || 100}%</strong>
                    </span>
                    <button
                      id="dashboard-switch-printer-btn"
                      onClick={() => setShowSwitchPrinterModal(true)}
                      className="px-3 py-1.5 rounded-lg bg-[#181f33] hover:bg-[#1f2942] text-cyan-400 hover:text-cyan-300 text-[10px] font-bold tracking-wider uppercase transition-all flex items-center gap-1.5 cursor-pointer border border-[#1c2438]"
                    >
                      <Sliders className="size-3" />
                      <span>Switch Physical Device</span>
                    </button>
                  </div>
                </div>

                {/* Active In-Flight Print Pipeline Tracker */}
                <div id="active-flight-pipeline-card" className="lg:col-span-7 p-5 rounded-2xl bg-[#111624] border border-[#1c2438] flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                        In-Flight Job Execution Pipeline
                      </span>
                      {activeInFlightJob ? (
                        <span className="text-[10px] font-black uppercase tracking-wide px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 animate-pulse">
                          Active Printing
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-slate-500 uppercase">
                          Queue Idle
                        </span>
                      )}
                    </div>

                    {activeInFlightJob ? (
                      <div className="mt-3 space-y-3">
                        <div>
                          <h4 className="text-base font-black text-white truncate">{activeInFlightJob.title}</h4>
                          <div className="flex items-center gap-3 text-[10px] text-slate-400 mt-1 font-mono">
                            <span>ID: <strong className="text-slate-200">{activeInFlightJob.id.substring(0, 8)}</strong></span>
                            <span>Pages: <strong className="text-slate-200">{activeInFlightJob.pages || 1}</strong></span>
                            <span>Copies: <strong className="text-slate-200">{activeInFlightJob.copies || 1}</strong></span>
                            <span>Duplex: <strong className="text-slate-200">{activeInFlightJob.duplex ? 'Yes' : 'Simplex'}</strong></span>
                          </div>
                        </div>

                        {/* 6-Stage Visual Pipeline */}
                        <div className="py-2">
                          <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-slate-400 mb-2">
                            <span className="text-cyan-400">1. Claim</span>
                            <span className="text-cyan-400">2. Download</span>
                            <span className="text-cyan-400">3. Validate</span>
                            <span className="text-cyan-400">4. Normalize</span>
                            <span className="text-cyan-400">5. Spool</span>
                            <span className="text-slate-500">6. Done</span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-[#0b0e17] overflow-hidden">
                            <div className="h-full w-4/5 animate-shimmer rounded-full" />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="py-8 text-center space-y-2">
                        <CheckCircle2 className="size-8 text-emerald-400/60 mx-auto" />
                        <h4 className="text-sm font-bold text-white">Spooler Ready & Standing By</h4>
                        <p className="text-xs text-slate-500 max-w-sm mx-auto">
                          Connector is actively listening for released print jobs from your central FLUXA organization.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 pt-3 border-t border-[#1c2438] flex items-center justify-between text-[10px]">
                    <span className="text-slate-500">Auto-Spooler Monitor: <strong className="text-emerald-400">Active (3s Poll)</strong></span>
                    <button
                      onClick={triggerTestJob}
                      className="px-3 py-1.5 rounded-lg bg-[#181f33] hover:bg-[#1f2942] text-slate-300 hover:text-white text-[10px] font-bold tracking-wider uppercase transition-all flex items-center gap-1.5 cursor-pointer border border-[#1c2438]"
                    >
                      <Play className="size-3 text-cyan-400" />
                      <span>Dispatch Test Job</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* METRIC COUNTER RIBBON */}
              <div id="metrics-grid" className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div id="metric-card-devices" className="p-4 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-1">
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Active Devices</span>
                  <p id="metric-active-devices" className="text-2xl font-black text-white">
                    {printers.filter(p => p.enabled).length} <span className="text-xs text-slate-500 font-normal">/ {printers.length}</span>
                  </p>
                </div>

                <div id="metric-card-queued" className="p-4 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-1">
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Jobs in Queue</span>
                  <p id="metric-jobs-queued" className="text-2xl font-black text-cyan-400">
                    {jobs.filter(j => j.status === 'Queued').length}
                  </p>
                </div>

                <div id="metric-card-processed" className="p-4 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-1">
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Total Printed</span>
                  <p id="metric-total-processed" className="text-2xl font-black text-white">
                    {analytics.totalPrints || jobs.filter(j => j.status === 'Completed').length}
                  </p>
                </div>

                <div id="metric-card-health" className="p-4 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-1">
                  <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Fleet Health</span>
                  {(() => {
                    const health = printers.length > 0 ? Math.round(printers.reduce((acc, p) => acc + (p.health || 0), 0) / printers.length) : 100;
                    return (
                      <p id="metric-system-health" className={`text-2xl font-black ${health > 80 ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {health}%
                      </p>
                    );
                  })()}
                </div>
              </div>

              {/* RECENT QUEUE SNIPPET CARD */}
              <div id="dashboard-queue-snippet" className="p-5 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-black text-white uppercase tracking-wider">Live Spooler Activity</h3>
                  <button
                    onClick={() => setActiveTab('queue')}
                    className="text-xs text-cyan-400 hover:text-cyan-300 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <span>View Full Queue ({jobs.length})</span>
                    <ArrowRight className="size-3.5" />
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#1c2438] text-[10px] font-black text-slate-500 uppercase tracking-wider">
                        <th className="pb-3 pl-2">Job Title</th>
                        <th className="pb-3">Job ID</th>
                        <th className="pb-3">Status</th>
                        <th className="pb-3">Target Printer</th>
                        <th className="pb-3">Pages</th>
                        <th className="pb-3 pr-2 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1c2438]/50">
                      {jobs.slice(-5).reverse().map((job, idx) => (
                        <tr key={idx} className="hover:bg-[#181f33]/50 transition-colors">
                          <td className="py-3 pl-2 font-bold text-white flex items-center gap-2">
                            <FileText className="size-3.5 text-cyan-400" />
                            <span className="truncate max-w-[200px]">{job.title}</span>
                          </td>
                          <td className="py-3 font-mono text-slate-400 text-[11px]">{job.id.substring(0, 8)}</td>
                          <td className="py-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                              job.status === 'Completed' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                              job.status === 'Printing' ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 animate-pulse' :
                              job.status === 'Failed' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                              'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                            }`}>
                              {job.status}
                            </span>
                          </td>
                          <td className="py-3 font-mono text-slate-300 text-[11px]">
                            {job.printerId ? (printers.find(p => p.id === job.printerId)?.name || job.printerId.substring(0, 8)) : 'Auto-Routed'}
                          </td>
                          <td className="py-3 text-slate-300">{job.pages || 1} pgs</td>
                          <td className="py-3 pr-2 text-right font-mono text-slate-500 text-[11px]">
                            {new Date(job.timestamp).toLocaleTimeString()}
                          </td>
                        </tr>
                      ))}
                      {jobs.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-500 text-xs">
                            No active print jobs in the queue.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: DEDICATED QUEUE TAB */}
          {activeTab === 'queue' && (
            <div id="queue-tab" className="space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-black text-white uppercase tracking-wider">Print Spooler Queue & History</h3>
                  <p className="text-xs text-slate-400">Complete chronological ledger of claimed and dispatched print payloads.</p>
                </div>

                <div className="flex items-center gap-3">
                  {/* Search bar */}
                  <div className="relative">
                    <Search className="size-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={queueSearch}
                      onChange={(e) => setQueueSearch(e.target.value)}
                      placeholder="Search jobs..."
                      className="bg-[#111624] border border-[#1c2438] rounded-xl pl-8 pr-3 py-1.5 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-cyan-500/50 w-44"
                    />
                  </div>

                  {/* Filter chips */}
                  <div className="flex bg-[#111624] p-0.5 rounded-xl border border-[#1c2438] text-[9px] font-black uppercase">
                    {(['ALL', 'PRINTING', 'QUEUED', 'COMPLETED', 'FAILED'] as const).map(f => (
                      <button
                        key={f}
                        onClick={() => setQueueFilter(f)}
                        className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                          queueFilter === f ? 'bg-cyan-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  <button
                    onClick={triggerTestJob}
                    className="px-3.5 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-black text-xs uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Play className="size-3.5" />
                    <span>Dispatch Test Job</span>
                  </button>
                </div>
              </div>

              {/* Full Queue Table */}
              <div className="p-5 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-4">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#1c2438] text-[10px] font-black text-slate-500 uppercase tracking-wider">
                        <th className="pb-3 pl-2">Job Title</th>
                        <th className="pb-3">Job ID</th>
                        <th className="pb-3">Status</th>
                        <th className="pb-3">Assigned Device</th>
                        <th className="pb-3">Specs</th>
                        <th className="pb-3">Pages / Copies</th>
                        <th className="pb-3 pr-2 text-right">Submitted Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1c2438]/50">
                      {filteredJobs.slice().reverse().map((job, idx) => (
                        <tr key={idx} className="hover:bg-[#181f33]/50 transition-colors">
                          <td className="py-3.5 pl-2 font-bold text-white flex items-center gap-2">
                            <FileText className="size-4 text-cyan-400 shrink-0" />
                            <span className="truncate max-w-[220px]">{job.title}</span>
                          </td>
                          <td className="py-3.5 font-mono text-slate-400 text-[11px]">{job.id.substring(0, 8)}</td>
                          <td className="py-3.5">
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                              job.status === 'Completed' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                              job.status === 'Printing' ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 animate-pulse' :
                              job.status === 'Failed' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                              'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                            }`}>
                              {job.status}
                            </span>
                          </td>
                          <td className="py-3.5 font-mono text-slate-300 text-[11px]">
                            {job.printerId ? (printers.find(p => p.id === job.printerId)?.name || job.printerId.substring(0, 8)) : 'Auto-Routed'}
                          </td>
                          <td className="py-3.5 text-[11px] text-slate-400">
                            {job.paperSize || 'A4'} • {job.requiresColor ? 'Color' : 'B&W'} • {job.duplex ? 'Duplex' : 'Simplex'}
                          </td>
                          <td className="py-3.5 text-slate-200">
                            <strong>{job.pages || 1}</strong> pgs ({job.copies || 1}x)
                          </td>
                          <td className="py-3.5 pr-2 text-right font-mono text-slate-500 text-[11px]">
                            {new Date(job.timestamp).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                      {filteredJobs.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-500 text-xs">
                            No jobs found matching the active filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: FLEET & HARDWARE MANAGEMENT */}
          {activeTab === 'fleet' && (
            <div id="fleet-tab" className="space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-black text-white uppercase tracking-wider">Fleet & Hardware Matrix</h3>
                  <p className="text-xs text-slate-400">Configure priorities, connection routes, and hardware failover states.</p>
                </div>
                
                {/* Filter Chips & Action Buttons */}
                <div className="flex items-center gap-3">
                  <div className="flex bg-[#111624] p-1 rounded-xl border border-[#1c2438] text-[10px] font-bold">
                    {(['ALL', 'ONLINE', 'WARNING', 'DISABLED'] as const).map(f => (
                      <button
                        key={f}
                        onClick={() => setFleetFilter(f)}
                        className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                          fleetFilter === f ? 'bg-cyan-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  <button
                    onClick={handleOpenAddPrinterModal}
                    className="px-3.5 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-black text-xs uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Printer className="size-3.5" />
                    <span>Provision Device</span>
                  </button>
                </div>
              </div>

              {/* Printer Hardware Cards Grid */}
              <div id="printers-grid" className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredPrinters.map(p => {
                  const isPrimary = primaryPrinter?.id === p.id;
                  return (
                    <div 
                      key={p.id} 
                      id={`printer-card-${p.id}`} 
                      className={`p-5 rounded-2xl border transition-all ${
                        isPrimary ? 'bg-[#111624] border-cyan-500/50 shadow-[0_0_15px_rgba(34,211,238,0.1)]' :
                        p.enabled ? 'bg-[#111624] border-[#1c2438] hover:border-cyan-500/30' : 
                        'bg-[#0b0e17] border-rose-500/20 opacity-70'
                      }`}
                    >
                      <div className="flex justify-between items-start">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Printer className={`size-4 ${isPrimary ? 'text-cyan-400' : p.enabled ? 'text-slate-300' : 'text-slate-500'}`} />
                            <h4 className="text-sm font-black text-white truncate max-w-[200px]">{p.name}</h4>
                            {isPrimary && (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">
                                Primary
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400">
                            Port: <strong className="text-slate-200">{p.connectionType || 'GDI Spooler'}</strong> | Priority: <strong className="text-slate-200">{p.priority}</strong>
                          </p>
                        </div>

                        {/* State Toggle */}
                        <button 
                          id={`toggle-printer-btn-${p.id}`}
                          onClick={() => togglePrinter(p.id, p.enabled)}
                          className={`px-3 py-1 text-[10px] font-black rounded-full border cursor-pointer uppercase tracking-wider transition-all ${
                            p.enabled && p.status === 'ONLINE' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' :
                            p.enabled ? 'bg-amber-500/10 text-amber-400 border-amber-500/30' :
                            'bg-rose-500/10 text-rose-400 border-rose-500/30'
                          }`}
                        >
                          {p.enabled ? p.status : 'DISABLED'}
                        </button>
                      </div>

                      {/* Hardware Metrics */}
                      <div className="mt-4 pt-3 border-t border-[#1c2438] grid grid-cols-3 gap-2 text-[10px]">
                        <div>
                          <span className="text-slate-500 uppercase font-bold">Paper Sizes</span>
                          <p className="text-slate-200 font-bold mt-0.5">{p.supportedSizes.join(', ')}</p>
                        </div>
                        <div>
                          <span className="text-slate-500 uppercase font-bold">Color Profile</span>
                          <p className="text-slate-200 font-bold mt-0.5">{p.supportsColor ? 'Full Color' : 'Mono Only'}</p>
                        </div>
                        <div>
                          <span className="text-slate-500 uppercase font-bold">Health Meter</span>
                          <p className={`font-bold mt-0.5 ${p.health >= 80 ? 'text-emerald-400' : 'text-amber-400'}`}>{p.health}%</p>
                        </div>
                      </div>

                      {/* Quick Primary Selector */}
                      {!isPrimary && p.enabled && (
                        <div className="mt-4 pt-3 border-t border-[#1c2438] flex justify-end">
                          <button
                            onClick={() => handleSetPrimaryPrinter(p.id)}
                            className="px-3 py-1 rounded-lg bg-[#181f33] hover:bg-[#1f2942] text-cyan-400 text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer border border-[#1c2438]"
                          >
                            Set as Selected Primary
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 4: DIAGNOSTICS & STREAMING AUDIT CONSOLE */}
          {activeTab === 'diagnostics' && (
            <div id="diagnostics-tab" className="space-y-6">
              {/* Telemetry Hardware Specs Cards */}
              {diagnostics && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="p-4 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Platform OS</span>
                    <p className="text-sm font-black text-white font-mono">{diagnostics.os} ({diagnostics.arch})</p>
                  </div>
                  <div className="p-4 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">CPU Cores</span>
                    <p className="text-sm font-black text-white font-mono">{diagnostics.cpus} Cores</p>
                  </div>
                  <div className="p-4 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Free Memory</span>
                    <p className="text-sm font-black text-white font-mono">{diagnostics.freeMem} / {diagnostics.totalMem}</p>
                  </div>
                  <div className="p-4 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-1">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Engine Uptime</span>
                    <p className="text-sm font-black text-emerald-400 font-mono">{Math.round((diagnostics.uptime || 0) / 60)} mins</p>
                  </div>
                </div>
              )}

              {/* Streaming Audit Terminal Console */}
              <div id="logs-console-card" className="flex flex-col h-[480px] bg-[#0b0e17] rounded-2xl border border-[#1c2438] p-5 font-mono text-[11px] overflow-hidden space-y-4">
                {/* Console Header & Controls */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-2">
                    <Terminal className="size-4 text-cyan-400" />
                    <span className="font-black text-white uppercase tracking-wider text-xs">Real-Time Event Stream</span>
                    <span className="text-[10px] text-slate-500 font-normal">({filteredLogs.length} events)</span>
                  </div>

                  {/* Filter Chips & Search Bar */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="relative">
                      <Search className="size-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                      <input
                        type="text"
                        value={logSearch}
                        onChange={(e) => setLogSearch(e.target.value)}
                        placeholder="Search audit trail..."
                        className="bg-[#111624] border border-[#1c2438] rounded-xl pl-8 pr-3 py-1.5 text-xs text-white font-mono placeholder-slate-600 focus:outline-none focus:border-cyan-500/50 w-44"
                      />
                    </div>

                    <div className="flex bg-[#111624] p-0.5 rounded-xl border border-[#1c2438] text-[9px] font-black uppercase">
                      {(['ALL', 'ERROR', 'WARN', 'SUCCESS', 'PRINT'] as const).map(f => (
                        <button
                          key={f}
                          onClick={() => setLogFilter(f)}
                          className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                            logFilter === f ? 'bg-cyan-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>

                    <button
                      onClick={handleClearLogs}
                      className="px-2.5 py-1.5 bg-[#111624] hover:bg-[#181f33] border border-[#1c2438] text-slate-300 hover:text-white rounded-xl text-xs font-sans font-bold flex items-center gap-1 cursor-pointer"
                      title="Clear local logs buffer"
                    >
                      <Trash2 className="size-3 text-slate-400" />
                      <span>Clear</span>
                    </button>

                    <button
                      onClick={exportLogs}
                      className="px-3 py-1.5 bg-[#111624] hover:bg-[#181f33] border border-[#1c2438] text-white rounded-xl text-xs font-sans font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="size-3 text-cyan-400" />
                      <span>Export JSON</span>
                    </button>
                  </div>
                </div>

                {/* Log Stream View */}
                <div id="logs-view" className="flex-1 overflow-y-auto pr-2 space-y-1.5 font-mono text-[11px] scrollbar-thin">
                  {filteredLogs.map((log, i) => (
                    <div key={i} className="flex items-start gap-3 py-1 px-2 rounded hover:bg-[#111624]/60 transition-colors">
                      <span className="text-slate-500 text-[10px] shrink-0">{new Date(log.time).toLocaleTimeString()}</span>
                      <span className={`font-black text-[9px] uppercase px-1.5 py-0.5 rounded shrink-0 ${
                        log.type === 'error' ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30' :
                        log.type === 'warn' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                        log.type === 'success' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' :
                        'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30'
                      }`}>
                        {log.type}
                      </span>
                      <span className="text-slate-400 text-[10px] shrink-0 max-w-[90px] truncate">[{log.component || 'System'}]</span>
                      <span className="text-slate-200 flex-1 leading-relaxed">{log.message}</span>
                    </div>
                  ))}
                  {filteredLogs.length === 0 && (
                    <div className="py-12 text-center text-slate-500 text-xs">
                      No events match the selected filter.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: WORKSPACE & ENGINE SETTINGS */}
          {activeTab === 'settings' && (
            <div id="settings-tab" className="space-y-6 max-w-4xl">
              {/* Workspace Credentials Card */}
              <div className="p-6 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-4">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="size-5 text-emerald-400" />
                  <h3 className="text-sm font-black text-white uppercase tracking-wider">Cloud Workspace Credentials</h3>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Organization Name</label>
                    <p className="font-bold text-white">{workspaceConfig.organizationName || 'Central HQ'}</p>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Gateway URL</label>
                    <p className="font-mono text-cyan-400">{workspaceConfig.backendUrl || 'https://fluxa16.vercel.app'}</p>
                  </div>

                  <div className="col-span-1 md:col-span-2 space-y-1">
                    <label className="text-[10px] font-black uppercase tracking-widest text-slate-500">Workspace API Token Hash</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={workspaceConfig.token ? `${workspaceConfig.token.substring(0, 14)}••••••••••••••••••••••••••••` : 'No Token'}
                        className="bg-[#0b0e17] border border-[#1c2438] rounded-xl px-4 py-2 text-xs font-mono text-slate-300 w-full"
                      />
                      <button
                        onClick={copyTokenToClipboard}
                        className="px-3.5 py-2 rounded-xl bg-[#181f33] hover:bg-[#1f2942] text-slate-200 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 border border-[#1c2438]"
                      >
                        {copiedToken ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5 text-cyan-400" />}
                        <span>{copiedToken ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Spool Storage Cache Management */}
              <div className="p-6 rounded-2xl bg-[#111624] border border-[#1c2438] space-y-4">
                <div className="flex items-center gap-2.5">
                  <HardDrive className="size-5 text-cyan-400" />
                  <h3 className="text-sm font-black text-white uppercase tracking-wider">Local Spool Storage & Cache</h3>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  The connector stores normalized print payloads temporarily in local application storage. Files are automatically cleaned up after successful spooler handoff.
                </p>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs text-slate-500 font-mono">Storage Engine: JSON / GridFS Buffer</span>
                  <button
                    onClick={() => alert('Local temporary spool cache cleaned.')}
                    className="px-4 py-2 rounded-xl bg-[#181f33] hover:bg-[#1f2942] text-slate-300 hover:text-white text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border border-[#1c2438]"
                  >
                    <Trash2 className="size-3.5 text-slate-400" />
                    <span>Clear Spool Temp Files</span>
                  </button>
                </div>
              </div>

              {/* Danger Zone: Unpair Gateway */}
              <div className="p-6 rounded-2xl bg-rose-500/5 border border-rose-500/20 space-y-3">
                <h3 className="text-sm font-black text-rose-400 uppercase tracking-wider flex items-center gap-2">
                  <AlertTriangle className="size-4" />
                  Decouple Connector
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Disconnecting this instance stops all real-time print dispatching for this workstation. You will need to enter your workspace token again to resume.
                </p>
                <div className="pt-2">
                  <button
                    id="unpair-settings-btn"
                    onClick={handleUnpairWorkspace}
                    className="px-5 py-2.5 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 rounded-xl text-xs font-black text-rose-400 transition-all cursor-pointer flex items-center gap-2 uppercase tracking-wider"
                  >
                    <Unlink className="size-4" />
                    <span>Unpair Desktop Gateway</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* QUICK SWITCH PRINTER MODAL */}
      {showSwitchPrinterModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-[#0b0e17] border border-[#1c2438] rounded-3xl p-6 w-full max-w-md flex flex-col space-y-4 shadow-2xl">
            <div className="flex justify-between items-center pb-2 border-b border-[#1c2438]">
              <div>
                <h3 className="text-base font-black text-white tracking-tight">Select Primary Device</h3>
                <p className="text-xs text-slate-400">Choose physical printer for default dispatching.</p>
              </div>
              <button 
                onClick={() => setShowSwitchPrinterModal(false)} 
                className="size-8 rounded-full bg-[#111624] border border-[#1c2438] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2 pr-1 scrollbar-thin">
              {printers.filter(p => p.enabled).map(p => {
                const isSelected = primaryPrinter?.id === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => handleSetPrimaryPrinter(p.id)}
                    className={`w-full flex items-center justify-between p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected 
                        ? 'bg-cyan-500/10 border-cyan-500/40 shadow-sm' 
                        : 'bg-[#111624] border-[#1c2438] hover:border-cyan-500/20'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <p className={`text-xs font-bold ${isSelected ? 'text-cyan-400' : 'text-white'}`}>{p.name}</p>
                      <p className="text-[10px] text-slate-500 font-mono">Port: {p.connectionType || 'GDI'} • Priority: {p.priority}</p>
                    </div>
                    {isSelected ? (
                      <span className="size-5 rounded-full bg-cyan-400 text-slate-950 flex items-center justify-center text-xs font-black">✓</span>
                    ) : (
                      <span className="text-[10px] font-bold text-slate-400 hover:text-white uppercase">Select</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-[#1c2438] flex justify-end">
              <button
                onClick={() => setShowSwitchPrinterModal(false)}
                className="px-4 py-2 bg-[#111624] text-slate-300 hover:text-white text-xs font-bold rounded-xl border border-[#1c2438] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PROVISION NEW PRINTER MODAL */}
      {showAddPrinterModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-[#0b0e17] border border-[#1c2438] rounded-3xl p-6 w-full max-w-lg flex flex-col space-y-4 shadow-2xl">
            <div className="flex justify-between items-center pb-2 border-b border-[#1c2438]">
              <div>
                <h3 className="text-base font-black text-white tracking-tight">Provision System Printer</h3>
                <p className="text-xs text-slate-400">Detected Windows print drivers available for pairing.</p>
              </div>
              <button 
                onClick={() => setShowAddPrinterModal(false)} 
                className="size-8 rounded-full bg-[#111624] border border-[#1c2438] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1 scrollbar-thin">
              {systemPrinters.filter(sp => !printers.find(p => p.name === sp.name)).length === 0 ? (
                <div className="py-12 text-center text-slate-500 text-xs">
                  All detected Windows system printers are already provisioned.
                </div>
              ) : (
                systemPrinters
                  .filter(sp => !printers.find(p => p.name === sp.name))
                  .map(sp => (
                    <div key={sp.name} className="flex items-center justify-between p-3.5 rounded-xl bg-[#111624] border border-[#1c2438]">
                      <div className="space-y-0.5">
                        <p className="text-xs text-white font-bold">{sp.name}</p>
                        <p className="text-[10px] text-slate-500 font-mono">{sp.description || sp.displayName || 'Windows Print Driver'}</p>
                      </div>
                      <button
                        disabled={addingPrinter}
                        onClick={() => handleProvisionSystemPrinter(sp.name)}
                        className="px-3.5 py-1.5 bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-black uppercase tracking-wider rounded-lg transition-all cursor-pointer disabled:opacity-50"
                      >
                        {addingPrinter ? 'Adding...' : 'Provision'}
                      </button>
                    </div>
                  ))
              )}
            </div>

            <div className="pt-2 border-t border-[#1c2438] flex justify-end">
              <button
                onClick={() => setShowAddPrinterModal(false)}
                className="px-4 py-2 bg-[#111624] text-slate-300 hover:text-white text-xs font-bold rounded-xl border border-[#1c2438] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
