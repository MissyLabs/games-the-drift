/**
 * Tests for spectator UI connection quality indicator and bot filter features.
 *
 * Covers:
 * - HTML: #connection-quality span, #bot-filter select, default option
 * - CSS: quality state classes, #bot-filter styling
 * - app.js: tickTimestamps, knownTickInterval, recordTickArrival,
 *            updateConnectionQuality, ratio calculation, activeBotFilter,
 *            updateBotFilterOptions, applyBotFilter, eventPrimaryBot,
 *            bot filter change listener, renderPlayers integration,
 *            addEventLogEntry dataset.bot, applyFilter bot awareness
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const js = readFileSync(join(__dirname, '..', 'src', 'spectator', 'public', 'app.js'), 'utf-8');
const html = readFileSync(join(__dirname, '..', 'src', 'spectator', 'public', 'index.html'), 'utf-8');
const css = readFileSync(join(__dirname, '..', 'src', 'spectator', 'public', 'style.css'), 'utf-8');

// ---------------------------------------------------------------------------
// Connection Quality Indicator — HTML
// ---------------------------------------------------------------------------

describe('connection quality indicator — HTML', () => {
  it('has #connection-quality span in the status bar', () => {
    expect(html).toContain('id="connection-quality"');
  });

  it('#connection-quality starts with quality-unknown class', () => {
    expect(html).toMatch(/id="connection-quality"\s+class="quality-unknown"/);
  });
});

// ---------------------------------------------------------------------------
// Connection Quality Indicator — CSS
// ---------------------------------------------------------------------------

describe('connection quality indicator — CSS', () => {
  it('has .quality-unknown class', () => {
    expect(css).toContain('.quality-unknown');
  });

  it('has .quality-good class', () => {
    expect(css).toContain('.quality-good');
  });

  it('has .quality-warn class', () => {
    expect(css).toContain('.quality-warn');
  });

  it('has .quality-bad class', () => {
    expect(css).toContain('.quality-bad');
  });

  it('#connection-quality is styled as a circular dot', () => {
    expect(css).toContain('#connection-quality');
    expect(css).toContain('border-radius: 50%');
  });
});

// ---------------------------------------------------------------------------
// Connection Quality Indicator — JS
// ---------------------------------------------------------------------------

describe('connection quality indicator — JS', () => {
  it('declares tickTimestamps array', () => {
    expect(js).toContain('var tickTimestamps = []');
  });

  it('declares knownTickInterval variable with 60000ms default', () => {
    expect(js).toContain('var knownTickInterval = 60000');
  });

  it('has recordTickArrival function', () => {
    expect(js).toContain('function recordTickArrival()');
  });

  it('has updateConnectionQuality function', () => {
    expect(js).toContain('function updateConnectionQuality()');
  });

  it('recordTickArrival pushes current timestamp into tickTimestamps', () => {
    expect(js).toContain('tickTimestamps.push(now)');
  });

  it('recordTickArrival caps ring buffer at 5 entries', () => {
    expect(js).toContain('tickTimestamps.length > 5');
    expect(js).toContain('tickTimestamps.shift()');
  });

  it('updateConnectionQuality calculates ratio from avgInterval / knownTickInterval', () => {
    expect(js).toContain('var ratio = avgInterval / knownTickInterval');
  });

  it('updateConnectionQuality applies quality-good class when ratio is on-time', () => {
    expect(js).toContain("connectionQuality.className = 'quality-good'");
  });

  it('updateConnectionQuality applies quality-warn class when ratio is slightly off', () => {
    expect(js).toContain("connectionQuality.className = 'quality-warn'");
  });

  it('updateConnectionQuality applies quality-bad class when ratio is anomalous', () => {
    expect(js).toContain("connectionQuality.className = 'quality-bad'");
  });

  it('updateConnectionQuality falls back to quality-unknown when fewer than 2 ticks recorded', () => {
    expect(js).toContain('tickTimestamps.length < 2');
    expect(js).toContain("connectionQuality.className = 'quality-unknown'");
  });

  it("tick message handler calls recordTickArrival()", () => {
    // The 'tick' case in handleMessage must invoke recordTickArrival
    expect(js).toMatch(/case 'tick':[\s\S]*?recordTickArrival\(\)/);
  });

  it('game:started event handler updates knownTickInterval from e.tickInterval', () => {
    expect(js).toContain('knownTickInterval = e.tickInterval');
  });
});

// ---------------------------------------------------------------------------
// Bot Filter — HTML
// ---------------------------------------------------------------------------

describe('bot filter — HTML', () => {
  it('has #bot-filter select element', () => {
    expect(html).toContain('id="bot-filter"');
    // Must be a <select>, not a button or input
    expect(html).toMatch(/<select[^>]*id="bot-filter"/);
  });

  it('has "All Bots" default option with value="all"', () => {
    expect(html).toContain('value="all"');
    expect(html).toContain('All Bots');
  });
});

// ---------------------------------------------------------------------------
// Bot Filter — CSS
// ---------------------------------------------------------------------------

describe('bot filter — CSS', () => {
  it('has #bot-filter styling block', () => {
    expect(css).toContain('#bot-filter');
  });

  it('#bot-filter has hover state', () => {
    expect(css).toContain('#bot-filter:hover');
  });

  it('#bot-filter has focus state', () => {
    expect(css).toContain('#bot-filter:focus');
  });
});

// ---------------------------------------------------------------------------
// Bot Filter — JS
// ---------------------------------------------------------------------------

describe('bot filter — JS', () => {
  it("declares activeBotFilter initialized to 'all'", () => {
    expect(js).toContain("var activeBotFilter = 'all'");
  });

  it('has updateBotFilterOptions function', () => {
    expect(js).toContain('function updateBotFilterOptions()');
  });

  it('updateBotFilterOptions populates the dropdown with an "All Bots" option', () => {
    expect(js).toContain("'<option value=\"all\">All Bots</option>'");
  });

  it('updateBotFilterOptions preserves the current selection across re-renders', () => {
    expect(js).toContain('var current = botFilterEl.value');
    expect(js).toContain("botFilterEl.value = exists ? current : 'all'");
  });

  it('has applyBotFilter function', () => {
    expect(js).toContain('function applyBotFilter');
  });

  it('applyBotFilter updates activeBotFilter state variable', () => {
    expect(js).toContain('activeBotFilter = pubkey');
  });

  it('applyBotFilter iterates event log entries and toggles display', () => {
    expect(js).toContain("entry.style.display = (catOk && botOk) ? '' : 'none'");
  });

  it('has eventPrimaryBot function', () => {
    expect(js).toContain('function eventPrimaryBot');
  });

  it('eventPrimaryBot extracts claimedBy, builtBy, and pubkeyHex fields', () => {
    expect(js).toContain('e.claimedBy');
    expect(js).toContain('e.builtBy');
    expect(js).toContain('e.pubkeyHex');
  });

  it('eventPrimaryBot extracts upgradedBy, craftedBy, previousOwner, playerPubkey, sender, discoveredBy', () => {
    expect(js).toContain('e.upgradedBy');
    expect(js).toContain('e.craftedBy');
    expect(js).toContain('e.previousOwner');
    expect(js).toContain('e.playerPubkey');
    expect(js).toContain('e.sender');
    expect(js).toContain('e.discoveredBy');
  });

  it('bot filter change event listener is attached to botFilterEl', () => {
    expect(js).toContain("botFilterEl.addEventListener('change'");
    expect(js).toContain('applyBotFilter(botFilterEl.value)');
  });

  it('renderPlayers calls updateBotFilterOptions after rendering the list', () => {
    expect(js).toMatch(/function renderPlayers[\s\S]*?updateBotFilterOptions\(\)/);
  });

  it('addEventLogEntry sets entry.dataset.bot from eventPrimaryBot', () => {
    expect(js).toContain('var bot = eventPrimaryBot(event)');
    expect(js).toContain('entry.dataset.bot = bot');
  });

  it('applyFilter checks activeBotFilter when showing/hiding entries', () => {
    expect(js).toMatch(/function applyFilter[\s\S]*?activeBotFilter === 'all'/);
  });

  it('new event log entries are hidden when they do not match the active bot filter', () => {
    // Both catOk and botOk must be false to hide; check the combined condition in addEventLogEntry
    expect(js).toMatch(/if \(!catOk \|\| !botOk\)\s*\{[\s\S]*?entry\.style\.display = 'none'/);
  });
});
