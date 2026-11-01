const test = require("node:test");
const assert = require("node:assert/strict");

const NON_PRINTER_KEYWORDS = [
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

function isNonPrinterHardware(device) {
  const text = `${device.name || ""} ${device.brand || ""} ${device.model || ""}`.toLowerCase().trim();
  if (!text) return false;
  return NON_PRINTER_KEYWORDS.some((keyword) => text.includes(keyword));
}

const SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";
const MAJOR_IMAGING = 0x0600;
const MAJOR_AUDIO_VIDEO = 0x0400;
const MAJOR_PHONE = 0x0200;
const MAJOR_WEARABLE = 0x0700;
const MAJOR_COMPUTER = 0x0100;
const MAJOR_HEALTH = 0x0900;
const MAJOR_TOY = 0x0800;

const REJECTED_BT_MAJOR_CLASSES = new Set([
  MAJOR_AUDIO_VIDEO,
  MAJOR_PHONE,
  MAJOR_WEARABLE,
  MAJOR_COMPUTER,
  MAJOR_HEALTH,
  MAJOR_TOY,
]);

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

function isSupportedPrinterHeartbeat(printer) {
  if (isNonPrinterHardware(printer)) return false;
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

function deriveStablePrinterIdentity(printer) {
  const stableId = (printer.macAddress || printer.discoveryId || "").trim();
  return stableId.length > 0 ? stableId : null;
}

function mapHeartbeatConnectionType(connectionType, protocol) {
  if (connectionType) return connectionType;
  if ((protocol || "").toUpperCase() === "IPP") return "IPP";
  return "NETWORK_IP";
}

function extractSupportedFileTypes(printer) {
  const formats = (printer.capabilities?.documentFormats || [])
    .map((v) => v?.trim())
    .filter((v) => Boolean(v));
  if (!formats.length) return undefined;
  return Array.from(new Set(formats));
}

test("identifies non-printer hardware by peripheral keywords", () => {
  assert.equal(isNonPrinterHardware({ name: "JASH JANI's AirPods Pro" }), true);
  assert.equal(isNonPrinterHardware({ name: "Jash Jani EarPods" }), true);
  assert.equal(isNonPrinterHardware({ name: "Sony WH-1000XM4" }), true);
  assert.equal(isNonPrinterHardware({ name: "Galaxy Buds Pro" }), true);
  assert.equal(isNonPrinterHardware({ name: "Bluetooth Speaker 2.0" }), true);
  assert.equal(isNonPrinterHardware({ name: "Apple Watch Series 9" }), true);
  assert.equal(isNonPrinterHardware({ name: "Office LaserJet Pro" }), false);
  assert.equal(isNonPrinterHardware({ name: "Epson TM-T88VI", brand: "Epson" }), false);
});

test("unconditionally rejects AirPods Pro across all connection types", () => {
  const connectionTypes = ["BLUETOOTH", "USB", "NETWORK_IP", "WIFI", "ETHERNET", undefined];
  for (const connType of connectionTypes) {
    const accepted = isSupportedPrinterHeartbeat({
      name: "JASH JANI's AirPods Pro",
      connectionType: connType,
      status: "ONLINE",
    });
    assert.equal(accepted, false, `Failed to reject AirPods Pro with connectionType ${connType}`);
  }
});

test("rejects bluetooth heartbeat for audio-class devices", () => {
  const accepted = isSupportedPrinterHeartbeat({
    name: "Jash Jani EarPods",
    connectionType: "BLUETOOTH",
    status: "ONLINE",
    capabilities: {
      bluetoothClassMajor: 0x0400,
      bluetoothHasRenderService: false,
      serviceUuids: ["00001101-0000-1000-8000-00805F9B34FB"],
    },
  });

  assert.equal(accepted, false);
});

test("rejects bluetooth heartbeat with SPP but no printer evidence", () => {
  const accepted = isSupportedPrinterHeartbeat({
    name: "Unknown Peripheral",
    connectionType: "BLUETOOTH",
    status: "ONLINE",
    capabilities: {
      bluetoothClassMajor: 0x1f00,
      bluetoothHasRenderService: false,
      serviceUuids: ["00001101-0000-1000-8000-00805F9B34FB"],
    },
  });

  assert.equal(accepted, false);
});

test("accepts bluetooth heartbeat with SPP and printer traits", () => {
  const accepted = isSupportedPrinterHeartbeat({
    name: "Epson TM-T20",
    connectionType: "BLUETOOTH",
    status: "ONLINE",
    capabilities: {
      bluetoothClassMajor: 0x1f00,
      bluetoothHasRenderService: false,
      serviceUuids: ["00001101-0000-1000-8000-00805F9B34FB"],
    },
  });

  assert.equal(accepted, true);
});

test("accepts genuine USB and Network printers", () => {
  assert.equal(
    isSupportedPrinterHeartbeat({
      name: "HP LaserJet Pro MFP",
      connectionType: "USB",
      status: "ONLINE",
    }),
    true
  );
  assert.equal(
    isSupportedPrinterHeartbeat({
      name: "Brother HL-L2350DW",
      connectionType: "NETWORK_IP",
      status: "ONLINE",
    }),
    true
  );
});

test("derives stable identity from macAddress then discoveryId", () => {
  assert.equal(
    deriveStablePrinterIdentity({ status: "ONLINE", macAddress: "00:11:22", discoveryId: "bt_00:11:22" }),
    "00:11:22"
  );
  assert.equal(
    deriveStablePrinterIdentity({ status: "ONLINE", macAddress: "", discoveryId: "net_10.0.0.12_631" }),
    "net_10.0.0.12_631"
  );
});

test("maps connection type and supported file types", () => {
  assert.equal(mapHeartbeatConnectionType(undefined, "IPP"), "IPP");
  assert.equal(mapHeartbeatConnectionType("BLUETOOTH", "ESC_POS"), "BLUETOOTH");
  assert.deepEqual(
    extractSupportedFileTypes({
      status: "ONLINE",
      capabilities: { documentFormats: ["application/pdf", " application/pdf ", "image/pwg-raster"] },
    }),
    ["application/pdf", "image/pwg-raster"]
  );
});
