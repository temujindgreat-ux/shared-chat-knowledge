import { readFile } from 'node:fs/promises';

const message = await new Promise((resolve, reject) => {
  let input = '';
  const tty = process.stdin.isTTY;
  if (tty) process.stdin.setRawMode(true);
  process.stdout.write('Ready for upload configuration on stdin (input is hidden).\n');
  process.stdin.setEncoding('utf8');
  function finish(error) {
    process.stdin.off('data', read);
    process.stdin.pause();
    if (tty) process.stdin.setRawMode(false);
    if (error) reject(error);
    else resolve(input);
  }
  function read(chunk) {
    if (chunk.includes('\u0003')) return finish(new Error('Cancelled'));
    input += chunk;
    if (/[\r\n]/.test(input)) finish();
  }
  process.stdin.on('data', read);
  process.stdin.resume();
});

try {
  const { url, headers, file } = JSON.parse(message.trim());
  const bytes = await readFile(file);
  const response = await fetch(url, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/zip' },
    body: bytes,
    redirect: 'error',
    signal: AbortSignal.timeout(55_000),
  });
  console.log(JSON.stringify({ status: response.status, bytes: bytes.length }));
  if (!response.ok) process.exitCode = 1;
} catch (error) {
  console.error(`Upload error: ${error?.name ?? 'Error'}`);
  process.exitCode = 1;
}
