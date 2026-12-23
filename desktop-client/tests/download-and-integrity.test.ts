import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  cleanupJobTempDir,
  cleanupStaleTempFiles,
  downloadAndVerifyFile,
  getJobTempDir,
  verifyBinarySignature,
} from '../src/download';

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeMockResponse(body: Buffer, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(new Uint8Array(body), { status, headers });
}

describe('Secure GridFS/backend downloader & binary signature validation', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fluxa-win-dl-'));
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('downloads to userData/temp/<jobId>, verifies dual SHA-256, and cleans up cleanly', async () => {
    const payload = Buffer.from('%PDF-1.7\nFLUXA Windows Test Document');
    const expectedHash = sha256(payload);
    const jobDir = getJobTempDir(tmpRoot, 'job/unsafe:123');
    const destPath = path.join(jobDir, 'doc.pdf');

    const res = await downloadAndVerifyFile({
      url: 'https://fluxa.example/api/files/download?fileId=f1&signature=secretXYZ',
      destPath,
      jobId: 'job/unsafe:123',
      apiKey: 'FLX-TOK-TEST-123',
      connectorId: 'win-conn-1',
      expectedSize: payload.length,
      expectedSha256: expectedHash,
      fetchImpl: async () =>
        makeMockResponse(payload, 200, {
          'content-type': 'application/pdf',
          'content-length': String(payload.length),
          'x-content-sha256': expectedHash,
        }),
    });

    assert.equal(res.success, true);
    assert.equal(res.checksumVerified, true);
    assert.equal(res.sha256, expectedHash);
    assert.equal(fs.existsSync(destPath), true);
    assert.equal((await verifyBinarySignature(destPath, 'application/pdf')).success, true);

    await cleanupJobTempDir(tmpRoot, 'job/unsafe:123');
    assert.equal(fs.existsSync(jobDir), false);
  });

  it('rejects SHA-256 mismatch and removes temporary files', async () => {
    const payload = Buffer.from('%PDF-1.7\nCorrupted bytes');
    const wrongHash = '0'.repeat(64);
    const destPath = path.join(getJobTempDir(tmpRoot, 'job-bad'), 'doc.pdf');

    const res = await downloadAndVerifyFile({
      url: 'https://fluxa.example/file.pdf',
      destPath,
      jobId: 'job-bad',
      expectedSha256: wrongHash,
      fetchImpl: async () => makeMockResponse(payload, 200, { 'content-type': 'application/pdf' }),
    });

    assert.equal(res.success, false);
    assert.equal(res.error, 'DOCUMENT_CHECKSUM_MISMATCH');
    assert.equal(fs.existsSync(destPath), false);
    assert.equal(fs.readdirSync(path.dirname(destPath)).length, 0);
  });

  it('rejects conflicting cloud vs header SHA-256 metadata and HTML error bodies', async () => {
    const payload = Buffer.from('%PDF-1.7\nValid PDF');
    const destPath = path.join(tmpRoot, 'job-meta', 'doc.pdf');

    const metaRes = await downloadAndVerifyFile({
      url: 'https://fluxa.example/file.pdf',
      destPath,
      jobId: 'job-meta',
      expectedSha256: 'a'.repeat(64),
      fetchImpl: async () =>
        makeMockResponse(payload, 200, {
          'content-type': 'application/pdf',
          'x-content-sha256': 'b'.repeat(64),
        }),
    });
    assert.equal(metaRes.success, false);
    assert.equal(metaRes.error, 'DOCUMENT_CHECKSUM_METADATA_MISMATCH');

    const htmlRes = await downloadAndVerifyFile({
      url: 'https://fluxa.example/file.pdf',
      destPath,
      jobId: 'job-meta',
      fetchImpl: async () =>
        makeMockResponse(Buffer.from('<html>502 Bad Gateway</html>'), 200, {
          'content-type': 'text/html; charset=utf-8',
        }),
    });
    assert.equal(htmlRes.success, false);
    assert.equal(htmlRes.error, 'DOCUMENT_INVALID_CONTENT_TYPE');
  });

  it('validates PDF, PNG, JPEG, and 12-byte WebP signatures correctly', async () => {
    const webp = path.join(tmpRoot, 'img.webp');
    const webpBytes = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
    fs.writeFileSync(webp, webpBytes);
    assert.equal((await verifyBinarySignature(webp, 'image/webp')).success, true);

    const fakeWebp = path.join(tmpRoot, 'bad.webp');
    fs.writeFileSync(fakeWebp, Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')]));
    assert.equal((await verifyBinarySignature(fakeWebp, 'image/webp')).reason, 'INVALID_WEBP_SIGNATURE');

    const png = path.join(tmpRoot, 'img.png');
    fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]));
    assert.equal((await verifyBinarySignature(png, 'image/png')).success, true);

    const jpeg = path.join(tmpRoot, 'img.jpg');
    fs.writeFileSync(jpeg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]));
    assert.equal((await verifyBinarySignature(jpeg, 'image/jpeg')).success, true);
  });

  it('cleans up stale .tmp files and aged job directories', async () => {
    const staleTmp = path.join(tmpRoot, 'orphan.tmp');
    fs.writeFileSync(staleTmp, 'partial');
    const oldDir = path.join(tmpRoot, 'old-job');
    fs.mkdirSync(oldDir);
    const oldDate = new Date(Date.now() - 48 * 60 * 60 * 1000);
    fs.utimesSync(oldDir, oldDate, oldDate);

    const removed = await cleanupStaleTempFiles(tmpRoot, 24 * 60 * 60 * 1000);
    assert.equal(removed, 2);
    assert.equal(fs.existsSync(staleTmp), false);
    assert.equal(fs.existsSync(oldDir), false);
  });
});
