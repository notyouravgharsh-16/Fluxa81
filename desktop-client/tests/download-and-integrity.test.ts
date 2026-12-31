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
    assert.equal(htmlRes.httpStatus, 200);
    assert.ok(htmlRes.bodySnippet?.includes('502 Bad Gateway'));
  });

  it('logs redacted diagnostics on non-2xx responses and HTML payloads without leaking query tokens', async () => {
    const destPath = path.join(tmpRoot, 'job-diag', 'doc.pdf');
    const capturedLogs: Array<{ msg: string; type: string; details?: Record<string, unknown> }> = [];

    const nonOkRes = await downloadAndVerifyFile({
      url: 'https://fluxa16.vercel.app/api/files/download?fileId=f99&signature=superSecretSig&token=tokXYZ',
      destPath,
      jobId: 'job-diag',
      backendUrl: 'https://fluxa16.vercel.app',
      apiKey: 'fluxa_0123456789abcdef',
      connectorId: 'win-conn-1',
      onLog: (msg, type, details) => capturedLogs.push({ msg, type, details }),
      fetchImpl: async () =>
        makeMockResponse(
          Buffer.from('<html><body>Unauthorized FLX-TOK-SECRET123</body></html>'),
          401,
          { 'content-type': 'text/html; charset=utf-8' }
        ),
    });

    assert.equal(nonOkRes.success, false);
    assert.equal(nonOkRes.error, 'DOCUMENT_DOWNLOAD_HTTP_401');
    assert.equal(nonOkRes.httpStatus, 401);
    assert.equal(nonOkRes.url, 'https://fluxa16.vercel.app/api/files/download');
    assert.equal(nonOkRes.bodySnippet?.includes('FLX-TOK-SECRET123'), false);

    const errLog = capturedLogs.find((l) => l.type === 'error');
    assert.ok(errLog);
    assert.equal(errLog?.details?.httpStatus, 401);
    assert.equal(errLog?.details?.contentType, 'text/html; charset=utf-8');
    assert.equal(errLog?.details?.url, 'https://fluxa16.vercel.app/api/files/download');
    assert.equal(String(errLog?.details?.url).includes('superSecretSig'), false);
    assert.equal(String(errLog?.details?.url).includes('tokXYZ'), false);
    assert.equal(String(errLog?.details?.bodySnippet).includes('FLX-TOK-SECRET123'), false);
  });

  it('attaches connector headers only on same-origin and strips them on cross-origin redirects', async () => {
    const payload = Buffer.from('%PDF-1.7\nRedirected PDF');
    const destPath = path.join(tmpRoot, 'job-redir', 'doc.pdf');
    const seenRequests: Array<{ url: string; headers: Record<string, string> }> = [];

    const res = await downloadAndVerifyFile({
      url: 'https://fluxa16.vercel.app/api/files/download?fileId=f1',
      destPath,
      jobId: 'job-redir',
      backendUrl: 'https://fluxa16.vercel.app',
      apiKey: 'fluxa_0123456789abcdef',
      connectorId: 'win-conn-1',
      fetchImpl: async (input, init) => {
        const reqUrl = String(input);
        const hdrs = Object.fromEntries(
          Object.entries((init?.headers as Record<string, string>) || {}).map(([k, v]) => [k.toLowerCase(), v])
        );
        seenRequests.push({ url: reqUrl, headers: hdrs });
        if (seenRequests.length === 1) {
          return new Response(null, {
            status: 302,
            headers: { location: 'https://storage.external.example/signed/doc.pdf?signature=sig123' },
          });
        }
        return makeMockResponse(payload, 200, { 'content-type': 'application/pdf' });
      },
    });

    assert.equal(res.success, true);
    assert.equal(seenRequests.length, 2);
    assert.equal(seenRequests[0].headers['x-api-key'], 'fluxa_0123456789abcdef');
    assert.equal(seenRequests[0].headers['x-connector-id'], 'win-conn-1');
    assert.equal(seenRequests[0].headers['x-terminal-id'], 'win-conn-1');
    assert.equal(seenRequests[1].headers['x-api-key'], undefined);
    assert.equal(seenRequests[1].headers['x-connector-id'], undefined);
    assert.equal(seenRequests[1].headers['x-terminal-id'], undefined);
  });

  it('rewrites Vercel preview /api/files/download URLs to paired backend origin to avoid SSO login redirects', async () => {
    const payload = Buffer.from('%PDF-1.7\nNormalized origin PDF');
    const destPath = path.join(tmpRoot, 'job-norm', 'doc.pdf');
    let requestedUrl = '';
    let requestedApiKey: string | undefined;

    const res = await downloadAndVerifyFile({
      url: 'https://fluxa81-eyqcpmzig-fluxa10.vercel.app/api/files/download?key=abc&expires=999&signature=sig1',
      destPath,
      jobId: 'job-norm',
      backendUrl: 'https://fluxa16.vercel.app',
      apiKey: 'fluxa_0123456789abcdef',
      connectorId: 'win-conn-1',
      fetchImpl: async (input, init) => {
        requestedUrl = String(input);
        requestedApiKey = (init?.headers as Record<string, string>)?.['x-api-key'];
        return makeMockResponse(payload, 200, { 'content-type': 'application/pdf' });
      },
    });

    assert.equal(res.success, true);
    assert.equal(
      requestedUrl,
      'https://fluxa16.vercel.app/api/files/download?key=abc&expires=999&signature=sig1'
    );
    assert.equal(requestedApiKey, 'fluxa_0123456789abcdef');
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

    // Real-world case: JPEG bytes labeled as application/pdf in backend metadata
    const mislabeledJpeg = path.join(tmpRoot, 'wa-photo.pdf');
    fs.writeFileSync(mislabeledJpeg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]));
    const mismatchSig = await verifyBinarySignature(mislabeledJpeg, 'application/pdf');
    assert.equal(mismatchSig.success, false);
    assert.equal(mismatchSig.detectedMimeType, 'image/jpeg');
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
