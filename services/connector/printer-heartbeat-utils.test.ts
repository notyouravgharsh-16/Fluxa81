import test from "node:test";
import assert from "node:assert/strict";
import {
  deriveStablePrinterIdentity,
  extractSupportedFileTypes,
  isSupportedPrinterHeartbeat,
  mapHeartbeatConnectionType,
} from "./printer-heartbeat-utils";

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
