/**
 * Tests for the spectator settings panel (session 18).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const publicDir = join(process.cwd(), 'src', 'spectator', 'public');
const html = readFileSync(join(publicDir, 'index.html'), 'utf-8');
const css = readFileSync(join(publicDir, 'style.css'), 'utf-8');
const js = readFileSync(join(publicDir, 'app.js'), 'utf-8');

describe('spectator HTML - settings panel', () => {
  it('includes settings-overlay', () => {
    expect(html).toContain('id="settings-overlay"');
  });

  it('includes settings-panel', () => {
    expect(html).toContain('id="settings-panel"');
  });

  it('has max events select', () => {
    expect(html).toContain('id="setting-max-events"');
    expect(html).toContain('value="50"');
    expect(html).toContain('value="200" selected');
    expect(html).toContain('value="500"');
  });

  it('has animations checkbox', () => {
    expect(html).toContain('id="setting-animations"');
    expect(html).toContain('type="checkbox"');
  });

  it('has toasts checkbox', () => {
    expect(html).toContain('id="setting-toasts"');
  });

  it('has minimap checkbox', () => {
    expect(html).toContain('id="setting-minimap"');
  });

  it('help overlay includes s shortcut', () => {
    expect(html).toContain('<kbd>s</kbd>');
    expect(html).toContain('Toggle settings panel');
  });
});

describe('spectator CSS - settings panel', () => {
  it('has settings-overlay styles', () => {
    expect(css).toContain('#settings-overlay');
    expect(css).toContain('position: fixed');
  });

  it('has settings-panel styles', () => {
    expect(css).toContain('#settings-panel');
  });

  it('has setting-row styles', () => {
    expect(css).toContain('.setting-row');
    expect(css).toContain('justify-content: space-between');
  });
});

describe('spectator JS - settings logic', () => {
  it('defines toggleSettings function', () => {
    expect(js).toContain('function toggleSettings()');
  });

  it('defines animationsEnabled variable', () => {
    expect(js).toContain('var animationsEnabled = true');
  });

  it('max events select updates MAX_EVENTS', () => {
    expect(js).toContain("getElementById('setting-max-events')");
    expect(js).toContain('MAX_EVENTS = parseInt');
  });

  it('animations checkbox toggles animationsEnabled', () => {
    expect(js).toContain("getElementById('setting-animations')");
    expect(js).toContain('animationsEnabled = animationsCheckbox.checked');
  });

  it('toasts checkbox syncs with toastsMuted', () => {
    expect(js).toContain("getElementById('setting-toasts')");
    expect(js).toContain('toastsMuted = !toastsCheckbox.checked');
  });

  it('minimap checkbox toggles minimap visibility', () => {
    expect(js).toContain("getElementById('setting-minimap')");
    expect(js).toContain("minimapContainer.style.display");
  });

  it('s key triggers toggleSettings', () => {
    const kbSection = js.substring(js.indexOf("addEventListener('keydown'"), js.indexOf('function navigateSector'));
    expect(kbSection).toContain("case 's':");
    expect(kbSection).toContain('toggleSettings()');
  });

  it('MAX_EVENTS is mutable (var not const)', () => {
    expect(js).toContain('var MAX_EVENTS = 200');
  });

  it('flashSector checks animationsEnabled', () => {
    const fn = js.substring(js.indexOf('function flashSector'), js.indexOf('function flashSector') + 200);
    expect(fn).toContain('animationsEnabled');
  });

  it('settings overlay click-outside closes', () => {
    expect(js).toContain("settingsOverlay.addEventListener('click'");
    expect(js).toContain('toggleSettings()');
  });
});
