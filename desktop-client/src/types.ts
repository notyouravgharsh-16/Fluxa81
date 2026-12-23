export type CanonicalPrinterStatus =
  | 'ONLINE'
  | 'OFFLINE'
  | 'BUSY'
  | 'PAUSED'
  | 'ERROR'
  | 'MAINTENANCE';

export type CanonicalJobStatus =
  | 'CLAIMED'
  | 'PROCESSING'
  | 'PRINT_SUBMITTED'
  | 'PRINTING'
  | 'COMPLETED'
  | 'FAILED';

export type CanonicalErrorStage =
  | 'CLAIM'
  | 'DOWNLOAD'
  | 'VERIFY'
  | 'NORMALIZE'
  | 'DISCOVERY'
  | 'SUBMIT'
  | 'MONITOR'
  | 'REPORT';

export type CompletionConfidence =
  | 'VERIFIED_HARDWARE'
  | 'UNCONFIRMED_TRANSPORT'
  | 'AMBIGUOUS_AFTER_SUBMIT';

export interface Printer {
  /** Logical FLUXA printer ID (cloud CUID or generated stable local ID). */
  id: string;
  /** Mutable display / friendly name shown in UI. */
  name: string;
  /** Immutable OS-defined Windows printer queue name used for spooler commands. */
  systemName: string;
  /** Stable hardware/queue identity decoupled from display name (e.g. port+driver or systemName). */
  hardwareKey: string;
  status: CanonicalPrinterStatus;
  priority: number;
  supportsColor: boolean;
  supportedSizes: string[];
  duplexMode?: string;
  speedMsPerPage: number;
  enabled: boolean;
  health: number;
  macAddress?: string;
  ipAddress?: string;
  connectionType?: 'USB' | 'WIFI' | 'ETHERNET' | 'BLUETOOTH' | 'IPP' | 'NETWORK_IP' | 'CLOUD';
  brand?: string;
  model?: string;
  driverName?: string;
  portName?: string;
  isDefault?: boolean;
  shared?: boolean;
  printerType?: string;
  rawStatus?: number | string;
}

export interface JobFileDescriptor {
  id: string;
  fileIndex: number;
  fileName: string;
  fileSize?: number;
  mimeType: string;
  checksumSha256?: string;
  url?: string;
}

export interface Job {
  id: string;
  title: string;
  status: string;
  timestamp: string;
  overridePrinterId?: string;
  requiresColor?: boolean;
  paperSize: string;
  orientation?: 'PORTRAIT' | 'LANDSCAPE' | 'AUTO';
  pageRange?: string;
  printerId?: string;
  printerSystemName?: string;
  revenue?: number;
  pages?: number;
  mimeType?: string;
  documentUrl?: string;
  copies?: number;
  duplex?: boolean;
  expectedSize?: number;
  checksumSha256?: string;
  files?: JobFileDescriptor[];
  printAttemptId?: string;
  spoolerJobId?: string;
  errorCode?: string;
  errorMessage?: string;
  needsReconciliation?: boolean;
  updatedAt?: string;
}

export interface LogEntry {
  id: string;
  time: string;
  message: string;
  type: string;
  component?: string;
  status?: string;
  details?: Record<string, unknown>;
}

export interface Analytics {
  totalPrints: number;
  revenue: number;
  color: number;
  bw: number;
  pages: number;
  totalTime: number;
}

export interface ConnectorStore {
  printers: Printer[];
  jobs: Job[];
  analytics: Analytics;
  logs: LogEntry[];
  workspaceToken: string;
  organizationName: string;
  organizationId: string;
  connectorId: string;
  connectorStatus: string;
  lastSync: string;
  backendUrl: string;
}

export interface SystemPrinterInfo {
  name: string;
  displayName?: string;
  description?: string;
  status?: number | string;
  isDefault?: boolean;
  options?: Record<string, unknown>;
  driverName?: string;
  portName?: string;
  shared?: boolean;
  printerType?: string;
  supportsColor?: boolean;
  duplexMode?: string;
  supportedSizes?: string[];
  rawStatus?: number | string;
}
