export interface ElectronAPI {
  getState: () => Promise<any>;
  addPrinter: (name: string) => Promise<any[]>;
  getSystemPrinters: () => Promise<any[]>;
  updatePrinter: (id: string, updates: any) => Promise<any[]>;
  submitJob: (job: any) => Promise<{ jobs: any[]; analytics: any }>;
  getDiagnostics: () => Promise<any>;
  clearLogs: () => Promise<any[]>;
  triggerUpdate: () => Promise<boolean>;
  getWorkspaceConfig: () => Promise<any>;
  pairWorkspace: (config: { token: string; backendUrl?: string }) => Promise<any>;
  unpairWorkspace: () => Promise<any>;
  runDeviceScan: () => Promise<any>;
  onSyncState: (callback: (state: any) => void) => () => void;
  onUpdater: (callback: (status: string) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
