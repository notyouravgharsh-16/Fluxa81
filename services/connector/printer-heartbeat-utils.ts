const SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";
const MAJOR_IMAGING = 0x0600;
const MAJOR_AUDIO_VIDEO = 0x0400;
const MAJOR_PHONE = 0x0200;
const MAJOR_WEARABLE = 0x0700;
const MAJOR_COMPUTER = 0x0100;
const MAJOR_HEALTH = 0x0900;
const MAJOR_TOY = 0x0800;

const REJECTED_BT_MAJOR_CLASSES = new Set<number>([
  MAJOR_AUDIO_VIDEO,
  MAJOR_PHONE,
  MAJOR_WEARABLE,
  MAJOR_COMPUTER,
  MAJOR_HEALTH,
  MAJOR_TOY,
]);

export const NON_PRINTER_KEYWORDS = [
  "airpod",
  "earpod",
  "headphone",
  "headset",
  "earphone",
  "buds",
  "galaxy buds",
  "pixel buds",
  "wh-1000",
  "wf-1000",
  "beats",
  "speaker",
  "soundbar",
  "audio",
  "handsfree",
  "hearing aid",
  "television",
  "smart tv",
  "apple tv",
  "chromecast",
  "roku",
  "watch",
  "fitbit",
  "smartwatch",
  "keyboard",
  "mouse",
  "trackpad",
  "gamepad",
  "controller",
];

export function isNonPrinterHardware(device: {
  name?: string | null;
  brand?: string | null;
  model?: string | null;
}): boolean {
  const text = `${device.name || ""} ${device.brand || ""} ${device.model || ""}`.toLowerCase().trim();
  if (!text) return false;
  return NON_PRINTER_KEYWORDS.some((keyword) => text.includes(keyword));
}

const PRINTER_KEYWORDS = [
  "print",
  "printer",
  "pos",
  "esc",
  "thermal",
  "receipt",
  "epson",
  "star",
  "bixolon",
  "zebra",
  "brother",
  "hp",
  "canon",
  "pantum",
  "ricoh",
  "xerox",
  "kyocera",
  "rpp",
  "gpt",
  "xp-",
];

export type HeartbeatPrinterPayload = {
  name?: string;
  macAddress?: string;
  status: "ONLINE" | "OFFLINE" | "BUSY" | "ERROR" | "MAINTENANCE" | "PAUSED";
  health?: "GOOD" | "WARNING" | "CRITICAL" | "UNKNOWN";
  inkLevel?: unknown;
  connectionType?: "USB" | "WIFI" | "ETHERNET" | "BLUETOOTH" | "IPP" | "NETWORK_IP" | "CLOUD";
  brand?: string;
  model?: string;
  ipAddress?: string;
  discoveryId?: string;
  capabilities?: {
    protocol?: string;
    port?: number;
    resourcePath?: string;
    secure?: boolean;
    documentFormats?: string[];
    bluetoothClassMajor?: number;
    bluetoothHasRenderService?: boolean;
    serviceUuids?: string[];
  };
};

export function deriveStablePrinterIdentity(printer: HeartbeatPrinterPayload): string | null {
  const stableId = (printer.macAddress || printer.discoveryId || "").trim();
  return stableId.length > 0 ? stableId : null;
}

export function mapHeartbeatConnectionType(
  connectionType?: HeartbeatPrinterPayload["connectionType"],
  protocol?: string
): "USB" | "WIFI" | "ETHERNET" | "BLUETOOTH" | "IPP" | "NETWORK_IP" | "CLOUD" {
  if (connectionType) return connectionType;
  if ((protocol || "").toUpperCase() === "IPP") return "IPP";
  return "NETWORK_IP";
}

export function extractSupportedFileTypes(printer: HeartbeatPrinterPayload): string[] | undefined {
  const formats = (printer.capabilities?.documentFormats || [])
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));
  if (!formats.length) return undefined;
  return Array.from(new Set(formats));
}

export function isSupportedPrinterHeartbeat(printer: HeartbeatPrinterPayload): boolean {
  // 1. Unconditionally reject any device matching non-printer peripheral profiles
  if (isNonPrinterHardware(printer)) return false;

  // 2. Bluetooth-specific capability and class validation
  if (printer.connectionType !== "BLUETOOTH") return true;

  const majorClass = printer.capabilities?.bluetoothClassMajor;
  if (majorClass != null && REJECTED_BT_MAJOR_CLASSES.has(majorClass)) return false;
  if (majorClass === MAJOR_IMAGING) return true;

  const uuidSet = new Set((printer.capabilities?.serviceUuids || []).map((value) => value.toLowerCase()));
  const hasSpp = uuidSet.has(SPP_UUID);
  const hasRenderService = printer.capabilities?.bluetoothHasRenderService === true;
  const identityText = `${printer.name || ""} ${printer.brand || ""} ${printer.model || ""}`.toLowerCase();
  const hasKeyword = PRINTER_KEYWORDS.some((keyword) => identityText.includes(keyword));

  return (hasSpp || hasRenderService) && (hasRenderService || hasKeyword);
}
