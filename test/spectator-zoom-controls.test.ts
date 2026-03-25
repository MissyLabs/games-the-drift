/**
 * Tests for spectator UI zoom controls (session 16).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const publicDir = join(process.cwd(), 'src', 'spectator', 'public');
const html = readFileSync(join(publicDir, 'index.html'), 'utf-8');
const css = readFileSync(join(publicDir, 'style.css'), 'utf-8');
const js = readFileSync(join(publicDir, 'app.js'), 'utf-8');

describe('spectator zoom controls HTML', () => {
  it('includes zoom buttons', () => {
    expect(html).toContain('id="zoom-in"');
    expect(html).toContain('id="zoom-out"');
    expect(html).toContain('id="zoom-reset"');
  });

  it('includes zoom level display', () => {
    expect(html).toContain('id="zoom-level"');
  });

  it('includes grid viewport wrapper', () => {
    expect(html).toContain('id="grid-viewport"');
  });

  it('includes grid header with controls', () => {
    expect(html).toContain('id="grid-header"');
    expect(html).toContain('id="grid-controls"');
  });

  it('zoom buttons have tooltips', () => {
    expect(html).toContain('title="Zoom in"');
    expect(html).toContain('title="Zoom out"');
    expect(html).toContain('title="Reset zoom"');
  });
});

describe('spectator zoom controls CSS', () => {
  it('has grid-header styles', () => {
    expect(css).toContain('#grid-header');
  });

  it('has grid-controls styles', () => {
    expect(css).toContain('#grid-controls');
    expect(css).toContain('#grid-controls button');
  });

  it('has zoom-level styles', () => {
    expect(css).toContain('#zoom-level');
  });

  it('has grid-viewport overflow:auto', () => {
    expect(css).toContain('#grid-viewport');
    expect(css).toContain('overflow: auto');
  });
});

describe('spectator zoom controls JS', () => {
  it('has zoomLevel state variable', () => {
    expect(js).toContain('var zoomLevel = 1.0');
  });

  it('has applyZoom function', () => {
    expect(js).toContain('function applyZoom');
    expect(js).toContain("sectorGrid.style.transform = 'scale('");
  });

  it('zoom in increases zoom level', () => {
    expect(js).toContain('zoomLevel + 0.1');
    expect(js).toContain('Math.min(2.0');
  });

  it('zoom out decreases zoom level', () => {
    expect(js).toContain('zoomLevel - 0.1');
    expect(js).toContain('Math.max(0.3');
  });

  it('zoom reset sets to 1.0', () => {
    expect(js).toContain('zoomLevel = 1.0');
  });

  it('displays zoom percentage', () => {
    expect(js).toContain("Math.round(zoomLevel * 100) + '%'");
  });
});
