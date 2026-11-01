import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveStablePrinterIdentity,
  extractSupportedFileTypes,
  isNonPrinterHardware,
  isSupportedPrinterHeartbeat,
  mapHeartbeatConnectionType,
} from "./printer-heartbeat-utils";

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
  const connectionTypes = ["BLUETOOTH", "USB", "NETWORK_IP", "WIFI", "ETHERNET", undefined] as const;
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
