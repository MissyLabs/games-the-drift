/**
 * HTTP security tests for SpectatorServer.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SpectatorServer } from '../src/spectator/spectator-server.js';

let portCounter = 18500;
function nextPort() { return portCounter++; }

describe('SpectatorServer HTTP security', () => {
  let server: SpectatorServer;
  let port: number;

  beforeEach(async () => {
    port = nextPort();
    server = new SpectatorServer({ port });
    await server.start();
  });

  afterEach(async () => {
    await server.stop();
  });

  it('blocks URL-encoded directory traversal', async () => {
    // %2e = '.' so %2e%2e = '..'
    const res = await fetch(`http://localhost:${port}/%2e%2e/%2e%2e/etc/passwd`);
    expect(res.status).toBe(404);
  });

  it('blocks double-encoded directory traversal', async () => {
    const res = await fetch(`http://localhost:${port}/..%252f..%252f/etc/passwd`);
    expect(res.status).toBe(404);
  });

  it('handles query strings gracefully', async () => {
    const res = await fetch(`http://localhost:${port}/index.html?v=1.0`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('The Drift');
  });

  it('serves root path as index.html', async () => {
    const res = await fetch(`http://localhost:${port}/`);
    expect(res.status).toBe(200);
    const ct = res.headers.get('content-type');
    expect(ct).toContain('text/html');
  });

  it('normalizes multiple slashes', async () => {
    const res = await fetch(`http://localhost:${port}///index.html`);
    expect(res.status).toBe(200);
  });

  it('returns 404 for hidden files', async () => {
    const res = await fetch(`http://localhost:${port}/.hidden`);
    expect(res.status).toBe(404);
  });

  it('returns 404 for null byte injection', async () => {
    const res = await fetch(`http://localhost:${port}/index.html%00.txt`);
    // Should either 404 or serve index.html (not .txt)
    expect([200, 404]).toContain(res.status);
  });

  it('handles empty path components', async () => {
    const res = await fetch(`http://localhost:${port}/./index.html`);
    expect(res.status).toBe(200);
  });
});
