# FLUXA Android Connector

Production-grade, standalone native Android Connector application for the **FLUXA Cloud Print System**.

---

## 📌 What is the FLUXA Android Connector?

The **FLUXA Android Connector** is an Android-native device management and printing bridge. It connects Android-based POS terminals, tablets, and kiosks directly to FLUXA Cloud to poll, claim, download, verify, spool, and physically print jobs on local hardware.

### Relationship to the Windows Connector
* **Strict Independence**: The Android Connector is completely separate from the Windows Electron desktop connector (`desktop-client/`).
* **Zero Shared Code**: The Android Connector has its own dependencies, Kotlin codebase, Gradle build system, and CI pipeline (`.github/workflows/build-android-connector.yml`).
* **Shared Cloud Contract**: Both connectors interact with the same FLUXA Cloud REST API (`/api/v1/connector/*`), respecting the same atomic claim lease rules, authentication headers (`x-api-key`), and multi-tenant isolation.

---

## 🏛 Architecture

```
android-connector/app/src/main/java/com/fluxa/connector/
├── FluxaApp.kt                          # Application singleton & dependency wiring
├── data/
│   ├── api/
│   │   ├── FluxaConnectorApi.kt         # Retrofit interface for FLUXA Cloud
│   │   ├── AuthInterceptor.kt           # OkHttp x-api-key header & User-Agent injection
│   │   ├── ApiClientFactory.kt          # Dynamic client & downloader factory
│   │   └── model/
│   │       ├── ApiRequests.kt           # Request DTOs (Heartbeat, Claim, Status, Register)
│   │       └── ApiResponses.kt          # Response DTOs (Verify, Heartbeat, Jobs, Files)
│   ├── download/
│   │   └── FileDownloader.kt            # Streaming OkHttp binary downloader with live SHA-256 calculation
│   ├── spool/
│   │   └── LocalSpoolStorage.kt         # Isolated disk spool (cacheDir/spool) with atomic rename
│   ├── printer/
│   │   ├── CompositePrinterEngine.kt    # Multi-protocol execution router
│   │   ├── AndroidPrinterDiscoveryRepository.kt # Hardware discovery across transports
│   │   └── transport/
│   │       ├── AndroidPrintFrameworkTransport.kt # Native PrintDocumentAdapter & PrintManager
│   │       ├── RawTcpPrinterTransport.kt         # Port 9100 RAW socket streaming
│   │       ├── IppPrinterTransport.kt            # IPP / HTTP Port 631 transport
│   │       ├── UsbOtgPrinterTransport.kt         # USB OTG Class 7 bulk transfer driver
│   │       └── BluetoothSppPrinterTransport.kt   # Bluetooth RFCOMM SPP socket driver
│   ├── storage/
│   │   └── SecureStorage.kt             # Hardware-backed Android Keystore (EncryptedSharedPreferences)
│   ├── mock/
│   │   └── MockDataProvider.kt          # Isolated mock data fixtures (offline preview)
│   └── repository/
│       ├── NetworkConnectorRepository.kt# Production repository with claim, download, spool & print pipeline
│       └── MockConnectorRepository.kt   # Preview & offline repository
├── domain/
│   ├── model/
│   │   └── ConnectorModels.kt           # Immutable domain models (JobState, PrintJobItem, Telemetry)
│   ├── repository/
│   │   └── ConnectorRepository.kt       # Domain repository interface contract
│   ├── printer/
│   │   └── PrinterDomain.kt             # PrinterEngine, PrinterCapabilities, PrintConfig, PrintResult
│   └── spool/
│       └── SpoolStorage.kt              # Spool management abstraction
├── service/
│   ├── ConnectorForegroundService.kt    # 24/7 background daemon (Periodic sync & Wakelock)
│   └── BootReceiver.kt                  # Boot-complete receiver to restart daemon on reboot
└── ui/
    ├── MainActivity.kt                  # Entry activity & AnimatedContent navigation
    ├── ConnectorViewModel.kt            # StateFlow viewmodel & UI intent handler
    ├── theme/                           # FLUXA Apple-inspired dark design system (Color, Type, Shape, Spacing, Theme)
    ├── components/                      # Reusable glassmorphic & accessible UI components
    └── screens/
        ├── PairingScreen.kt             # Terminal pairing & token setup
        ├── DashboardScreen.kt           # High-level calm overview & live telemetry
        ├── JobsScreen.kt                # Queue management with status filters
        ├── PrintersScreen.kt            # Multi-protocol hardware management & test prints
        ├── DiagnosticsScreen.kt         # Live structured log terminal & telemetry gauges
        └── SettingsScreen.kt            # Daemon switches, cache management & unpairing
```

---

## ⚡ Complete End-to-End Pipeline (Phases 1–4)

```
FLUXA Cloud
    │
    ▼ (GET /jobs or POST /heartbeat)
Pending Job Discovered (QUEUED)
    │
    ▼ (POST /api/v1/connector/jobs/{id}/claim)
Atomic Claim Lock (CLAIMED)
    │
    ▼ (OkHttp ResponseBody.byteStream() -> cacheDir/spool/FLUXA_JOB_<id>.tmp)
Streaming Binary Download (DOWNLOADING)
    │
    ▼ (MessageDigest SHA-256 computed on the fly)
Checksum Verification (VERIFYING)
    │
    ▼ (Atomic rename: .tmp -> FLUXA_JOB_<id>.pdf)
Spool File Staged (Local Spool)
    │
    ▼ (POST /api/v1/connector/jobs/{id}/status -> "PROCESSING")
Cloud Status Reported (READY)
    │
    ▼ (Target Printer Selection -> CompositePrinterEngine)
Physical Printer Transport Execution (PRINTING)
    ├─► Android Print Framework (PrintDocumentAdapter)
    ├─► Network IP (Port 9100 RAW socket)
    ├─► IPP (Port 631)
    ├─► USB OTG (Class 7 bulk transfer)
    └─► Bluetooth SPP (RFCOMM socket)
    │
    ▼ (Physical pages printed)
Cloud Status Reported (COMPLETED)
```

---

## 🔒 Security & Privacy

1. **Hardware-Backed Keystore Storage**: Workspace tokens, organization IDs, and connector IDs are stored in Android Keystore via `EncryptedSharedPreferences` with AES-256-GCM encryption.
2. **Private App Storage Only**: Downloaded binary PDFs are stored strictly in private `cacheDir/spool/` and never exposed to shared/external storage.
3. **Dynamic Header Injection**: The `AuthInterceptor` attaches the `x-api-key` header to all outgoing requests without persisting plain credentials in memory.
4. **Transport Security**: Cleartext network traffic is disabled (`usesCleartextTraffic="false"`). All endpoints communicate via TLS 1.3.

---

## 🚀 How to Build Locally

### Prerequisites
* JDK 17+ (e.g., Eclipse Temurin 17 or OpenJDK 17)
* Android SDK Platform 34 (Android 14)
* Android Build Tools 34.0.0+

### Build Commands
```bash
# Navigate to the Android project root
cd android-connector

# Make wrapper executable (Unix/macOS/Linux)
chmod +x gradlew

# Run unit tests
./gradlew testDebugUnitTest

# Build installable Debug APK
./gradlew assembleDebug
```

---

## ⚙️ GitHub Actions APK Workflow

* **Workflow File**: `.github/workflows/build-android-connector.yml`
* **Artifact Output**: The workflow automatically compiles and uploads the installable debug APK as a build artifact named:
  ```
  FLUXA-Android-Connector-debug
  ```
