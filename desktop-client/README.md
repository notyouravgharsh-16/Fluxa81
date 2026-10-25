# FLUXA Desktop Connector (Phase 2 - Cloud Integration)

Production-ready Electron desktop client and print spooler daemon for FLUXA Cloud. 
This application bridges local printers (USB, Network, Wi-Fi) with the FLUXA Cloud platform securely.

## Phase 2 Features
- **Cloud Device Registration**: Authenticates via AES-256 Workspace tokens and registers the Windows machine (MAC Address, OS, Hostname) to the cloud.
- **Real-Time Print Queue**: Continuously polls FLUXA's `/api/v1/connector/heartbeat` API for pending jobs.
- **Secure File Download**: Downloads print payloads natively, buffers them securely, and auto-purges after dispatch.
- **Native Print Engine**: Integrates `pdf-to-printer` for zero-friction routing to the Windows Print Spooler.
- **Live Status Sync**: Bidirectional sync pushes `COMPLETED` and `FAILED` states back to the cloud.
- **Auto-Recovery**: Recovers from network drops and queues jobs automatically.

## Build Instructions (For Windows Environments)

Because this repository is hosted on a cloud Linux container without `wine` or Windows SDK tools installed, you **cannot** execute `electron-builder --win` directly in the cloud container to generate the final `.exe`.

You must clone this repository to a local Windows machine (or a CI runner with Windows build tools) to generate the installer.

1. Navigate to the desktop client directory:
   ```bash
   cd desktop-client
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start development mode:
   ```bash
   npm run dev
   ```
4. Build the Windows installer executable (`.exe`):
   ```bash
   npm run build
   ```
   The generated installer will be placed at `desktop-client/dist/Fluxa Desktop Connector Setup 1.5.0.exe`.

## Architecture Note
- The UI is built using React 18 and Tailwind CSS 3 via Vite.
- Cross-origin polling is secured using `x-api-key` headers validated against organizational API keys.
