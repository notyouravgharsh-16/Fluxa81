import { spawn } from 'child_process';
import { encodePsCommand, escapePsSingleQuote } from './security';
import type { CanonicalPrinterStatus, Printer, SystemPrinterInfo } from './types';

export interface WindowsPrinterRaw {
  Name?: string;
  DriverName?: string;
  PortName?: string;
  PrinterStatus?: number | string;
  Shared?: boolean;
  Type?: number | string;
  Default?: boolean;
  Comment?: string;
  Location?: string;
  WorkOffline?: boolean;
  Color?: boolean;
  DuplexingMode?: string;
  PaperSize?: string;
}

const KNOWN_BRANDS: Array<[string, string]> = [
  ['hp', 'HP'],
  ['hewlett', 'HP'],
  ['laserjet', 'HP'],
  ['deskjet', 'HP'],
  ['officejet', 'HP'],
  ['canon', 'Canon'],
  ['pixma', 'Canon'],
  ['imagerunner', 'Canon'],
  ['brother', 'Brother'],
  ['epson', 'Epson'],
  ['xerox', 'Xerox'],
  ['pantum', 'Pantum'],
  ['samsung', 'Samsung'],
  ['kyocera', 'Kyocera'],
  ['ricoh', 'Ricoh'],
  ['zebra', 'Zebra'],
  ['bixolon', 'Bixolon'],
  ['star', 'Star'],
];

export function detectPrinterBrand(name?: string, driverName?: string): string {
  const hay = `${name || ''} ${driverName || ''}`.toLowerCase();
  for (const [needle, brand] of KNOWN_BRANDS) {
    if (hay.includes(needle)) return brand;
  }
  return 'System';
}

export function inferConnectionType(portName?: string): Printer['connectionType'] {
  const port = (portName || '').toUpperCase();
  if (port.startsWith('USB')) return 'USB';
  if (port.startsWith('BTH') || port.includes('BLUETOOTH')) return 'BLUETOOTH';
  if (port.startsWith('IP_') || port.startsWith('TCP') || port.includes('RAW') || /^\d+\.\d+\.\d+\.\d+/.test(port)) {
    return 'NETWORK_IP';
  }
  if (port.startsWith('WSD') || port.startsWith('HTTP') || port.includes('IPP')) return 'IPP';
  if (port.startsWith('PORTPROMPT') || port.startsWith('FILE:') || port.startsWith('NUL')) return 'CLOUD';
  return 'USB';
}

/**
 * Maps Windows Get-Printer PrinterStatus (MSFT_Printer enum values / strings)
 * AND Electron Chromium printer status codes into canonical FLUXA PrinterStatus.
 */
export function mapWindowsPrinterStatus(
  status: number | string | undefined,
  workOffline?: boolean
): CanonicalPrinterStatus {
  if (workOffline === true) return 'OFFLINE';
  if (status === undefined || status === null) return 'ONLINE';

  if (typeof status === 'string') {
    const s = status.trim().toLowerCase();
    if (!s || s === 'normal' || s === 'ready' || s === 'idle' || s === '0') return 'ONLINE';
    if (s.includes('offline') || s.includes('power') || s.includes('unavailable')) return 'OFFLINE';
    if (s.includes('pause') || s.includes('stopped')) return 'PAUSED';
    if (s.includes('busy') || s.includes('printing') || s.includes('processing') || s.includes('warm') || s.includes('ioactive')) {
      return 'BUSY';
    }
    if (s.includes('toner') || s.includes('maintenance') || s.includes('bin') || s.includes('manual')) {
      return 'MAINTENANCE';
    }
    if (
      s.includes('error') ||
      s.includes('jam') ||
      s.includes('paperout') ||
      s.includes('paper out') ||
      s.includes('door') ||
      s.includes('intervention')
    ) {
      return 'ERROR';
    }
    const asNum = Number(s);
    if (Number.isFinite(asNum)) return mapWindowsPrinterStatus(asNum, workOffline);
    return 'ONLINE';
  }

  // PowerShell Get-Printer / MSFT_Printer PrinterStatus enum:
  // 0 Normal, 1 Paused, 2 Error, 3 PendingDeletion, 4 PaperJam, 5 PaperOut,
  // 6 ManualFeed, 7 PaperProblem, 8 Offline, 9 IOActive, 10 Busy, 11 Printing,
  // 12 OutputBinFull, 13 NotAvailable, 14 Waiting, 15 Processing, 16 Initializing,
  // 17 WarmingUp, 18 TonerLow, 19 NoToner, 20 PagePunt, 21 UserInterventionRequired,
  // 22 OutOfMemory, 23 DoorOpen, 24 ServerUnknown, 25 PowerSave
  switch (status) {
    case 0:
    case 14:
      return 'ONLINE';
    case 1:
      return 'PAUSED';
    case 2:
    case 3:
    case 4:
    case 5:
    case 7:
    case 19:
    case 20:
    case 21:
    case 22:
    case 23:
      return 'ERROR';
    case 8:
    case 13:
    case 24:
    case 25:
      return 'OFFLINE';
    case 9:
    case 10:
    case 11:
    case 15:
    case 16:
    case 17:
      return 'BUSY';
    case 6:
    case 12:
    case 18:
      return 'MAINTENANCE';
    default:
      return 'ONLINE';
  }
}

export function buildStableHardwareKey(info: SystemPrinterInfo): string {
  const sys = (info.name || '').trim();
  const port = (info.portName || '').trim();
  const driver = (info.driverName || '').trim();
  // Prefer immutable queue + port + driver identity over mutable friendly display labels
  const ipMatch = port.match(/(\d{1,3}(?:\.\d{1,3}){3})/);
  if (ipMatch) {
    return `win_ip_${ipMatch[1]}_${sys}`.toLowerCase();
  }
  if (port) {
    return `win_${port}_${sys}`.replace(/\s+/g, '_').toLowerCase();
  }
  if (driver) {
    return `win_${sys}_${driver}`.replace(/\s+/g, '_').toLowerCase();
  }
  return `win_${sys}`.replace(/\s+/g, '_').toLowerCase();
}

export function isVirtualNonPhysicalPrinter(info: SystemPrinterInfo): boolean {
  const name = (info.name || '').toLowerCase();
  const port = (info.portName || '').toLowerCase();
  return (
    name.includes('microsoft print to pdf') ||
    name.includes('microsoft xps document writer') ||
    name.includes('onenote') ||
    name.includes('send to onenote') ||
    name === 'fax' ||
    port.startsWith('shrpub')
  );
}

export function parseWindowsPrintersJsonStrict(rawJson: string): SystemPrinterInfo[] {
  const trimmed = rawJson.trim();
  if (!trimmed) return [];

  const parsed: unknown = JSON.parse(trimmed);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const results: SystemPrinterInfo[] = [];

  for (const item of list as WindowsPrinterRaw[]) {
    if (!item || typeof item.Name !== 'string' || !item.Name.trim()) continue;
    const rawSizes = item.PaperSize ? [String(item.PaperSize).trim()] : [];
    const supportedSizes = rawSizes.length > 0 ? Array.from(new Set([...rawSizes, 'A4', 'Letter'])) : ['A4', 'Letter'];

    results.push({
      name: item.Name.trim(),
      displayName: item.Name.trim(),
      description: item.Comment || item.Location || undefined,
      driverName: item.DriverName?.trim() || undefined,
      portName: item.PortName?.trim() || undefined,
      shared: Boolean(item.Shared),
      isDefault: Boolean(item.Default),
      printerType: item.Type !== undefined ? String(item.Type) : undefined,
      rawStatus: item.WorkOffline ? 'Offline' : item.PrinterStatus,
      status: mapWindowsPrinterStatus(item.PrinterStatus, item.WorkOffline),
      supportsColor: typeof item.Color === 'boolean' ? item.Color : undefined,
      duplexMode: item.DuplexingMode?.trim() || undefined,
      supportedSizes,
    });
  }

  return results;
}

export function parseWindowsPrintersJson(rawJson: string): SystemPrinterInfo[] {
  try {
    return parseWindowsPrintersJsonStrict(rawJson);
  } catch (err: any) {
    console.warn('[printer-discovery] Failed to parse PowerShell printer JSON:', err?.message || err);
    throw new Error(`MALFORMED_PRINTER_JSON: ${err?.message || String(err)}`);
  }
}

export function stripPowerShellClixml(text: string): string {
  if (!text) return '';
  return text
    .replace(/#< CLIXML[\s\S]*?<\/Objs>/gi, '')
    .trim();
}

export function buildGetPrinterPowerShellScript(): string {
  return `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$printers = @(Get-Printer | ForEach-Object {
  $p = $_
  $cfg = $null
  try { $cfg = Get-PrintConfiguration -PrinterName $p.Name -ErrorAction SilentlyContinue } catch {}
  $cim = $null
  $escapedName = $p.Name -replace "'", "''"
  try { $cim = Get-CimInstance -ClassName Win32_Printer -Filter ("Name='" + $escapedName + "'") -ErrorAction SilentlyContinue | Select-Object -First 1 } catch {}
  $isDefault = $false
  if ($cim) { $isDefault = [bool]$cim.Default }
  $workOffline = $false
  if ($cim) { $workOffline = [bool]$cim.WorkOffline }
  $supportsColor = $null
  if ($cfg -and $null -ne $cfg.Color) { $supportsColor = [bool]$cfg.Color }
  $duplexMode = $null
  if ($cfg -and $cfg.DuplexingMode) { $duplexMode = [string]$cfg.DuplexingMode }
  $paperSize = $null
  if ($cfg -and $cfg.PaperSize) { $paperSize = [string]$cfg.PaperSize }
  [PSCustomObject]@{
    Name = $p.Name
    DriverName = $p.DriverName
    PortName = $p.PortName
    PrinterStatus = [int]$p.PrinterStatus
    Shared = [bool]$p.Shared
    Type = [string]$p.Type
    Default = $isDefault
    Comment = $p.Comment
    Location = $p.Location
    WorkOffline = $workOffline
    Color = $supportsColor
    DuplexingMode = $duplexMode
    PaperSize = $paperSize
  }
})
$printers | ConvertTo-Json -Depth 3 -Compress
`;
}

export async function queryWindowsPrintersViaPowerShell(timeoutMs = 10000): Promise<{
  ok: boolean;
  printers: SystemPrinterInfo[];
  error?: string;
}> {
  if (process.platform !== 'win32') {
    return { ok: false, printers: [], error: 'Not running on Windows.' };
  }

  const script = buildGetPrinterPowerShellScript();

  const encoded = encodePsCommand(script);
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encoded,
    ]);

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      resolve({ ok: false, printers: [], error: 'PowerShell Get-Printer timed out.' });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, printers: [], error: err.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const cleanStderr = stripPowerShellClixml(stderr);
      if (code !== 0 && !stdout.trim()) {
        resolve({ ok: false, printers: [], error: cleanStderr || `PowerShell exited with code ${code}` });
        return;
      }
      if (!stdout.trim()) {
        resolve({
          ok: code === 0,
          printers: [],
          error: code === 0 ? undefined : (cleanStderr || `PowerShell exited with code ${code}`),
        });
        return;
      }
      try {
        resolve({ ok: true, printers: parseWindowsPrintersJsonStrict(stdout) });
      } catch (err: any) {
        const snippet = stdout.replace(/\s+/g, ' ').trim().slice(0, 200);
        resolve({
          ok: false,
          printers: [],
          error: `Malformed Get-Printer JSON: ${err?.message || String(err)} (stdout: ${snippet}${cleanStderr ? `; stderr: ${cleanStderr.slice(0, 200)}` : ''})`,
        });
      }
    });
  });
}

export async function queryPrinterSupportedPaperSizes(
  printerSystemName: string,
  timeoutMs = 8000
): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const escaped = escapePsSingleQuote(printerSystemName);
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$w = Get-CimInstance -ClassName Win32_Printer -Filter "Name='${escaped}'"
if ($w -and $w.PrinterPaperNames) {
  $w.PrinterPaperNames | ConvertTo-Json -Compress
}
`;
  const encoded = encodePsCommand(script);
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encoded,
    ]);
    let stdout = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      resolve([]);
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); resolve([]); });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const trimmed = stdout.trim();
        if (!trimmed) return resolve([]);
        const parsed = JSON.parse(trimmed);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        resolve(list.filter((v): v is string => typeof v === 'string' && v.trim().length > 0));
      } catch {
        resolve([]);
      }
    });
  });
}

export function mergeSystemPrinterLists(
  electronPrinters: SystemPrinterInfo[],
  psPrinters: SystemPrinterInfo[]
): SystemPrinterInfo[] {
  const bySystemName = new Map<string, SystemPrinterInfo>();

  for (const ep of electronPrinters) {
    if (!ep?.name) continue;
    bySystemName.set(ep.name, {
      ...ep,
      status: mapWindowsPrinterStatus(ep.rawStatus ?? ep.status),
      supportedSizes: ep.supportedSizes?.length ? ep.supportedSizes : ['A4', 'Letter'],
    });
  }

  for (const psp of psPrinters) {
    if (!psp?.name) continue;
    const existing = bySystemName.get(psp.name);
    if (!existing) {
      bySystemName.set(psp.name, psp);
    } else {
      bySystemName.set(psp.name, {
        ...existing,
        ...psp,
        displayName: existing.displayName || psp.displayName || psp.name,
        description: psp.description || existing.description,
        isDefault: Boolean(psp.isDefault || existing.isDefault),
        supportsColor: psp.supportsColor ?? existing.supportsColor,
        duplexMode: psp.duplexMode ?? existing.duplexMode,
        supportedSizes: psp.supportedSizes?.length ? psp.supportedSizes : existing.supportedSizes,
        status: psp.status ?? existing.status,
      });
    }
  }

  return Array.from(bySystemName.values());
}

export function toLogicalPrinter(
  info: SystemPrinterInfo,
  cloudPrinterId: string,
  existing?: Printer
): Printer {
  const hardwareKey = existing?.hardwareKey || buildStableHardwareKey(info);
  const ipMatch = (info.portName || '').match(/(\d{1,3}(?:\.\d{1,3}){3})/);
  return {
    id: existing?.id || cloudPrinterId,
    name: info.displayName || existing?.name || info.name,
    systemName: info.name,
    hardwareKey,
    status: mapWindowsPrinterStatus(info.rawStatus ?? info.status),
    priority: existing?.priority ?? 5,
    supportsColor: info.supportsColor ?? existing?.supportsColor ?? true,
    supportedSizes: info.supportedSizes?.length
      ? info.supportedSizes
      : existing?.supportedSizes?.length
        ? existing.supportedSizes
        : ['A4', 'Letter'],
    duplexMode: info.duplexMode ?? existing?.duplexMode,
    speedMsPerPage: existing?.speedMsPerPage ?? 1500,
    enabled: existing?.enabled ?? true,
    health: existing?.health ?? 100,
    macAddress: existing?.macAddress || hardwareKey,
    ipAddress: ipMatch ? ipMatch[1] : existing?.ipAddress || 'local',
    connectionType: inferConnectionType(info.portName),
    brand: detectPrinterBrand(info.name, info.driverName),
    model: info.driverName || info.name,
    driverName: info.driverName,
    portName: info.portName,
    isDefault: Boolean(info.isDefault),
    shared: Boolean(info.shared),
    printerType: info.printerType,
    rawStatus: info.rawStatus,
  };
}
