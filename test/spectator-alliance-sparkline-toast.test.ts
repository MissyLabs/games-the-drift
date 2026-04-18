/**
 * Tests for session 18 spectator UI features:
 * - Alliance links SVG overlay
 * - Score history tracking + sparklines in leaderboard
 * - Toast notification system
 * - HTML toast container
 * - CSS styles for toasts, sparklines, alliance overlay
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const publicDir = join(process.cwd(), 'src', 'spectator', 'public');
const html = readFileSync(join(publicDir, 'index.html'), 'utf-8');
const css = readFileSync(join(publicDir, 'style.css'), 'utf-8');
const js = readFileSync(join(publicDir, 'app.js'), 'utf-8');

// ---------------------------------------------------------------------------
// HTML structure tests
// ---------------------------------------------------------------------------

describe('spectator HTML - toast container', () => {
  it('includes toast-container element', () => {
    expect(html).toContain('id="toast-container"');
  });

  it('toast container is before the script tag', () => {
    const toastIdx = html.indexOf('id="toast-container"');
    const scriptIdx = html.indexOf('<script src="app.js">');
    expect(toastIdx).toBeLessThan(scriptIdx);
  });
});

// ---------------------------------------------------------------------------
// CSS style tests
// ---------------------------------------------------------------------------

describe('spectator CSS - toast styles', () => {
  it('has toast container styles', () => {
    expect(css).toContain('#toast-container');
    expect(css).toContain('position: fixed');
    expect(css).toContain('z-index: 90');
  });

  it('has toast base styles', () => {
    expect(css).toContain('.toast {');
    expect(css).toContain('animation: toastIn');
  });

  it('has toast type variants', () => {
    expect(css).toContain('.toast-claim');
    expect(css).toContain('.toast-build');
    expect(css).toContain('.toast-join');
    expect(css).toContain('.toast-alliance');
    expect(css).toContain('.toast-info');
  });

  it('has toast slide-in animation keyframes', () => {
    expect(css).toContain('@keyframes toastIn');
    expect(css).toContain('translateX(100%)');
    expect(css).toContain('translateX(0)');
  });

  it('toast container has max-width', () => {
    expect(css).toContain('max-width: 280px');
  });
});

describe('spectator CSS - sparkline styles', () => {
  it('has sparkline class', () => {
    expect(css).toContain('.sparkline');
    expect(css).toContain('vertical-align: middle');
  });
});

describe('spectator CSS - alliance overlay styles', () => {
  it('has alliance-overlay styles', () => {
    expect(css).toContain('#alliance-overlay');
    expect(css).toContain('pointer-events: none');
    expect(css).toContain('z-index: 4');
  });
});

// ---------------------------------------------------------------------------
// JavaScript logic tests
// ---------------------------------------------------------------------------

describe('spectator JS - renderAllianceLinks', () => {
  it('defines renderAllianceLinks function', () => {
    expect(js).toContain('function renderAllianceLinks()');
  });

  it('removes existing alliance overlay before rendering', () => {
    expect(js).toContain("getElementById('alliance-overlay')");
    expect(js).toContain('if (old) old.remove()');
  });

  it('early returns when no alliances exist', () => {
    expect(js).toContain('world.alliances.length === 0) return');
  });

  it('uses purple color palette for alliance lines', () => {
    expect(js).toContain('#a855f7');
    expect(js).toContain('#c084fc');
    expect(js).toContain('#d946ef');
  });

  it('creates SVG with alliance-overlay id', () => {
    expect(js).toContain("svg.id = 'alliance-overlay'");
  });

  it('uses dashed stroke for alliance lines', () => {
    expect(js).toContain("stroke-dasharray', '4,2'");
  });

  it('sets 0.5 opacity on alliance lines', () => {
    expect(js).toContain("'opacity', '0.5'");
  });

  it('builds owner-to-sector map from world data', () => {
    expect(js).toContain('ownerSectors');
    expect(js).toContain("s.coords.x + ',' + s.coords.y");
  });

  it('skips alliances with fewer than 2 members', () => {
    expect(js).toContain('alliance.members.length < 2) return');
  });

  it('calls renderAllianceLinks on snapshot', () => {
    // After snapshot, renderAllianceLinks should be called
    const snapshotSection = js.substring(
      js.indexOf("case 'snapshot':"),
      js.indexOf("case 'tick':")
    );
    expect(snapshotSection).toContain('renderAllianceLinks()');
  });

  it('calls renderAllianceLinks on alliance:formed event', () => {
    const allianceSection = js.substring(
      js.indexOf("case 'alliance:formed':"),
      js.indexOf("case 'map:overview':")
    );
    expect(allianceSection).toContain('renderAllianceLinks()');
  });
});

describe('spectator JS - score history tracking', () => {
  it('defines scoreHistory variable', () => {
    expect(js).toContain('var scoreHistory = {}');
  });

  it('defines SCORE_HISTORY_MAX constant', () => {
    expect(js).toContain('var SCORE_HISTORY_MAX = 20');
  });

  it('defines trackScoreHistory function', () => {
    expect(js).toContain('function trackScoreHistory()');
  });

  it('only records when score changes', () => {
    expect(js).toContain('arr[arr.length - 1] !== val');
  });

  it('limits history to SCORE_HISTORY_MAX entries', () => {
    expect(js).toContain('arr.length > SCORE_HISTORY_MAX');
    expect(js).toContain('arr.shift()');
  });

  it('tracks score on snapshot', () => {
    const snapshotSection = js.substring(
      js.indexOf("case 'snapshot':"),
      js.indexOf("case 'tick':")
    );
    expect(snapshotSection).toContain('trackScoreHistory()');
  });

  it('tracks score on tick', () => {
    // tick case comes after event case in the switch
    const tickStart = js.indexOf("case 'tick':");
    const tickEnd = js.indexOf('break;', tickStart);
    const tickSection = js.substring(tickStart, tickEnd);
    expect(tickSection).toContain('trackScoreHistory()');
  });

  it('tracks score on leaderboard:update event', () => {
    const lbSection = js.substring(
      js.indexOf("case 'leaderboard:update':"),
      js.indexOf("case 'alliance:formed':")
    );
    expect(lbSection).toContain('trackScoreHistory()');
  });
});

describe('spectator JS - sparklineSVG', () => {
  it('defines sparklineSVG function', () => {
    expect(js).toContain('function sparklineSVG(data, color)');
  });

  it('returns empty string for insufficient data', () => {
    expect(js).toContain('data.length < 2) return \'\'');
  });

  it('creates SVG with sparkline class', () => {
    expect(js).toContain('class="sparkline"');
  });

  it('uses polyline for sparkline rendering', () => {
    expect(js).toContain('<polyline');
    expect(js).toContain("stroke-width=\"1.5\"");
  });

  it('normalizes data points to SVG viewBox', () => {
    expect(js).toContain('var range = max - min || 1');
  });

  it('sparklines appear in leaderboard score cells', () => {
    expect(js).toContain('sparklineSVG(history, color)');
  });
});

describe('spectator JS - toast notifications', () => {
  it('defines showToast function', () => {
    expect(js).toContain('function showToast(message, type)');
  });

  it('references toast-container element', () => {
    expect(js).toContain("getElementById('toast-container')");
  });

  it('creates toast with proper class name', () => {
    expect(js).toContain("'toast toast-' + (type || 'info')");
  });

  it('auto-removes toast after timeout', () => {
    expect(js).toContain('setTimeout');
    expect(js).toContain("toast.style.opacity = '0'");
  });

  it('limits max visible toasts to 5', () => {
    expect(js).toContain('toastContainer.children.length > 5');
    expect(js).toContain('toastContainer.removeChild(toastContainer.firstChild)');
  });

  it('shows toast for territory:claimed events', () => {
    expect(js).toContain("showToast(shortKey(event.claimedBy) + ' claimed '");
  });

  it('shows toast for structure:built events', () => {
    expect(js).toContain("showToast(shortKey(event.builtBy) + ' built '");
  });

  it('shows toast for player:joined events', () => {
    expect(js).toContain("showToast(shortKey(event.pubkeyHex) + ' joined'");
  });

  it('shows toast for alliance:formed events', () => {
    expect(js).toContain("showToast(event.allianceName + ' alliance formed!'");
  });

  it('uses correct toast types for each event', () => {
    // claim toast
    const claimLine = js.substring(
      js.indexOf("' claimed ' + event.nodeId"),
      js.indexOf("' claimed ' + event.nodeId") + 60
    );
    expect(claimLine).toContain("'claim'");

    // build toast
    const buildLine = js.substring(
      js.indexOf("' built ' + event.structure"),
      js.indexOf("' built ' + event.structure") + 60
    );
    expect(buildLine).toContain("'build'");
  });
});

describe('spectator JS - leaderboard re-render on update', () => {
  it('calls renderLeaderboard on leaderboard:update event', () => {
    const section = js.substring(
      js.indexOf("case 'leaderboard:update':"),
      js.indexOf("case 'alliance:formed':")
    );
    expect(section).toContain('renderLeaderboard()');
  });
});
