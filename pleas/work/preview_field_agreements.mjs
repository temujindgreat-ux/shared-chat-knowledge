// Development harness for the exact portable app. It serves only loopback.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveFieldAgreements } from './field-agreement-test/field-agreements.server.ts';

const localPort = 43117;
const localOrigin = `http://127.0.0.1:${localPort}`;
const passwordFile = join(process.env.LOCALAPPDATA, 'PAJOE', 'Field Agreements access.txt');
const password = (await readFile(passwordFile, 'utf8')).match(/^Password: (\S+)$/m)[1];
const verifier = createHash('sha256').update(`pajoe-field-agreements/v1:${password}`).digest('hex');
const developmentPassword = 'LocalDemoForPajoeFieldAgreements';
const devVerifier = createHash('sha256').update(`pajoe-field-agreements/v1:${developmentPassword}`).digest('hex');
const testAuth = `Basic ${Buffer.from(`pajoe:${developmentPassword}`).toString('base64')}`;

async function handler(req, res) {
  try {
    const url = new URL(req.url, localOrigin);
    const requestHeaders = new Headers(req.headers);
    const layoutReview = url.pathname.startsWith('/layout-check/');
    if (layoutReview) {
      url.pathname = url.pathname.slice('/layout-check'.length);
      requestHeaders.set('Authorization', testAuth);
    }
    const request = new Request(url, { method: req.method, headers: requestHeaders });
    const result = await serveFieldAgreements(request, layoutReview ? devVerifier : verifier);
    const headerMap = Object.fromEntries(result.headers);
    res.writeHead(result.status, headerMap);
    res.end(result.body ? Buffer.from(await result.arrayBuffer()) : undefined);
  } catch (error) {
    console.error(error.name);
    res.writeHead(500).end();
  }
}

createServer(handler).listen(localPort, '127.0.0.1', () => console.log(`Development test running at ${localOrigin}`));
