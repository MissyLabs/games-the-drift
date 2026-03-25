/**
 * Tests that verify the spectator UI static files contain the expected content.
 */

import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const thisDir = dirname(fileURLToPath(import.meta.url));
const publicDir = join(thisDir, '..', 'src', 'spectator', 'public');

describe('Spectator UI index.html', () => {
  it('contains required structural elements', async () => {
    const html = await readFile(join(publicDir, 'index.html'), 'utf-8');
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('sector-grid');
    expect(html).toContain('leaderboard');
    expect(html).toContain('event-log');
    expect(html).toContain('connection-status');
    expect(html).toContain('tick-display');
    expect(html).toContain('player-count');
    expect(html).toContain('sector-details');
    expect(html).toContain('style.css');
    expect(html).toContain('app.js');
  });

  it('has viewport meta for mobile', async () => {
    const html = await readFile(join(publicDir, 'index.html'), 'utf-8');
    expect(html).toContain('viewport');
    expect(html).toContain('width=device-width');
  });

  it('uses no external dependencies', async () => {
    const html = await readFile(join(publicDir, 'index.html'), 'utf-8');
    // Should not reference any CDN or external scripts
    expect(html).not.toContain('cdn.');
    expect(html).not.toContain('unpkg.com');
    expect(html).not.toContain('jsdelivr');
  });
});

describe('Spectator UI app.js', () => {
  it('establishes WebSocket connection', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf-8');
    expect(js).toContain('new WebSocket');
    expect(js).toContain('ws.onmessage');
    expect(js).toContain('ws.onclose');
  });

  it('handles snapshot messages', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf-8');
    expect(js).toContain("case 'snapshot'");
    expect(js).toContain('renderGrid');
    expect(js).toContain('renderLeaderboard');
  });

  it('handles event messages', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf-8');
    expect(js).toContain("case 'event'");
    expect(js).toContain('applyEvent');
    expect(js).toContain('addEventLogEntry');
  });

  it('handles tick messages', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf-8');
    expect(js).toContain("case 'tick'");
    expect(js).toContain('updateStatusBar');
  });

  it('implements auto-reconnect', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf-8');
    expect(js).toContain('scheduleReconnect');
    expect(js).toContain('reconnectDelay');
  });

  it('renders all spectator event types', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf-8');
    // Key event types from SpectatorPublisher
    expect(js).toContain('territory:claimed');
    expect(js).toContain('structure:built');
    expect(js).toContain('structure:decayed');
    expect(js).toContain('alliance:formed');
    expect(js).toContain('player:joined');
    expect(js).toContain('player:left');
    expect(js).toContain('player:disconnected');
    expect(js).toContain('player:reconnected');
    expect(js).toContain('resource:transferred');
    expect(js).toContain('craft:completed');
    expect(js).toContain('upgrade:completed');
    expect(js).toContain('sector:discovered');
    expect(js).toContain('game:started');
    expect(js).toContain('game:stopped');
    expect(js).toContain('leaderboard:update');
    expect(js).toContain('map:overview');
  });

  it('limits event log size', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf-8');
    expect(js).toContain('MAX_EVENTS');
  });

  it('supports bot color assignment', async () => {
    const js = await readFile(join(publicDir, 'app.js'), 'utf-8');
    expect(js).toContain('getBotColor');
    expect(js).toContain('BOT_COLORS');
  });
});

describe('Spectator UI style.css', () => {
  it('defines CSS custom properties', async () => {
    const css = await readFile(join(publicDir, 'style.css'), 'utf-8');
    expect(css).toContain('--bg-primary');
    expect(css).toContain('--accent-cyan');
    expect(css).toContain('--crystal-color');
    expect(css).toContain('--ore-color');
    expect(css).toContain('--plasma-color');
  });

  it('has responsive breakpoint', async () => {
    const css = await readFile(join(publicDir, 'style.css'), 'utf-8');
    expect(css).toContain('@media');
    expect(css).toContain('max-width');
  });

  it('styles all event type classes', async () => {
    const css = await readFile(join(publicDir, 'style.css'), 'utf-8');
    expect(css).toContain('.event-type-claim');
    expect(css).toContain('.event-type-build');
    expect(css).toContain('.event-type-decay');
    expect(css).toContain('.event-type-alliance');
    expect(css).toContain('.event-type-join');
    expect(css).toContain('.event-type-leave');
    expect(css).toContain('.event-type-transfer');
  });

  it('has fade-in animation for events', async () => {
    const css = await readFile(join(publicDir, 'style.css'), 'utf-8');
    expect(css).toContain('@keyframes fadeIn');
    expect(css).toContain('animation');
  });
});
