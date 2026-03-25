/**
 * Tests for sector cell flash animations in spectator UI (session 18).
 *
 * Covers:
 * - CSS animation keyframes (claim, decay, build)
 * - JS flashSector() helper
 * - Event handlers triggering flash on claim/build/decay
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const publicDir = join(process.cwd(), 'src', 'spectator', 'public');
const css = readFileSync(join(publicDir, 'style.css'), 'utf-8');
const js = readFileSync(join(publicDir, 'app.js'), 'utf-8');

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

describe('spectator CSS - sector flash animations', () => {
  it('has claim-flash class and keyframes', () => {
    expect(css).toContain('.sector-cell.claim-flash');
    expect(css).toContain('@keyframes claimFlash');
  });

  it('claim flash uses green color', () => {
    const section = css.substring(
      css.indexOf('@keyframes claimFlash'),
      css.indexOf('@keyframes claimFlash') + 200
    );
    expect(section).toContain('rgba(16, 185, 129');
    expect(section).toContain('var(--accent-green)');
  });

  it('has decay-flash class and keyframes', () => {
    expect(css).toContain('.sector-cell.decay-flash');
    expect(css).toContain('@keyframes decayFlash');
  });

  it('decay flash uses red color', () => {
    const section = css.substring(
      css.indexOf('@keyframes decayFlash'),
      css.indexOf('@keyframes decayFlash') + 200
    );
    expect(section).toContain('rgba(239, 68, 68');
    expect(section).toContain('var(--accent-red)');
  });

  it('has build-flash class and keyframes', () => {
    expect(css).toContain('.sector-cell.build-flash');
    expect(css).toContain('@keyframes buildFlash');
  });

  it('build flash uses blue color', () => {
    const section = css.substring(
      css.indexOf('@keyframes buildFlash'),
      css.indexOf('@keyframes buildFlash') + 200
    );
    expect(section).toContain('rgba(59, 130, 246');
    expect(section).toContain('var(--accent-blue)');
  });

  it('all flash animations have 0.8s duration', () => {
    expect(css).toContain('claimFlash 0.8s');
    expect(css).toContain('decayFlash 0.8s');
    expect(css).toContain('buildFlash 0.8s');
  });
});

// ---------------------------------------------------------------------------
// JavaScript
// ---------------------------------------------------------------------------

describe('spectator JS - flashSector helper', () => {
  it('defines flashSector function', () => {
    expect(js).toContain('function flashSector(coords, flashClass)');
  });

  it('queries sector cell by data attributes', () => {
    const fn = js.substring(js.indexOf('function flashSector'), js.indexOf('function flashSector') + 500);
    expect(fn).toContain("data-x=\"' + coords.x");
    expect(fn).toContain("data-y=\"' + coords.y");
  });

  it('removes all flash classes before adding new one', () => {
    const fn = js.substring(js.indexOf('function flashSector'), js.indexOf('function flashSector') + 500);
    expect(fn).toContain("classList.remove('claim-flash', 'decay-flash', 'build-flash')");
  });

  it('forces reflow to restart animation', () => {
    const fn = js.substring(js.indexOf('function flashSector'), js.indexOf('function flashSector') + 500);
    expect(fn).toContain('void cell.offsetWidth');
  });

  it('removes flash class after timeout', () => {
    const fn = js.substring(js.indexOf('function flashSector'), js.indexOf('function flashSector') + 500);
    expect(fn).toContain('setTimeout');
    expect(fn).toContain('classList.remove(flashClass)');
  });
});

describe('spectator JS - event handlers call flashSector', () => {
  it('applyClaimEvent flashes with claim-flash', () => {
    const fn = js.substring(js.indexOf('function applyClaimEvent'), js.indexOf('function applyBuildEvent'));
    expect(fn).toContain("flashSector(e.sector, 'claim-flash')");
  });

  it('applyBuildEvent flashes with build-flash', () => {
    const fn = js.substring(js.indexOf('function applyBuildEvent'), js.indexOf('function applyDecayEvent'));
    expect(fn).toContain("flashSector(e.sector, 'build-flash')");
  });

  it('applyDecayEvent flashes with decay-flash', () => {
    const fn = js.substring(js.indexOf('function applyDecayEvent'), js.indexOf('function applyDecayEvent') + 500);
    expect(fn).toContain("flashSector(e.sector, 'decay-flash')");
  });
});
