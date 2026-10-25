
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  getState: () => ipcRenderer.invoke('get-state'),
  addPrinter: (name: string) => ipcRenderer.invoke('add-printer', name),
  getSystemPrinters: () => ipcRenderer.invoke('get-system-printers'),
  updatePrinter: (id: string, updates: any) => ipcRenderer.invoke('update-printer', id, updates),
  submitJob: (job: any) => ipcRenderer.invoke('submit-job', job),
  getDiagnostics: () => ipcRenderer.invoke('get-diagnostics'),
  clearLogs: () => ipcRenderer.invoke('clear-logs'),
  triggerUpdate: () => ipcRenderer.invoke('trigger-update'),
  
  // New Workspace Pairing APIs
  getWorkspaceConfig: () => ipcRenderer.invoke('get-workspace-config'),
  pairWorkspace: (config: { token: string; backendUrl?: string }) => ipcRenderer.invoke('pair-workspace', config),
  unpairWorkspace: () => ipcRenderer.invoke('unpair-workspace'),
  runDeviceScan: () => ipcRenderer.invoke('run-device-scan'),

  onSyncState: (cb: (state: any) => void) => {
    const subscription = (event: any, state: any) => cb(state);
    ipcRenderer.on('sync-state', subscription);
    return () => {
      ipcRenderer.removeListener('sync-state', subscription);
    };
  },
  onUpdater: (cb: (msg: string) => void) => {
    const subscription = (event: any, msg: string) => cb(msg);
    ipcRenderer.on('updater', subscription);
    return () => {
      ipcRenderer.removeListener('updater', subscription);
    };
  }
});

