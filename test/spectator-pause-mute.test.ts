/**
 * Tests for event log pause/resume and toast mute/unmute in spectator UI (session 18).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const publicDir = join(process.cwd(), 'src', 'spectator', 'public');
const html = readFileSync(join(publicDir, 'index.html'), 'utf-8');
const css = readFileSync(join(publicDir, 'style.css'), 'utf-8');
const js = readFileSync(join(publicDir, 'app.js'), 'utf-8');

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

describe('spectator HTML - pause/mute buttons', () => {
  it('includes pause-events button', () => {
    expect(html).toContain('id="pause-events"');
    expect(html).toContain('Pause');
  });

  it('includes mute-toasts button', () => {
    expect(html).toContain('id="mute-toasts"');
    expect(html).toContain('Mute');
  });

  it('includes pause-indicator span', () => {
    expect(html).toContain('id="pause-indicator"');
  });

  it('pause button has tooltip with keyboard shortcut', () => {
    expect(html).toContain('title="Pause event log (p)"');
  });

  it('mute button has tooltip with keyboard shortcut', () => {
    expect(html).toContain('title="Mute toast notifications (m)"');
  });

  it('help overlay includes p shortcut', () => {
    expect(html).toContain('<kbd>p</kbd>');
    expect(html).toContain('Pause / resume event log');
  });

  it('help overlay includes m shortcut', () => {
    expect(html).toContain('<kbd>m</kbd>');
    expect(html).toContain('Mute / unmute toast notifications');
  });
});

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

describe('spectator CSS - pause indicator', () => {
  it('has pause-indicator style', () => {
    expect(css).toContain('#pause-indicator');
    expect(css).toContain('var(--accent-yellow)');
  });
});

// ---------------------------------------------------------------------------
// JavaScript - State
// ---------------------------------------------------------------------------

describe('spectator JS - state variables', () => {
  it('defines toastsMuted variable', () => {
    expect(js).toContain('var toastsMuted = false');
  });

  it('defines eventsPaused variable', () => {
    expect(js).toContain('var eventsPaused = false');
  });

  it('defines pausedEventBuffer', () => {
    expect(js).toContain('var pausedEventBuffer = []');
  });
});

// ---------------------------------------------------------------------------
// JavaScript - Pause logic
// ---------------------------------------------------------------------------

describe('spectator JS - toggleEventPause', () => {
  it('defines toggleEventPause function', () => {
    expect(js).toContain('function toggleEventPause()');
  });

  it('toggles eventsPaused flag', () => {
    expect(js).toContain('eventsPaused = !eventsPaused');
  });

  it('updates button text to Resume when paused', () => {
    expect(js).toContain("btn.textContent = eventsPaused ? 'Resume' : 'Pause'");
  });

  it('flushes buffered events on resume', () => {
    const fn = js.substring(js.indexOf('function toggleEventPause'), js.indexOf('function updatePauseIndicator'));
    expect(fn).toContain('pausedEventBuffer.forEach');
    expect(fn).toContain('insertEventEntry');
  });

  it('clears buffer after flush', () => {
    const fn = js.substring(js.indexOf('function toggleEventPause'), js.indexOf('function updatePauseIndicator'));
    expect(fn).toContain('pausedEventBuffer = []');
  });
});

describe('spectator JS - updatePauseIndicator', () => {
  it('defines updatePauseIndicator function', () => {
    expect(js).toContain('function updatePauseIndicator()');
  });

  it('shows buffered event count', () => {
    expect(js).toContain('pausedEventBuffer.length');
    expect(js).toContain('buffered');
  });

  it('hides indicator when not paused', () => {
    expect(js).toContain("indicator.style.display = 'none'");
  });
});

describe('spectator JS - event buffering when paused', () => {
  it('addEventLogEntry buffers when paused', () => {
    const fn = js.substring(js.indexOf('function addEventLogEntry'), js.indexOf('function insertEventEntry'));
    expect(fn).toContain('if (eventsPaused)');
    expect(fn).toContain('pausedEventBuffer.push(event)');
  });

  it('limits pause buffer to MAX_EVENTS', () => {
    const fn = js.substring(js.indexOf('function addEventLogEntry'), js.indexOf('function insertEventEntry'));
    expect(fn).toContain('pausedEventBuffer.length > MAX_EVENTS');
  });
});

// ---------------------------------------------------------------------------
// JavaScript - Mute logic
// ---------------------------------------------------------------------------

describe('spectator JS - toggleToastMute', () => {
  it('defines toggleToastMute function', () => {
    expect(js).toContain('function toggleToastMute()');
  });

  it('toggles toastsMuted flag', () => {
    expect(js).toContain('toastsMuted = !toastsMuted');
  });

  it('updates button text', () => {
    expect(js).toContain("btn.textContent = toastsMuted ? 'Unmute' : 'Mute'");
  });

  it('showToast respects mute flag', () => {
    // showToast should check toastsMuted
    const fn = js.substring(js.indexOf('function showToast'), js.indexOf('function showToast') + 200);
    expect(fn).toContain('toastsMuted');
  });
});

// ---------------------------------------------------------------------------
// JavaScript - Keyboard shortcuts
// ---------------------------------------------------------------------------

describe('spectator JS - keyboard shortcuts for pause/mute', () => {
  it('p key triggers toggleEventPause', () => {
    const kbSection = js.substring(js.indexOf("addEventListener('keydown'"), js.indexOf('function navigateSector'));
    expect(kbSection).toContain("case 'p':");
    expect(kbSection).toContain('toggleEventPause()');
  });

  it('m key triggers toggleToastMute', () => {
    const kbSection = js.substring(js.indexOf("addEventListener('keydown'"), js.indexOf('function navigateSector'));
    expect(kbSection).toContain("case 'm':");
    expect(kbSection).toContain('toggleToastMute()');
  });
});

// ---------------------------------------------------------------------------
// JavaScript - Button wiring
// ---------------------------------------------------------------------------

describe('spectator JS - button event listeners', () => {
  it('wires up pause-events button', () => {
    expect(js).toContain("getElementById('pause-events')");
    expect(js).toContain('pauseEventsBtn.addEventListener');
  });

  it('wires up mute-toasts button', () => {
    expect(js).toContain("getElementById('mute-toasts')");
    expect(js).toContain('muteToastsBtn.addEventListener');
  });
});
