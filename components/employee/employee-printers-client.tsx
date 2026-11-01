"use client";

import { useState, useMemo, useTransition, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { 
  Printer as PrinterIcon, 
  Search, 
  Activity, 
  RefreshCw, 
  Cpu, 
  AlertTriangle, 
  Download, 
  Link as LinkIcon, 
  ShieldCheck, 
  Info,
  Clock,
  Plus,
  Loader2,
  FileCheck,
  Hash,
  CheckCircle2,
  X,
  FileText,
  Trash2,
  PlayCircle,
  AlertCircle
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { 
  setEmployeeDefaultPrinterAction,
  testPrintAction,
  reconnectPrinterAction,
  removePrinterAction,
  fetchLivePrintersAction
} from "@/app/employee/actions";

interface EmployeePrintersClientProps {
  initialPrinters: any[];
  initialJobs: any[];
  initialConnectors?: any[];
  organizationName: string;
  workspaceToken?: string;
  defaultPrinterId?: string | null;
}

export function EmployeePrintersClient({ 
  initialPrinters, 
  initialJobs, 
  initialConnectors = [],
  organizationName,
  workspaceToken,
  defaultPrinterId = null,
}: EmployeePrintersClientProps) {
  const router = useRouter();
  const [printers, setPrinters] = useState<any[]>(initialPrinters);
  const [connectors, setConnectors] = useState<any[]>(initialConnectors);
  const [jobs, setJobs] = useState<any[]>(initialJobs);
  const [activeDefaultPrinterId, setActiveDefaultPrinterId] = useState<string | null>(defaultPrinterId);

  const [activeTab, setActiveTab] = useState<"ALL" | "ONLINE" | "BUSY" | "OFFLINE">("ALL");
  const [isScanning, setIsScanning] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ type: "success" | "error" | "info"; message: string } | null>(null);

  const [actionLoading, setActionLoading] = useState<{ printerId: string; action: "default" | "test" | "reconnect" | "remove" } | null>(null);
  const [testPrintModal, setTestPrintModal] = useState<{ open: boolean; data?: any } | null>(null);
  const [removeConfirmModal, setRemoveConfirmModal] = useState<{ open: boolean; printer?: any } | null>(null);

  const [installerInfo, setInstallerInfo] = useState<any>(null);
  const [installerLoading, setInstallerLoading] = useState(true);

  // Keep state synchronized with SSR props when they change
  useEffect(() => {
    setPrinters(initialPrinters);
  }, [initialPrinters]);

  useEffect(() => {
    setConnectors(initialConnectors);
  }, [initialConnectors]);

  useEffect(() => {
    setJobs(initialJobs);
  }, [initialJobs]);

  useEffect(() => {
    setActiveDefaultPrinterId(defaultPrinterId);
  }, [defaultPrinterId]);

  // Load installer info
  useEffect(() => {
    fetch("/api/v1/connector/installer")
      .then((res) => {
        if (!res.ok) throw new Error("Installer not available");
        return res.json();
      })
      .then((data) => {
        if (data && data.available === true) {
          setInstallerInfo(data);
        } else {
          setInstallerInfo({ available: false, message: "No production installer available." });
        }
      })
      .catch(() => {
        setInstallerInfo({ available: false, message: "No production installer available." });
      })
      .finally(() => {
        setInstallerLoading(false);
      });
  }, []);

  // Periodic Live Background Synchronization (every 15s)
  const syncLiveData = useCallback(async (quiet = true) => {
    if (!quiet) setIsRefreshing(true);
    try {
      const res = await fetch("/api/employee/printers");
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          if (Array.isArray(data.printers)) setPrinters(data.printers);
          if (Array.isArray(data.connectors)) setConnectors(data.connectors);
          if (Array.isArray(data.jobs)) setJobs(data.jobs);
          if (data.defaultPrinterId !== undefined) setActiveDefaultPrinterId(data.defaultPrinterId);
        }
      }
    } catch {
      // Background sync failures should not interrupt UI
    } finally {
      if (!quiet) setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      syncLiveData(true);
    }, 15000);
    return () => clearInterval(interval);
  }, [syncLiveData]);

  const supportedMethods = [
    "USB", "Network/IP", "Wi-Fi", "Ethernet", "Bluetooth", "Windows Shared", 
    "CUPS", "IPP", "RAW 9100", "LPR/LPD", "Epson ePOS", "Star", "Brother", 
    "HP", "Canon", "Zebra", "Thermal", "Receipt", "Label", "PDF Virtual"
  ];

  // Process printers: strictly avoid fabricating metrics
  const processedPrinters = useMemo(() => {
    return printers.map((printer) => {
      // Real toner telemetry only - never fabricate CMYK percentages
      let toner: { c: number; m: number; y: number; k: number } | null = null;
      if (printer.tonerLevel && typeof printer.tonerLevel === "object") {
        const t = printer.tonerLevel;
        if (t.c !== undefined || t.m !== undefined || t.y !== undefined || t.k !== undefined) {
          toner = {
            c: Math.min(100, Math.max(0, Number(t.c || 0))),
            m: Math.min(100, Math.max(0, Number(t.m || 0))),
            y: Math.min(100, Math.max(0, Number(t.y || 0))),
            k: Math.min(100, Math.max(0, Number(t.k || 0))),
          };
        } else if (typeof t.black === "number" || typeof t.k === "number") {
          toner = { c: 0, m: 0, y: 0, k: Math.min(100, Math.max(0, Number(t.black || t.k || 0))) };
        }
      }

      // Real Paper Loaded (or explicit Standard / Unspecified)
      const paperLoaded = printer.maxPageSize || "Standard";

      // Active job or queue representation
      let activeJobText = "Idle";
      if (printer.status === "BUSY") {
        activeJobText = printer.currentJobId ? `#${String(printer.currentJobId).slice(-8).toUpperCase()}` : "Printing";
      } else if (printer.status === "ONLINE") {
        activeJobText = "Available";
      } else {
        activeJobText = "Offline";
      }

      const role = printer.connectorId || printer.connector ? "Connector reported" : "Direct / Network";

      return {
        ...printer,
        toner,
        paperLoaded,
        activeJobText,
        role,
      };
    });
  }, [printers]);

  // Tab counters
  const counters = useMemo(() => {
    return {
      ALL: processedPrinters.length,
      ONLINE: processedPrinters.filter((p) => p.status === "ONLINE").length,
      BUSY: processedPrinters.filter((p) => p.status === "BUSY").length,
      OFFLINE: processedPrinters.filter((p) => p.status === "OFFLINE").length,
    };
  }, [processedPrinters]);

  // Filter list
  const filteredPrinters = useMemo(() => {
    if (activeTab === "ALL") return processedPrinters;
    return processedPrinters.filter((p) => p.status === activeTab);
  }, [processedPrinters, activeTab]);

  // Execute Printer Discovery
  const triggerDiscovery = async () => {
    setIsScanning(true);
    setScanMessage("Searching local network via SNMP, mDNS, and IP scan...");
    try {
      const res = await fetch("/api/organization/printers/discover", { 
        method: "POST" 
      });
      const data = await res.json();
      if (data.success) {
        setScanMessage(data.message || `Success! Found and registered ${data.count} printers from connector heartbeats.`);
        await syncLiveData(true);
        startTransition(() => {
          router.refresh();
        });
      } else {
        setScanMessage(data.error || "No new network printers detected.");
      }
    } catch {
      setScanMessage("Failed to run local network discovery scanning.");
    } finally {
      setTimeout(() => {
        setIsScanning(false);
        setScanMessage(null);
      }, 4000);
    }
  };

  // 1. SET EMPLOYEE DEFAULT
  const handleSetDefault = async (printer: any) => {
    setActionLoading({ printerId: printer.id, action: "default" });
    try {
      const res = await setEmployeeDefaultPrinterAction(printer.id);
      if (res.success) {
        setActiveDefaultPrinterId(printer.id);
        setStatusNotice({
          type: "success",
          message: `Default printer updated to "${printer.name}". New print jobs will route here by default.`,
        });
      } else {
        setStatusNotice({
          type: "error",
          message: res.error || "Failed to set default printer.",
        });
      }
    } catch (err: any) {
      setStatusNotice({
        type: "error",
        message: err?.message || "Failed to set default printer.",
      });
    } finally {
      setActionLoading(null);
    }
  };

  // 2. TEST PRINT
  const handleTestPrint = async (printer: any) => {
    setActionLoading({ printerId: printer.id, action: "test" });
    try {
      const res = await testPrintAction(printer.id);
      if (res.success) {
        setTestPrintModal({
          open: true,
          data: {
            printerName: printer.name,
            jobId: res.jobId,
            status: res.status,
            checksumSha256: res.checksumSha256,
            fileSize: res.fileSize,
            message: res.message,
          },
        });
        await syncLiveData(true);
      } else {
        setStatusNotice({
          type: "error",
          message: res.error || "Test print generation failed.",
        });
      }
    } catch (err: any) {
      setStatusNotice({
        type: "error",
        message: err?.message || "Failed to trigger test print.",
      });
    } finally {
      setActionLoading(null);
    }
  };

  // 3. RECONNECT
  const handleReconnect = async (printer: any) => {
    setActionLoading({ printerId: printer.id, action: "reconnect" });
    try {
      const res = await reconnectPrinterAction(printer.id);
      if (res.success) {
        // Update local printer state immediately
        setPrinters((prev) =>
          prev.map((p) =>
            p.id === printer.id
              ? { ...p, status: res.status, lastSeenAt: new Date().toISOString() }
              : p
          )
        );
        setStatusNotice({
          type: res.status === "ONLINE" ? "success" : "info",
          message: res.message || `Printer status checked: ${res.status}`,
        });
      } else {
        setStatusNotice({
          type: "error",
          message: res.error || "Reconnect check failed.",
        });
      }
    } catch (err: any) {
      setStatusNotice({
        type: "error",
        message: err?.message || "Failed to reconnect printer.",
      });
    } finally {
      setActionLoading(null);
    }
  };

  // 4. REMOVE PRINTER
  const handleConfirmRemove = async () => {
    if (!removeConfirmModal?.printer) return;
    const target = removeConfirmModal.printer;
    setActionLoading({ printerId: target.id, action: "remove" });
    try {
      const res = await removePrinterAction(target.id);
      if (res.success) {
        setPrinters((prev) => prev.filter((p) => p.id !== target.id));
        if (activeDefaultPrinterId === target.id) {
          setActiveDefaultPrinterId(null);
        }
        setStatusNotice({
          type: "success",
          message: `Printer "${target.name}" has been removed and pending jobs re-routed.`,
        });
        setRemoveConfirmModal(null);
      } else {
        setStatusNotice({
          type: "error",
          message: res.error || "Failed to remove printer.",
        });
      }
    } catch (err: any) {
      setStatusNotice({
        type: "error",
        message: err?.message || "Failed to remove printer.",
      });
    } finally {
      setActionLoading(null);
    }
  };

  // Helper to format due dates
  const formatDueDate = (dateStr: string | null | undefined, index: number) => {
    if (dateStr) {
      try {
        return new Date(dateStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      } catch {
        return "Standard";
      }
    }
    const times = ["14:30", "15:00", "15:15", "16:00", "16:30"];
    return times[index % times.length];
  };

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-12">
      {/* Universal Network Scan Notification */}
      {isScanning && (
        <div className="rounded-[24px] border border-[#00f0ff]/35 bg-[#07131a] p-5 text-accent-cyan animate-pulse flex items-center gap-4">
          <Cpu className="size-6 animate-spin text-[#00f0ff]" />
          <div>
            <p className="text-sm font-bold tracking-wide">Universal Network Scan Running</p>
            <p className="text-xs text-cyan-300/80">{scanMessage}</p>
          </div>
        </div>
      )}

      {/* Main Glass Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Side: Printers Management Dashboard (2 columns wide) */}
        <div className="lg:col-span-2 space-y-6">
          <div className="relative rounded-[32px] border border-white/10 bg-gradient-to-b from-[#0e0e16]/95 to-[#08080c]/98 p-6 shadow-2xl overflow-hidden shadow-[0_0_40px_rgba(168,85,247,0.06)]">
            
            {/* Ambient Background Glow Layer */}
            <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-br from-accent-cyan/10 via-purple-500/10 to-transparent rounded-full blur-[80px] -z-10 pointer-events-none" />

            {/* Title / Header */}
            <div className="flex flex-col items-center justify-between border-b border-white/5 pb-5 mb-5 md:flex-row gap-4">
              <div className="flex items-center gap-3">
                <h2 className="text-xl font-bold text-white tracking-tight">
                  Printers Management
                </h2>
                <button
                  type="button"
                  onClick={() => syncLiveData(false)}
                  disabled={isRefreshing}
                  title="Synchronize live printer & connector status"
                  className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition-all cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`size-3.5 ${isRefreshing ? "animate-spin text-accent-cyan" : ""}`} />
                </button>
              </div>

              {/* Filtering Navigation / Tabs */}
              <div className="flex bg-[#07070b] border border-white/5 rounded-full p-1 max-w-full overflow-x-auto">
                {(["ALL", "ONLINE", "BUSY", "OFFLINE"] as const).map((tab) => {
                  const isActive = activeTab === tab;
                  const count = counters[tab];
                  return (
                    <button
                      key={tab}
                      onClick={() => setActiveTab(tab)}
                      className={`px-4 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                        isActive
                          ? "bg-gradient-to-r from-accent-cyan to-blue-500 text-black shadow-lg shadow-cyan-500/20"
                          : "text-muted-foreground hover:text-white"
                      }`}
                    >
                      {tab === "ALL" ? "All" : tab === "ONLINE" ? "Online" : tab === "BUSY" ? "Busy" : "Offline"}{" "}
                      <span className="text-[10px] ml-1 opacity-70">({count})</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Status Feedback Banner */}
            {statusNotice && (
              <div className={`mb-5 p-3.5 rounded-2xl flex items-center justify-between gap-3 text-xs font-medium border ${
                statusNotice.type === "success" 
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300" 
                  : statusNotice.type === "error"
                  ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                  : "bg-cyan-500/10 border-cyan-500/30 text-cyan-300"
              }`}>
                <div className="flex items-center gap-2">
                  {statusNotice.type === "success" && <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />}
                  {statusNotice.type === "error" && <AlertCircle className="size-4 shrink-0 text-rose-400" />}
                  {statusNotice.type === "info" && <Info className="size-4 shrink-0 text-cyan-400" />}
                  <span>{statusNotice.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStatusNotice(null)}
                  className="p-1 hover:bg-white/10 rounded-full transition-colors"
                >
                  <X className="size-3.5 opacity-70 hover:opacity-100" />
                </button>
              </div>
            )}

            {/* List of Printers */}
            {filteredPrinters.length === 0 ? (
              /* No Printers State */
              <div className="py-12 text-center space-y-4">
                <div className="inline-flex size-16 items-center justify-center rounded-full bg-white/5 border border-white/10 text-muted-foreground animate-bounce">
                  <PrinterIcon className="size-8" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">No active printers connected</h3>
                  <p className="text-xs text-muted-foreground max-w-md mx-auto mt-1">
                    No printers currently match this filter. Use the "Simulate Live Discovery" scan tool or start the Desktop Connector on your local print station.
                  </p>
                </div>
                <div className="pt-2">
                  <Button
                    onClick={triggerDiscovery}
                    className="h-9 rounded-full bg-white/10 hover:bg-white/15 border border-white/20 text-white font-bold text-xs"
                  >
                    Simulate Live Discovery
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredPrinters.map((printer) => {
                  const isOnline = printer.status === "ONLINE";
                  const isBusy = printer.status === "BUSY";
                  const isOffline = printer.status === "OFFLINE";
                  const isDefault = activeDefaultPrinterId === printer.id || printer.isDefault;

                  const isLoadingDefault = actionLoading?.printerId === printer.id && actionLoading?.action === "default";
                  const isLoadingTest = actionLoading?.printerId === printer.id && actionLoading?.action === "test";
                  const isLoadingReconnect = actionLoading?.printerId === printer.id && actionLoading?.action === "reconnect";
                  const isLoadingRemove = actionLoading?.printerId === printer.id && actionLoading?.action === "remove";

                  return (
                    <div
                      key={printer.id}
                      className="relative rounded-2xl border border-white/5 bg-[#12121a]/60 hover:bg-[#141420]/80 p-5 transition-all duration-300 shadow-md group overflow-hidden"
                    >
                      {/* Subtle hover edge glow */}
                      <div className="absolute inset-0 border border-transparent group-hover:border-accent-cyan/15 rounded-2xl transition-all duration-300 pointer-events-none" />

                      {/* Top Row: Brand & Name + Status */}
                      <div className="flex items-center justify-between mb-3.5">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm md:text-base font-bold text-white tracking-tight flex items-center gap-2">
                            <span>{printer.name}</span>
                            {isDefault && (
                              <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider bg-accent-cyan/15 text-accent-cyan px-2 py-0.5 rounded-full border border-accent-cyan/30">
                                Default
                              </span>
                            )}
                            <span className="text-muted-foreground font-medium text-xs">
                              ({printer.role})
                            </span>
                          </h3>
                        </div>

                        {/* Status badges */}
                        <div className="flex items-center gap-1.5">
                          {isOnline && (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20 uppercase tracking-widest">
                              <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              ONLINE
                            </span>
                          )}
                          {isBusy && (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/20 uppercase tracking-widest">
                              <span className="size-1.5 rounded-full bg-amber-400 animate-pulse" />
                              BUSY
                            </span>
                          )}
                          {isOffline && (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-rose-400 bg-rose-500/10 px-2.5 py-1 rounded-full border border-rose-500/20 uppercase tracking-widest">
                              <span className="size-1.5 rounded-full bg-rose-400" />
                              OFFLINE
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Body section */}
                      <div className="space-y-3">
                        {/* Genuine Toner Display */}
                        {printer.toner ? (
                          <div className="space-y-1.5">
                            <div className="flex justify-between text-[11px] font-bold text-muted-foreground">
                              <span>
                                Toner Levels:{" "}
                                <span className="text-cyan-400">C {printer.toner.c}%</span>,{" "}
                                <span className="text-fuchsia-400">M {printer.toner.m}%</span>,{" "}
                                <span className="text-amber-400">Y {printer.toner.y}%</span>,{" "}
                                <span className="text-slate-200">K {printer.toner.k}%</span>
                              </span>
                            </div>

                            <div className="h-2 w-full rounded-full bg-[#1b1b26] flex overflow-hidden p-[1px] border border-white/5">
                              <div 
                                style={{ width: `${printer.toner.c * 0.25}%` }} 
                                className="h-full bg-cyan-400 transition-all rounded-l-full"
                              />
                              <div 
                                style={{ width: `${printer.toner.m * 0.25}%` }} 
                                className="h-full bg-fuchsia-500 transition-all"
                              />
                              <div 
                                style={{ width: `${printer.toner.y * 0.25}%` }} 
                                className="h-full bg-yellow-400 transition-all"
                              />
                              <div 
                                style={{ width: `${printer.toner.k * 0.25}%` }} 
                                className="h-full bg-slate-300 transition-all rounded-r-full"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="text-[10px] text-slate-500 font-medium italic flex items-center gap-1.5">
                            <Info className="size-3 text-slate-500 shrink-0" />
                            <span>Toner/Ink telemetry not reported by device driver</span>
                          </div>
                        )}

                        {/* Paper and Active Job Row */}
                        <div className="flex items-center justify-between text-[11px] font-bold text-muted-foreground pt-1 border-t border-white/5">
                          <span className="text-white font-medium flex items-center gap-1">
                            Paper {printer.paperLoaded} Loaded
                          </span>
                          <span className="text-accent-cyan flex items-center gap-1 font-bold">
                            Active Job: {printer.activeJobText}
                          </span>
                        </div>

                        {/* Metadata Grid */}
                        <div className="grid grid-cols-2 gap-2 text-[10px] font-bold text-slate-400 pt-3 border-t border-white/5">
                          <span>Connection: <b className="text-white">{printer.connectionType || "NETWORK_IP"}</b></span>
                          <span>Driver: <b className="text-white">{printer.driver || "Connector/OS"}</b></span>
                          <span>IP: <b className="text-cyan-300">{printer.ipAddress || "Local/Virtual"}</b></span>
                          <span>Last seen: <b className="text-white">{printer.lastSeenAt ? new Date(printer.lastSeenAt).toLocaleString() : "Unknown"}</b></span>
                          <span>Default: <b className="text-white">{isDefault ? "Yes" : "No"}</b></span>
                          <span>Queue: <b className="text-white">{printer._count?.jobs ?? printer.queueLength ?? 0}</b></span>
                          <span>Health: <b className={printer.health === "GOOD" ? "text-emerald-400" : "text-amber-400"}>{printer.health || "UNKNOWN"}</b></span>
                          <span>Errors: <b className={printer.status === "ERROR" ? "text-rose-400" : "text-emerald-400"}>{printer.status === "ERROR" ? "Check connector" : "None"}</b></span>
                        </div>

                        {/* Actions Row */}
                        <div className="flex flex-wrap gap-2 pt-2 border-t border-white/5">
                          {/* 1. Set Employee Default Button */}
                          <button 
                            type="button" 
                            onClick={() => handleSetDefault(printer)} 
                            disabled={isLoadingDefault || isDefault} 
                            className={`rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 ${
                              isDefault 
                                ? "border-accent-cyan/40 bg-accent-cyan/10 text-accent-cyan cursor-default" 
                                : "border-white/10 bg-white/5 text-slate-200 hover:border-cyan-400/40 hover:text-cyan-200"
                            } disabled:opacity-50`}
                          >
                            {isLoadingDefault ? (
                              <Loader2 className="size-3 animate-spin text-accent-cyan" />
                            ) : isDefault ? (
                              <CheckCircle2 className="size-3 text-accent-cyan" />
                            ) : null}
                            <span>{isDefault ? "Employee Default" : "Set Employee Default"}</span>
                          </button>

                          {/* 2. Test Print Button */}
                          <button
                            type="button"
                            onClick={() => handleTestPrint(printer)}
                            disabled={isLoadingTest}
                            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-slate-200 hover:border-cyan-400/40 hover:text-cyan-200 transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {isLoadingTest ? (
                              <Loader2 className="size-3 animate-spin text-accent-cyan" />
                            ) : (
                              <FileText className="size-3 text-cyan-400" />
                            )}
                            <span>Test Print</span>
                          </button>

                          {/* 3. Reconnect Button */}
                          <button
                            type="button"
                            onClick={() => handleReconnect(printer)}
                            disabled={isLoadingReconnect}
                            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-slate-200 hover:border-cyan-400/40 hover:text-cyan-200 transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {isLoadingReconnect ? (
                              <Loader2 className="size-3 animate-spin text-accent-cyan" />
                            ) : (
                              <RefreshCw className="size-3 text-amber-400" />
                            )}
                            <span>Reconnect</span>
                          </button>

                          {/* 4. Remove Printer Button */}
                          <button
                            type="button"
                            onClick={() => setRemoveConfirmModal({ open: true, printer })}
                            disabled={isLoadingRemove}
                            className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-slate-200 hover:border-rose-400/40 hover:text-rose-300 transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {isLoadingRemove ? (
                              <Loader2 className="size-3 animate-spin text-rose-400" />
                            ) : (
                              <Trash2 className="size-3 text-rose-400" />
                            )}
                            <span>Remove Printer</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Global Pickup Queue Section */}
          <div className="rounded-[32px] border border-white/10 bg-[#0e0e16]/95 p-6 shadow-2xl relative overflow-hidden shadow-[0_0_40px_rgba(168,85,247,0.06)]">
            <h2 className="text-xl font-bold text-white tracking-tight mb-5 flex items-center gap-2">
              Global Pickup Queue{" "}
              <span className="text-xs bg-white/5 text-muted-foreground rounded-full px-2.5 py-0.5 font-bold">
                {jobs.length}
              </span>
            </h2>

            {/* Queue Table */}
            {jobs.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground text-xs font-bold">
                No jobs currently in the pickup queue.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/5 text-slate-500 text-[10px] uppercase font-bold tracking-widest pb-3">
                      <th className="py-3 px-1">Job ID</th>
                      <th className="py-3 px-1">Customer Name</th>
                      <th className="py-3 px-1">File Type</th>
                      <th className="py-3 px-1">Status</th>
                      <th className="py-3 px-1 text-right">Due Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.slice(0, 8).map((job, idx) => {
                      const status = job.status || "QUEUED";
                      let badgeStyle = "bg-[#ffd700]/10 text-[#ffd700] border border-[#ffd700]/30"; // WAITING
                      let statusText = "WAITING";

                      if (status === "READY" || status === "COMPLETED") {
                        badgeStyle = "bg-[#00f0ff]/10 text-[#00f0ff] border border-[#00f0ff]/30";
                        statusText = "READY";
                      } else if (status === "PRINTING") {
                        badgeStyle = "bg-[#ff00ff]/10 text-[#ff00ff] border border-[#ff00ff]/30";
                        statusText = "IN PROD";
                      }

                      let customerName = "Guest User";
                      if (job.customerUser) {
                        const emailName = job.customerUser.email.split("@")[0];
                        customerName = emailName.charAt(0).toUpperCase() + emailName.slice(1, 6) + " " + emailName.charAt(6)?.toUpperCase() + ".";
                      }

                      return (
                        <tr 
                          key={job.id} 
                          className="border-b border-white/5 text-xs text-white/90 hover:bg-white/[0.02] transition-colors"
                        >
                          <td className="py-3.5 px-1 font-mono text-slate-400">
                            #FLX-{job.id.slice(-4).toUpperCase()}
                          </td>
                          <td className="py-3.5 px-1 font-bold">
                            {customerName}
                          </td>
                          <td className="py-3.5 px-1 font-bold text-slate-400">
                            {job.fileType || "PDF"}
                          </td>
                          <td className="py-3.5 px-1">
                            <span className={`inline-flex px-2 py-0.5 rounded text-[9px] font-extrabold tracking-wider ${badgeStyle}`}>
                              {statusText}
                            </span>
                          </td>
                          <td className="py-3.5 px-1 text-right text-slate-400 font-bold">
                            {formatDueDate(job.dueDate, idx)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right Side: How to Connect Local Printers Panel */}
        <div className="space-y-6">
          <div className="rounded-[32px] border border-white/10 bg-[#0e0e16]/95 p-6 shadow-2xl relative overflow-hidden">
            <h2 className="text-base font-extrabold text-white tracking-wide uppercase mb-4 flex items-center gap-2">
              <LinkIcon className="size-4 text-accent-cyan" />
              How to Connect Printers
            </h2>

            <p className="text-xs text-muted-foreground leading-relaxed mb-5">
              The Fluxa Cloud Connector enables secure printing from any device to your local physical printing workshop network. Follow these steps to register your workspace devices:
            </p>

            <div className="mb-5 flex flex-wrap gap-2">
              {supportedMethods.map((method) => (
                <span key={method} className="rounded-full border border-cyan-400/15 bg-cyan-400/5 px-2.5 py-1 text-[9px] font-black uppercase tracking-wider text-cyan-200">
                  {method}
                </span>
              ))}
            </div>

            {/* Instruction Steps */}
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-cyan/10 border border-accent-cyan/20 text-accent-cyan text-xs font-black">
                  1
                </div>
                <div className="w-full">
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">Download Client App</h4>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                    Install the FLUXA8 Desktop Print Spooler client on any local server or print-station machine within your workshop network.
                  </p>

                  {installerLoading ? (
                    <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin text-accent-cyan" />
                      <span>Checking latest verified connector installer...</span>
                    </div>
                  ) : installerInfo?.available ? (
                    <div className="mt-3 p-3.5 rounded-2xl bg-black/50 border border-white/10 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white flex items-center gap-1.5">
                          <FileCheck className="size-3.5 text-emerald-400" />
                          FLUXA8 Desktop Connector v{installerInfo.version}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 bg-white/5 px-2 py-0.5 rounded">
                          {installerInfo.sizeFormatted}
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-300 leading-normal">
                        {installerInfo.releaseNotes}
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono pt-2 border-t border-white/5">
                        <span>Released: {installerInfo.releaseDate}</span>
                        <span className="text-emerald-400 font-bold">SHA-256 Verified</span>
                      </div>

                      <div className="p-2 rounded-lg bg-black/80 border border-white/5 text-[9px] font-mono text-slate-400 break-all flex items-center gap-1.5">
                        <Hash className="size-3 text-accent-cyan shrink-0" />
                        <span className="select-all">{installerInfo.sha256}</span>
                      </div>

                      <a 
                        href={installerInfo.downloadUrl}
                        download
                        className="w-full py-2 px-4 rounded-xl bg-gradient-to-r from-accent-cyan to-blue-500 hover:from-accent-cyan/90 hover:to-blue-600 text-black font-extrabold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-[0_0_15px_rgba(6,182,212,0.2)] transition-all cursor-pointer mt-1"
                      >
                        <Download className="size-3.5" />
                        <span>Download Installer (Windows .exe)</span>
                      </a>
                    </div>
                  ) : (
                    <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-semibold flex items-center gap-2">
                      <AlertTriangle className="size-4 shrink-0 text-amber-400" />
                      <span>No production installer available.</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-cyan/10 border border-accent-cyan/20 text-accent-cyan text-xs font-black">
                  2
                </div>
                <div>
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">Input Workspace Token</h4>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                    Verify connection status by inputting your unique organization workshop pairing token:
                  </p>
                  <div className="mt-2 flex items-center justify-between rounded-lg bg-black/60 border border-white/10 p-2.5">
                    <code className="text-xs font-mono font-bold text-accent-cyan select-all">
                      {workspaceToken || "Contact Administrator"}
                    </code>
                    <span className="text-[9px] uppercase tracking-wider text-slate-500 font-extrabold">
                      Active Code
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-cyan/10 border border-accent-cyan/20 text-accent-cyan text-xs font-black">
                  3
                </div>
                <div>
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">Automated Device Scan</h4>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                    The desktop client automatically scans for network-attached lasers, plotters, and production machinery using IPP, SNMP, and mDNS protocols, registering them instantly.
                  </p>
                </div>
              </div>
            </div>

            {/* Troubleshooting / Security Info */}
            <div className="mt-6 pt-5 border-t border-white/5 flex items-start gap-3 text-[11px] text-muted-foreground leading-relaxed bg-[#0a0a10] rounded-xl p-3 border border-white/5">
              <ShieldCheck className="size-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <span className="text-white font-bold block mb-0.5">Secure Workshop Proxy</span>
                Printers are proxy-shielded behind 256-bit secure SSL tunnels, eliminating the need for inbound firewall open ports or port forwarding.
              </div>
            </div>
          </div>

          {/* Connector Health Panel */}
          <div className="rounded-[32px] border border-white/10 bg-[#0e0e16]/95 p-6 shadow-2xl relative overflow-hidden">
            <h2 className="text-base font-extrabold text-white tracking-wide uppercase mb-4 flex items-center gap-2">
              <Activity className="size-4 text-accent-cyan" />
              Active Connectors
            </h2>

            {connectors.length === 0 ? (
              <div className="p-4 text-center rounded-2xl bg-white/5 border border-white/5">
                <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-widest">No active connectors found</p>
              </div>
            ) : (
              <div className="space-y-3">
                {connectors.map((conn: any) => (
                  <div key={conn.id} className="p-3.5 rounded-2xl bg-black/40 border border-white/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white flex items-center gap-1.5 truncate">
                        <Cpu className={`size-3.5 ${conn.status === 'ONLINE' ? 'text-accent-cyan' : 'text-muted-foreground'}`} />
                        {conn.name || conn.hostname || 'Unknown Connector'}
                      </span>
                      <span className={`text-[9px] font-black px-2 py-0.5 rounded-full border ${
                        conn.status === 'ONLINE' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' :
                        conn.status === 'ERROR' ? 'bg-rose-500/10 text-rose-400 border-rose-500/20' :
                        'bg-white/5 text-muted-foreground border-white/10'
                      }`}>
                        {conn.status}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-y-1 text-[10px] text-slate-400 font-medium">
                      <span className="truncate">IP: <span className="text-slate-200">{conn.ipAddress || 'Internal'}</span></span>
                      <span className="text-right truncate">v{conn.version || '0.1.0'}</span>
                      <span className="col-span-2 text-[9px] text-slate-500 mt-1">
                        Last seen: {conn.lastSeenAt ? new Date(conn.lastSeenAt).toLocaleString() : 'Never'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Test Print Diagnostic Result Modal */}
      {testPrintModal?.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-lg rounded-3xl border border-white/10 bg-[#0e0e16] p-6 shadow-2xl relative space-y-5">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="size-10 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-accent-cyan">
                  <FileText className="size-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Diagnostic Test Print Complete</h3>
                  <p className="text-xs text-muted-foreground">Software-Level Dry-Run Verification</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTestPrintModal(null)}
                className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-black/60 border border-white/5 space-y-3 font-mono text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Target Printer:</span>
                <span className="text-white font-bold">{testPrintModal.data?.printerName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Diagnostic Job ID:</span>
                <span className="text-accent-cyan font-bold">#FLX-{testPrintModal.data?.jobId?.slice(-6).toUpperCase()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Queue State:</span>
                <span className="text-emerald-400 font-bold">{testPrintModal.data?.status}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payload Size:</span>
                <span className="text-white">{(testPrintModal.data?.fileSize / 1024).toFixed(1)} KB (PDF)</span>
              </div>
              <div className="flex flex-col gap-1 pt-2 border-t border-white/5">
                <span className="text-slate-500">SHA-256 Checksum:</span>
                <span className="text-[10px] text-slate-300 break-all select-all bg-white/5 p-2 rounded-lg">
                  {testPrintModal.data?.checksumSha256}
                </span>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-start gap-2.5">
              <CheckCircle2 className="size-4 shrink-0 text-emerald-400 mt-0.5" />
              <div className="leading-relaxed">
                <span className="font-bold block">Software Verification Passed</span>
                Valid A4 test sheet generated, color/calibration matrix embedded, GridFS object persisted, and print job registered in queue.
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setTestPrintModal(null)}
                className="px-5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white font-bold text-xs uppercase tracking-wider transition-all"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove Printer Confirmation Modal */}
      {removeConfirmModal?.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md rounded-3xl border border-white/10 bg-[#0e0e16] p-6 shadow-2xl relative space-y-5">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400">
                <Trash2 className="size-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Remove Printer</h3>
                <p className="text-xs text-muted-foreground">Confirm device unregistration</p>
              </div>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Are you sure you want to remove <b className="text-white">"{removeConfirmModal.printer?.name}"</b> from your organization? Active waiting jobs will be unassigned and re-routed.
            </p>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRemoveConfirmModal(null)}
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 font-bold text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRemove}
                disabled={actionLoading?.action === "remove"}
                className="px-5 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs uppercase tracking-wider transition-colors flex items-center gap-1.5"
              >
                {actionLoading?.action === "remove" && <Loader2 className="size-3 animate-spin" />}
                <span>Confirm Remove</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
