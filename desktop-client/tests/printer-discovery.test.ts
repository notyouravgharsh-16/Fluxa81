import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildGetPrinterPowerShellScript,
  buildStableHardwareKey,
  detectPrinterBrand,
  inferConnectionType,
  isVirtualNonPhysicalPrinter,
  mapWindowsPrinterStatus,
  mergeSystemPrinterLists,
  parseWindowsPrintersJson,
  parseWindowsPrintersJsonStrict,
  stripPowerShellClixml,
  toLogicalPrinter,
} from '../src/printer-discovery';
import { encodePsCommand } from '../src/security';

describe('Windows printer discovery & mapping', () => {
  it('parses single-object and array PowerShell Get-Printer JSON output', () => {
    const single = JSON.stringify({
      Name: 'HP LaserJet Pro M404dn',
      DriverName: 'HP Universal Printing PCL 6',
      PortName: 'IP_192.168.1.50',
      PrinterStatus: 0,
      Shared: false,
      Type: 'Local',
      Default: true,
      Color: false,
      DuplexingMode: 'TwoSidedLongEdge',
      PaperSize: 'A4',
    });

    const parsed = parseWindowsPrintersJson(single);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].name, 'HP LaserJet Pro M404dn');
    assert.equal(parsed[0].driverName, 'HP Universal Printing PCL 6');
    assert.equal(parsed[0].portName, 'IP_192.168.1.50');
    assert.equal(parsed[0].isDefault, true);
    assert.equal(parsed[0].supportsColor, false);
    assert.equal(parsed[0].duplexMode, 'TwoSidedLongEdge');
    assert.equal(parsed[0].status, 'ONLINE');
  });

  it('maps Windows PrinterStatus enums and WorkOffline accurately', () => {
    assert.equal(mapWindowsPrinterStatus(0), 'ONLINE');
    assert.equal(mapWindowsPrinterStatus(1), 'PAUSED');
    assert.equal(mapWindowsPrinterStatus(2), 'ERROR');
    assert.equal(mapWindowsPrinterStatus(4), 'ERROR'); // PaperJam
    assert.equal(mapWindowsPrinterStatus(5), 'ERROR'); // PaperOut
    assert.equal(mapWindowsPrinterStatus(8), 'OFFLINE');
    assert.equal(mapWindowsPrinterStatus(10), 'BUSY');
    assert.equal(mapWindowsPrinterStatus(11), 'BUSY'); // Printing
    assert.equal(mapWindowsPrinterStatus(18), 'MAINTENANCE'); // TonerLow
    assert.equal(mapWindowsPrinterStatus(0, true), 'OFFLINE'); // WorkOffline overrides
    assert.equal(mapWindowsPrinterStatus('PaperOut'), 'ERROR');
    assert.equal(mapWindowsPrinterStatus('Paused'), 'PAUSED');
  });

  it('decouples stable hardwareKey from mutable friendly display names and detects brands', () => {
    const first = { name: 'FrontDesk_Canon', portName: 'IP_10.0.0.25', driverName: 'Canon Generic Plus' };
    const key1 = buildStableHardwareKey(first);
    assert.equal(key1, 'win_ip_10.0.0.25_frontdesk_canon');
    assert.equal(detectPrinterBrand('FrontDesk_Canon', 'Canon Generic Plus'), 'Canon');
    assert.equal(detectPrinterBrand('Office', 'Pantum M6500 Series'), 'Pantum');
    assert.equal(detectPrinterBrand('BackRoom', 'Xerox VersaLink C405'), 'Xerox');
    assert.equal(inferConnectionType('USB001'), 'USB');
    assert.equal(inferConnectionType('IP_10.0.0.25'), 'NETWORK_IP');
    assert.equal(inferConnectionType('WSD-1234'), 'IPP');

    const logical = toLogicalPrinter(
      { ...first, displayName: 'Reception Friendly Alias', status: 'ONLINE' },
      'cloud_prn_1'
    );
    assert.equal(logical.systemName, 'FrontDesk_Canon');
    assert.equal(logical.name, 'Reception Friendly Alias');
    assert.equal(logical.hardwareKey, key1);

    // Renaming display alias preserves existing hardwareKey & logical ID
    const updated = toLogicalPrinter(
      { ...first, displayName: 'Renamed Reception', status: 'ONLINE' },
      'cloud_prn_new',
      logical
    );
    assert.equal(updated.id, 'cloud_prn_1');
    assert.equal(updated.hardwareKey, key1);
    assert.equal(updated.systemName, 'FrontDesk_Canon');
  });

  it('identifies virtual non-physical printers and merges Electron + PowerShell lists', () => {
    assert.equal(isVirtualNonPhysicalPrinter({ name: 'Microsoft Print to PDF', portName: 'PORTPROMPT:' }), true);
    assert.equal(isVirtualNonPhysicalPrinter({ name: 'OneNote (Desktop)', portName: 'nul:' }), true);
    assert.equal(isVirtualNonPhysicalPrinter({ name: 'Brother HL-L2350DW', portName: 'USB002' }), false);

    const merged = mergeSystemPrinterLists(
      [{ name: 'Brother HL-L2350DW', displayName: 'Brother Office', rawStatus: 0, status: 'ONLINE' }],
      [
        {
          name: 'Brother HL-L2350DW',
          driverName: 'Brother Laser Type1',
          portName: 'USB002',
          supportsColor: false,
          duplexMode: 'TwoSidedLongEdge',
          isDefault: true,
          status: 'BUSY',
        },
      ]
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].displayName, 'Brother Office');
    assert.equal(merged[0].driverName, 'Brother Laser Type1');
    assert.equal(merged[0].supportsColor, false);
    assert.equal(merged[0].isDefault, true);
    assert.equal(merged[0].status, 'BUSY');
  });

  it('generates syntactically valid Get-Printer PowerShell script with ProgressPreference suppressed', () => {
    const script = buildGetPrinterPowerShellScript();
    assert.ok(script.includes("$ProgressPreference = 'SilentlyContinue'"));
    assert.equal(/=\s*\[bool\]\(if\s*\(/.test(script), false);
    assert.equal(/=\s*if\s*\(/.test(script), false);

    if (process.platform === 'win32') {
      const checkScript = `
$raw = [System.Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encodePsCommand(script)}'))
$tokens = $null
$errors = $null
[System.Management.Automation.Language.Parser]::ParseInput($raw, [ref]$tokens, [ref]$errors) | Out-Null
if ($errors.Count -gt 0) {
  $errors | ForEach-Object { Write-Error $_.Message }
  exit 1
}
Write-Output 'PARSE_OK'
`;
      const res = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePsCommand(checkScript)],
        { encoding: 'utf8' }
      );
      assert.equal(res.status, 0, `PowerShell parser errors: ${res.stderr}`);
      assert.ok(res.stdout.includes('PARSE_OK'));
    }
  });

  it('throws on malformed Get-Printer JSON and strips CLIXML progress noise from stderr', () => {
    assert.throws(() => parseWindowsPrintersJsonStrict('{not valid json'));
    assert.throws(() => parseWindowsPrintersJson('{not valid json'));
    assert.equal(
      stripPowerShellClixml('#< CLIXML\r\n<Objs Version="1.1.0.1"><Obj S="progress">Preparing modules for first use.</Obj></Objs>\r\nAccess denied'),
      'Access denied'
    );
  });
});
