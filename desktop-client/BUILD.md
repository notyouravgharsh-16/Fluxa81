# FLUXA Desktop Connector Build Documentation

This document provides step-by-step instructions for building the FLUXA Desktop Connector on Windows machines and via GitHub Actions.

## Requirements

### Local Windows Build Machine
- **Operating System**: Windows 10 or 11 (64-bit)
- **Node.js**: v20.x or v22.x (LTS recommended)
- **Package Manager**: npm (v10.x+)
- **Build Tools**:
  - `git`
  - Windows Build Tools (for any potential native code rebuilds, optional but recommended):
    ```powershell
    npm install --global windows-build-tools
    ```

---

## Local Windows Build Steps

Follow these steps on your Windows machine:

1. **Clone the Repository**:
   ```bash
   git clone <repository-url>
   cd fluxa/desktop-client
   ```

2. **Install Dependencies**:
   ```bash
   npm install
   ```

3. **Compile and Build Installer**:
   Run the production build script:
   ```bash
   npm run build
   ```
   This script executes:
   - `tsc` (Compiles TypeScript main and preload files to CommonJS under `dist-electron/`)
   - `vite build` (Compiles the React frontend files under `dist/renderer/`)
   - `electron-builder` (Packages the main process and renderer assets into a secure NSIS installer)

4. **Retrieve Output**:
   The built installer will be generated in:
   `desktop-client/dist-app/FLUXA-Desktop-Connector-Setup-1.0.0.exe`

---

## GitHub Actions Automated Build Setup

You can fully automate the compilation and packaging using GitHub Actions. Add the following workflow file to your repository at `.github/workflows/build-desktop-client.yml`:

```yaml
name: Build FLUXA Desktop Connector

on:
  push:
    branches: [ main, release/* ]
  pull_request:
    branches: [ main ]

jobs:
  build-windows:
    runs-on: windows-latest

    steps:
      - name: Checkout Repository
        uses: actions/checkout@v4

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: 'npm'
          cache-dependency-path: desktop-client/package.json

      - name: Install Desktop Client Dependencies
        run: |
          cd desktop-client
          npm install

      - name: Run Build and Package
        run: |
          cd desktop-client
          npm run build

      - name: Upload Installer Artifact
        uses: actions/upload-artifact@v4
        with:
          name: FLUXA-Desktop-Connector-Setup
          path: desktop-client/dist-app/FLUXA-Desktop-Connector-Setup-1.0.0.exe
          if-no-files-found: error
```

---

## Production Security Specs

The installer utilizes a highly secure production-ready setup:
- **AES-256-GCM Secure Store**: Handled natively by the `electron-store` encryption backend.
- **IPC Isolation**: Renderer cannot directly access Node.js or Electron internals. Interaction is strictly restricted via the `contextBridge` at `preload.js` under the secure `window.electronAPI` namespace.
- **Auto-updater**: Uses the industry-standard `electron-updater` module which checks for releases and downloads updates securely.

---

## Troubleshooting

### Issue: "Blank Screen" in Production
- **Cause**: Path mismatch when loading the main HTML file.
- **Resolution**: This has been resolved. In production, Electron will now correctly load the local file `dist/renderer/index.html` relatively using `path.join(__dirname, '../dist/renderer/index.html')`. In development, it automatically falls back to Vite's local dev server (defaulting to `http://localhost:5173` or set via `VITE_DEV_SERVER_URL`).

### Issue: TypeScript Errors "Property 'electronAPI' does not exist on type 'Window'"
- **Cause**: Lack of type definitions for the custom context bridge on the global `Window` object.
- **Resolution**: Fully resolved. A dedicated global declarations file has been added to `/desktop-client/src/electron.d.ts` which is fully included in `/desktop-client/tsconfig.json`.

### Issue: "Cannot find module 'electron'"
- **Cause**: Standard TypeScript falling back to legacy module resolution rules that ignore subfolders.
- **Resolution**: Fully resolved. `"moduleResolution": "node"` was configured inside `/desktop-client/tsconfig.json` to properly scan local package node modules.
