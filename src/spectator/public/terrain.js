/**
 * terrain.js - Photorealistic terrain renderer for The Drift spectator UI
 *
 * Renders a satellite/high-end-RTS style top-down view of the game world.
 * Think Google Earth meets Civilization 6: natural terrain variation, proper
 * lighting, multi-scale detail, and subtle animations.
 *
 * Usage:
 *   const renderer = new TerrainRenderer(document.getElementById('terrain-canvas'));
 *   renderer.render(world, selectedSector, getBotColor);
 *   renderer.startAnimation();
 *
 * Exposes window.TerrainRenderer.
 */

(function (global) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Seeded deterministic hash / multi-octave noise
  // ---------------------------------------------------------------------------

  function hash(x, y, seed) {
    var h = (seed | 0) ^ 0x9e3779b9;
    h = Math.imul(h ^ (x | 0), 0x85ebca6b);
    h = Math.imul(h ^ (y | 0), 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h = h ^ (h >>> 15);
    return (h & 0x7fffffff) / 0x7fffffff;
  }

  // Smooth value noise - bilinear interpolation between hashed grid cells
  function smoothNoise(px, py, seed) {
    var ix = Math.floor(px);
    var iy = Math.floor(py);
    var fx = px - ix;
    var fy = py - iy;
    // Cubic hermite smoothstep
    var ux = fx * fx * (3 - 2 * fx);
    var uy = fy * fy * (3 - 2 * fy);
    var a = hash(ix,     iy,     seed);
    var b = hash(ix + 1, iy,     seed);
    var c = hash(ix,     iy + 1, seed);
    var d = hash(ix + 1, iy + 1, seed);
    return a + (b - a) * ux + (c - a) * uy + (b - a + d - c) * ux * uy;
  }

  // Multi-octave fractal noise - natural variation at multiple scales
  function fbm(px, py, seed, octaves) {
    var value = 0;
    var amp = 0.5;
    var freq = 1;
    var norm = 0;
    octaves = octaves || 4;
    for (var i = 0; i < octaves; i++) {
      value += smoothNoise(px * freq, py * freq, seed + i * 53) * amp;
      norm  += amp;
      amp   *= 0.5;
      freq  *= 2.1;
    }
    return value / norm;
  }

  // ---------------------------------------------------------------------------
  // Color utilities
  // ---------------------------------------------------------------------------

  function hexToRgb(hex) {
    var s = hex.charAt(0) === '#' ? hex.slice(1) : hex;
    if (s.length === 3) s = s[0]+s[0]+s[1]+s[1]+s[2]+s[2];
    return {
      r: parseInt(s.slice(0, 2), 16),
      g: parseInt(s.slice(2, 4), 16),
      b: parseInt(s.slice(4, 6), 16)
    };
  }

  function rgb(r, g, b) {
    return 'rgb(' + (r|0) + ',' + (g|0) + ',' + (b|0) + ')';
  }

  function rgba(r, g, b, a) {
    return 'rgba(' + (r|0) + ',' + (g|0) + ',' + (b|0) + ',' + a + ')';
  }

  function lerpColor(r1, g1, b1, r2, g2, b2, t) {
    return {
      r: r1 + (r2 - r1) * t,
      g: g1 + (g2 - g1) * t,
      b: b1 + (b2 - b1) * t
    };
  }

  // Vary a color channel by noise amount (adds richness/realism)
  function varyChannel(base, amount, noise) {
    return Math.max(0, Math.min(255, base + (noise * 2 - 1) * amount));
  }

  // ---------------------------------------------------------------------------
  // Terrain painters - each writes to an offscreen canvas
  // Each painter uses the sector coords as a unique seed so terrains are
  // deterministic but every sector looks different.
  // ---------------------------------------------------------------------------

  // Shared helper: draw a soft shadow beneath a raised feature
  function drawShadow(ctx, cx, cy, rx, ry, alpha) {
    var sg = ctx.createRadialGradient(cx + rx * 0.3, cy + ry * 0.3, 0, cx, cy, Math.max(rx, ry) * 1.2);
    sg.addColorStop(0, rgba(0, 0, 0, alpha));
    sg.addColorStop(1, rgba(0, 0, 0, 0));
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.ellipse(cx + rx * 0.25, cy + ry * 0.25, rx * 1.3, ry * 1.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  var TERRAIN_PAINTERS = {

    // -------------------------------------------------------------------------
    // PLAINS - aerial photography of grassland / farmland
    // -------------------------------------------------------------------------
    plains: function (ctx, w, h, sx, sy) {
      var seed = (sx * 7919 + sy * 6271 + 1) | 0;
      var W = w, H = h;

      // 1. Base soil / grass gradient - varies per sector
      var baseHue = 0.3 + hash(sx, sy, seed + 1) * 0.15; // green to yellow-green
      var baseR = Math.round(55  + baseHue * 30);
      var baseG = Math.round(100 + baseHue * 55);
      var baseB = Math.round(30  + baseHue * 15);

      var baseGrad = ctx.createLinearGradient(0, 0, W * 0.7, H);
      baseGrad.addColorStop(0,   rgb(baseR - 15, baseG - 20, baseB));
      baseGrad.addColorStop(0.4, rgb(baseR,      baseG,      baseB));
      baseGrad.addColorStop(0.7, rgb(baseR + 10, baseG + 15, baseB + 5));
      baseGrad.addColorStop(1,   rgb(baseR - 5,  baseG - 10, baseB));
      ctx.fillStyle = baseGrad;
      ctx.fillRect(0, 0, W, H);

      // 2. Large-scale field variation blobs (50-90px) - patches of different grass types
      for (var fi = 0; fi < 18; fi++) {
        var fx  = hash(fi, 0, seed) * W;
        var fy  = hash(fi, 1, seed) * H;
        var frx = 30 + hash(fi, 2, seed) * 55;
        var fry = frx * (0.5 + hash(fi, 3, seed) * 0.6);
        var fang = hash(fi, 4, seed) * Math.PI;
        var ftype = hash(fi, 5, seed);

        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(fang);

        var fg;
        if (ftype < 0.3) {
          // Dry/pale grass patch
          fg = ctx.createRadialGradient(0, 0, 0, 0, 0, frx);
          fg.addColorStop(0, rgba(145, 160, 65, 0.45));
          fg.addColorStop(0.6, rgba(140, 155, 60, 0.25));
          fg.addColorStop(1, rgba(140, 155, 60, 0));
        } else if (ftype < 0.6) {
          // Lush dark green
          fg = ctx.createRadialGradient(0, 0, 0, 0, 0, frx);
          fg.addColorStop(0, rgba(20, 85, 20, 0.5));
          fg.addColorStop(0.6, rgba(25, 90, 25, 0.3));
          fg.addColorStop(1, rgba(25, 90, 25, 0));
        } else {
          // Mid green variation
          fg = ctx.createRadialGradient(0, 0, 0, 0, 0, frx);
          fg.addColorStop(0, rgba(70, 140, 40, 0.35));
          fg.addColorStop(1, rgba(70, 140, 40, 0));
        }
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.ellipse(0, 0, frx, fry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 3. Field boundary lines - natural paths, slightly lighter
      ctx.save();
      ctx.strokeStyle = rgba(160, 175, 80, 0.2);
      ctx.lineWidth = 1.5;
      for (var pi2 = 0; pi2 < 6; pi2++) {
        var px1 = hash(pi2, 10, seed) * W;
        var py1 = hash(pi2, 11, seed) * H;
        var px2 = hash(pi2, 12, seed) * W;
        var py2 = hash(pi2, 13, seed) * H;
        var pmx = (px1 + px2) / 2 + (hash(pi2, 14, seed) - 0.5) * 60;
        var pmy = (py1 + py2) / 2 + (hash(pi2, 15, seed) - 0.5) * 60;
        ctx.beginPath();
        ctx.moveTo(px1, py1);
        ctx.quadraticCurveTo(pmx, pmy, px2, py2);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Tree clusters (irregular dark green clumps) - drawn back to front
      var treeCount = 5 + Math.round(hash(sx + 1, sy, seed) * 7);
      for (var ti = 0; ti < treeCount; ti++) {
        var tcx = hash(ti, 20, seed) * W;
        var tcy = hash(ti, 21, seed) * H;
        var clusterR = 12 + hash(ti, 22, seed) * 22;
        var treeN = 3 + Math.round(hash(ti, 23, seed) * 5);

        // Shadow beneath the cluster
        drawShadow(ctx, tcx + clusterR * 0.2, tcy + clusterR * 0.2, clusterR * 1.1, clusterR * 0.8, 0.28);

        // Individual trees in cluster
        for (var tj = 0; tj < treeN; tj++) {
          var angle = (tj / treeN) * Math.PI * 2 + hash(ti, tj + 30, seed) * 1.0;
          var dist  = hash(ti, tj + 40, seed) * clusterR * 0.65;
          var trx   = tcx + Math.cos(angle) * dist;
          var try_  = tcy + Math.sin(angle) * dist;
          var trr   = 5 + hash(ti, tj + 50, seed) * 9;

          // Tree canopy - dark green blob
          var tg = ctx.createRadialGradient(trx - trr * 0.25, try_ - trr * 0.25, 0, trx, try_, trr);
          tg.addColorStop(0, rgba(30, 95, 20, 0.92));
          tg.addColorStop(0.5, rgba(20, 75, 15, 0.85));
          tg.addColorStop(0.85, rgba(15, 60, 10, 0.6));
          tg.addColorStop(1, rgba(10, 50, 5, 0));
          ctx.fillStyle = tg;
          ctx.beginPath();
          ctx.arc(trx, try_, trr, 0, Math.PI * 2);
          ctx.fill();

          // Top-left highlight (lit from top-left)
          ctx.fillStyle = rgba(80, 160, 40, 0.18);
          ctx.beginPath();
          ctx.arc(trx - trr * 0.3, try_ - trr * 0.3, trr * 0.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Fine detail - scattered grass texture strokes
      ctx.save();
      for (var gi = 0; gi < 120; gi++) {
        var gx  = hash(gi, 60, seed) * W;
        var gy  = hash(gi, 61, seed) * H;
        var glen = 3 + hash(gi, 62, seed) * 7;
        var gang = -Math.PI * 0.5 + (hash(gi, 63, seed) - 0.5) * 0.8; // mostly upright
        var gc  = hash(gi, 64, seed);
        ctx.globalAlpha = 0.12 + gc * 0.08;
        ctx.strokeStyle = gc > 0.5 ? rgba(100, 170, 50, 1) : rgba(50, 110, 25, 1);
        ctx.lineWidth = 0.7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx + Math.cos(gang) * glen, gy + Math.sin(gang) * glen);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    },

    // -------------------------------------------------------------------------
    // VOLCANIC - dark basalt with glowing lava flows, satellite heat view
    // -------------------------------------------------------------------------
    volcanic: function (ctx, w, h, sx, sy) {
      var seed = (sx * 5381 + sy * 9001 + 2) | 0;
      var W = w, H = h;

      // 1. Dark basalt base - very dark gray/charcoal, slight variation
      var bg = ctx.createRadialGradient(W * 0.35, H * 0.35, 0, W * 0.5, H * 0.5, W * 0.85);
      bg.addColorStop(0,   rgb(28, 22, 20));
      bg.addColorStop(0.4, rgb(22, 16, 14));
      bg.addColorStop(0.8, rgb(16, 11, 9));
      bg.addColorStop(1,   rgb(12, 8,  6));
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // 2. Cooled lava / rock texture patches - slightly lighter dark gray
      for (var ri = 0; ri < 35; ri++) {
        var rx  = hash(ri, 0, seed) * W;
        var ry  = hash(ri, 1, seed) * H;
        var rrx = 8 + hash(ri, 2, seed) * 22;
        var rry = rrx * (0.4 + hash(ri, 3, seed) * 0.5);
        var rang = hash(ri, 4, seed) * Math.PI;
        var rval = hash(ri, 5, seed);

        ctx.save();
        ctx.translate(rx, ry);
        ctx.rotate(rang);
        var rg = ctx.createRadialGradient(0, 0, 0, 0, 0, rrx);
        if (rval > 0.6) {
          // Rough cooled basalt - slightly lighter
          rg.addColorStop(0, rgba(45, 35, 30, 0.65));
          rg.addColorStop(0.7, rgba(38, 28, 24, 0.4));
          rg.addColorStop(1, rgba(38, 28, 24, 0));
        } else {
          // Very dark slag patch
          rg.addColorStop(0, rgba(12, 8, 6, 0.8));
          rg.addColorStop(0.6, rgba(10, 6, 4, 0.5));
          rg.addColorStop(1, rgba(10, 6, 4, 0));
        }
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.ellipse(0, 0, rrx, rry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 3. Main lava flows - bezier curves with bright core, dark outer edge
      // These are the STATIC base; animation layer adds glow pulse on top
      var flowCount = 4 + Math.round(hash(sx, sy + 1, seed) * 5);
      for (var li = 0; li < flowCount; li++) {
        var lx0 = hash(li, 10, seed) * W;
        var ly0 = hash(li, 11, seed) * H;
        // Lava flows tend downward (gravity) - bias end point lower/wider
        var lx3 = lx0 + (hash(li, 12, seed) - 0.4) * W * 0.65;
        var ly3 = ly0 + (0.2 + hash(li, 13, seed) * 0.6) * H * 0.7;
        var lcp1x = lx0 + (hash(li, 14, seed) - 0.5) * W * 0.3;
        var lcp1y = ly0 + hash(li, 15, seed) * H * 0.35;
        var lcp2x = lx3 + (hash(li, 16, seed) - 0.5) * W * 0.3;
        var lcp2y = ly3 - hash(li, 17, seed) * H * 0.25;
        var lwidth = 2 + hash(li, 18, seed) * 5;

        // Outer dark-red edge
        ctx.save();
        ctx.strokeStyle = rgba(90, 15, 5, 0.7);
        ctx.lineWidth = lwidth + 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(lx0, ly0);
        ctx.bezierCurveTo(lcp1x, lcp1y, lcp2x, lcp2y, lx3, ly3);
        ctx.stroke();
        ctx.restore();

        // Mid orange
        ctx.save();
        ctx.strokeStyle = rgba(200, 60, 5, 0.8);
        ctx.lineWidth = lwidth + 1;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(lx0, ly0);
        ctx.bezierCurveTo(lcp1x, lcp1y, lcp2x, lcp2y, lx3, ly3);
        ctx.stroke();
        ctx.restore();

        // Bright yellow-white core
        ctx.save();
        ctx.strokeStyle = rgba(255, 200, 80, 0.9);
        ctx.lineWidth = Math.max(1, lwidth - 2);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(lx0, ly0);
        ctx.bezierCurveTo(lcp1x, lcp1y, lcp2x, lcp2y, lx3, ly3);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Volcanic vents / hot spots - bright radial glow
      var ventCount = 2 + Math.round(hash(sx + 2, sy, seed) * 4);
      for (var vi = 0; vi < ventCount; vi++) {
        var vx  = hash(vi, 30, seed) * W;
        var vy  = hash(vi, 31, seed) * H;
        var vr  = 8 + hash(vi, 32, seed) * 14;

        // Outer red glow
        var vg1 = ctx.createRadialGradient(vx, vy, 0, vx, vy, vr * 2.5);
        vg1.addColorStop(0, rgba(200, 50, 0, 0.5));
        vg1.addColorStop(0.4, rgba(140, 25, 0, 0.25));
        vg1.addColorStop(1, rgba(80, 10, 0, 0));
        ctx.fillStyle = vg1;
        ctx.beginPath();
        ctx.arc(vx, vy, vr * 2.5, 0, Math.PI * 2);
        ctx.fill();

        // Hot center - yellow/white
        var vg2 = ctx.createRadialGradient(vx, vy, 0, vx, vy, vr);
        vg2.addColorStop(0, rgba(255, 240, 160, 0.95));
        vg2.addColorStop(0.3, rgba(255, 160, 20, 0.85));
        vg2.addColorStop(0.7, rgba(220, 60, 5, 0.6));
        vg2.addColorStop(1, rgba(160, 20, 0, 0));
        ctx.fillStyle = vg2;
        ctx.beginPath();
        ctx.arc(vx, vy, vr, 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. Surface cracks in cooled lava - subtle dark lines
      ctx.save();
      ctx.strokeStyle = rgba(8, 4, 2, 0.6);
      ctx.lineWidth = 0.8;
      for (var ci3 = 0; ci3 < 30; ci3++) {
        var csx = hash(ci3, 40, seed) * W;
        var csy = hash(ci3, 41, seed) * H;
        var cex = csx + (hash(ci3, 42, seed) - 0.5) * 35;
        var cey = csy + (hash(ci3, 43, seed) - 0.5) * 35;
        ctx.beginPath();
        ctx.moveTo(csx, csy);
        ctx.lineTo(cex, cey);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    },

    // -------------------------------------------------------------------------
    // CRYSTALLINE - frozen alien landscape, ice and crystal formations
    // -------------------------------------------------------------------------
    crystalline: function (ctx, w, h, sx, sy) {
      var seed = (sx * 3571 + sy * 4999 + 3) | 0;
      var W = w, H = h;

      // 1. Ice base - pale blue-white with subtle depth gradient
      var iceGrad = ctx.createLinearGradient(0, 0, W * 0.6, H);
      iceGrad.addColorStop(0,   rgb(195, 215, 235));
      iceGrad.addColorStop(0.3, rgb(185, 205, 228));
      iceGrad.addColorStop(0.6, rgb(175, 198, 222));
      iceGrad.addColorStop(1,   rgb(168, 192, 218));
      ctx.fillStyle = iceGrad;
      ctx.fillRect(0, 0, W, H);

      // 2. Subsurface depth variation - blue tones where ice is thicker
      for (var di = 0; di < 20; di++) {
        var dx  = hash(di, 0, seed) * W;
        var dy  = hash(di, 1, seed) * H;
        var dr  = 20 + hash(di, 2, seed) * 40;
        var dg  = ctx.createRadialGradient(dx, dy, 0, dx, dy, dr);
        var dv  = hash(di, 3, seed);
        if (dv > 0.5) {
          // Deep blue pocket - thicker ice
          dg.addColorStop(0, rgba(120, 165, 210, 0.55));
          dg.addColorStop(1, rgba(120, 165, 210, 0));
        } else {
          // Lighter surface area
          dg.addColorStop(0, rgba(230, 240, 250, 0.45));
          dg.addColorStop(1, rgba(230, 240, 250, 0));
        }
        ctx.fillStyle = dg;
        ctx.beginPath();
        ctx.ellipse(dx, dy, dr, dr * (0.5 + hash(di, 4, seed) * 0.5), hash(di, 5, seed) * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Crevasses - dark blue meandering lines
      ctx.save();
      for (var ci4 = 0; ci4 < 12; ci4++) {
        var cr1x = hash(ci4, 10, seed) * W;
        var cr1y = hash(ci4, 11, seed) * H;
        var cr2x = cr1x + (hash(ci4, 12, seed) - 0.5) * W * 0.6;
        var cr2y = cr1y + (hash(ci4, 13, seed) - 0.5) * H * 0.6;
        var crmx = (cr1x + cr2x) / 2 + (hash(ci4, 14, seed) - 0.5) * 30;
        var crmy = (cr1y + cr2y) / 2 + (hash(ci4, 15, seed) - 0.5) * 30;
        var crw  = 1 + hash(ci4, 16, seed) * 2.5;

        // Crevasse shadow (offset dark)
        ctx.strokeStyle = rgba(60, 90, 140, 0.6);
        ctx.lineWidth = crw + 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cr1x + 1, cr1y + 1);
        ctx.quadraticCurveTo(crmx + 1, crmy + 1, cr2x + 1, cr2y + 1);
        ctx.stroke();

        // Crevasse core
        ctx.strokeStyle = rgba(80, 115, 170, 0.85);
        ctx.lineWidth = crw;
        ctx.beginPath();
        ctx.moveTo(cr1x, cr1y);
        ctx.quadraticCurveTo(crmx, crmy, cr2x, cr2y);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Crystal formations - sharp faceted shapes with proper lighting
      // Light source: top-left
      var crystalCount = 8 + Math.round(hash(sx, sy + 2, seed) * 12);
      for (var xi = 0; xi < crystalCount; xi++) {
        var xcx  = hash(xi, 20, seed) * W;
        var xcy  = hash(xi, 21, seed) * H;
        var xh   = 10 + hash(xi, 22, seed) * 28;  // crystal height
        var xw2  = 3  + hash(xi, 23, seed) * 8;   // half-width at base
        var xang = hash(xi, 24, seed) * Math.PI * 2; // rotation
        var xhue = hash(xi, 25, seed);  // color variant

        // Shadow first
        drawShadow(ctx, xcx, xcy, xw2 * 1.5, xw2 * 0.8, 0.2);

        ctx.save();
        ctx.translate(xcx, xcy);
        ctx.rotate(xang);

        // Pick crystal color: clear white, pale blue, or pale lavender
        var xr, xg, xb;
        if (xhue < 0.35) {
          xr = 200; xg = 225; xb = 245; // blue-white
        } else if (xhue < 0.65) {
          xr = 210; xg = 195; xb = 240; // pale lavender
        } else {
          xr = 230; xg = 240; xb = 250; // near-white
        }

        // Body of crystal - elongated diamond
        var xtip = -xh;
        var xbase = xh * 0.25;
        var xface = ctx.createLinearGradient(-xw2, xtip, xw2, xbase);
        // Top face (lit) to bottom face (shadowed)
        xface.addColorStop(0, rgba(Math.min(255, xr + 30), Math.min(255, xg + 30), Math.min(255, xb + 20), 0.9));
        xface.addColorStop(0.4, rgba(xr, xg, xb, 0.85));
        xface.addColorStop(1, rgba(xr - 40, xg - 40, xb - 20, 0.6));
        ctx.fillStyle = xface;

        ctx.beginPath();
        ctx.moveTo(0, xtip);           // tip
        ctx.lineTo(xw2, 0);            // right shoulder
        ctx.lineTo(xw2 * 0.6, xbase);  // base right
        ctx.lineTo(-xw2 * 0.6, xbase); // base left
        ctx.lineTo(-xw2, 0);           // left shoulder
        ctx.closePath();
        ctx.fill();

        // Left face highlight (top-left light)
        ctx.fillStyle = rgba(255, 255, 255, 0.25);
        ctx.beginPath();
        ctx.moveTo(0, xtip);
        ctx.lineTo(-xw2, 0);
        ctx.lineTo(-xw2 * 0.6, xbase);
        ctx.lineTo(0, xbase * 0.5);
        ctx.closePath();
        ctx.fill();

        // Right face (in shadow)
        ctx.fillStyle = rgba(xr - 60, xg - 60, xb - 30, 0.3);
        ctx.beginPath();
        ctx.moveTo(0, xtip);
        ctx.lineTo(xw2, 0);
        ctx.lineTo(xw2 * 0.6, xbase);
        ctx.lineTo(0, xbase * 0.5);
        ctx.closePath();
        ctx.fill();

        // Facet edge lines - subtle
        ctx.strokeStyle = rgba(255, 255, 255, 0.35);
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(0, xtip);
        ctx.lineTo(xw2, 0);
        ctx.lineTo(xw2 * 0.6, xbase);
        ctx.lineTo(-xw2 * 0.6, xbase);
        ctx.lineTo(-xw2, 0);
        ctx.closePath();
        ctx.stroke();

        ctx.restore();

        // Subtle subsurface glow
        var xgg = ctx.createRadialGradient(xcx, xcy, 0, xcx, xcy, xh * 0.6);
        xgg.addColorStop(0, rgba(xr, xg, xb, 0.15));
        xgg.addColorStop(1, rgba(xr, xg, xb, 0));
        ctx.fillStyle = xgg;
        ctx.beginPath();
        ctx.arc(xcx, xcy, xh * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. Frost / ice texture at the surface - fine detail
      ctx.save();
      ctx.globalAlpha = 0.12;
      for (var fri = 0; fri < 80; fri++) {
        var frx2 = hash(fri, 50, seed) * W;
        var fry2 = hash(fri, 51, seed) * H;
        var frl  = 4 + hash(fri, 52, seed) * 10;
        var fra  = hash(fri, 53, seed) * Math.PI * 2;
        ctx.strokeStyle = rgba(220, 235, 255, 1);
        ctx.lineWidth = 0.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(frx2, fry2);
        ctx.lineTo(frx2 + Math.cos(fra) * frl, fry2 + Math.sin(fra) * frl);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // 6. Specular ice surface highlights - tiny bright spots
      for (var si2 = 0; si2 < 25; si2++) {
        var shx = hash(si2, 60, seed) * W;
        var shy = hash(si2, 61, seed) * H;
        var shr = 1 + hash(si2, 62, seed) * 2.5;
        var shg = ctx.createRadialGradient(shx - shr * 0.3, shy - shr * 0.3, 0, shx, shy, shr);
        shg.addColorStop(0, rgba(255, 255, 255, 0.8));
        shg.addColorStop(1, rgba(255, 255, 255, 0));
        ctx.fillStyle = shg;
        ctx.beginPath();
        ctx.arc(shx, shy, shr, 0, Math.PI * 2);
        ctx.fill();
      }
    },

    // -------------------------------------------------------------------------
    // BARREN - Mars / Sahara from satellite, dunes, rocks, cracked earth
    // -------------------------------------------------------------------------
    barren: function (ctx, w, h, sx, sy) {
      var seed = (sx * 8209 + sy * 2833 + 4) | 0;
      var W = w, H = h;

      // 1. Sandy base with subtle color variation
      var sandR = 175 + Math.round(hash(sx, sy, seed + 10) * 30);
      var sandG = 145 + Math.round(hash(sx + 1, sy, seed + 10) * 25);
      var sandB = 90  + Math.round(hash(sx, sy + 1, seed + 10) * 20);

      var sandGrad = ctx.createLinearGradient(0, 0, W, H * 0.8);
      sandGrad.addColorStop(0,   rgb(sandR - 15, sandG - 12, sandB - 8));
      sandGrad.addColorStop(0.4, rgb(sandR,      sandG,      sandB));
      sandGrad.addColorStop(0.7, rgb(sandR + 12, sandG + 10, sandB + 5));
      sandGrad.addColorStop(1,   rgb(sandR - 8,  sandG - 6,  sandB - 3));
      ctx.fillStyle = sandGrad;
      ctx.fillRect(0, 0, W, H);

      // 2. Large sand dune shapes - curved bands showing wind direction
      var windAngle = hash(sx, sy, seed + 20) * Math.PI * 0.5 + Math.PI * 0.1; // NE wind bias
      var duneSpacing = 18 + hash(sx, sy + 2, seed) * 25;
      var duneOffset = hash(sx + 3, sy, seed) * duneSpacing;
      ctx.save();
      for (var duni = 0; duni < 20; duni++) {
        var dt = (duni * duneSpacing + duneOffset);
        // Project along wind-perpendicular direction
        var dpx = -Math.sin(windAngle) * dt;
        var dpy =  Math.cos(windAngle) * dt;

        // Dune crest (slightly brighter and higher)
        var duneBright = rgba(Math.min(255, sandR + 20), Math.min(255, sandG + 18), Math.min(255, sandB + 10), 0.22);
        var duneDark   = rgba(Math.max(0, sandR - 25), Math.max(0, sandG - 20), Math.max(0, sandB - 12), 0.20);

        // Draw as a thick translucent line perpendicular to wind
        var nx2 = Math.cos(windAngle);
        var ny2 = Math.sin(windAngle);

        // Extend line across full canvas
        var extLen = Math.max(W, H) * 2;
        var lx0 = W * 0.5 + dpx - nx2 * extLen;
        var ly0 = H * 0.5 + dpy - ny2 * extLen;
        var lx1 = W * 0.5 + dpx + nx2 * extLen;
        var ly1 = H * 0.5 + dpy + ny2 * extLen;

        // Wave the line slightly for natural dune shape
        ctx.strokeStyle = duneBright;
        ctx.lineWidth = 2.5 + hash(duni, 0, seed) * 3.5;
        ctx.lineCap = 'butt';
        ctx.globalAlpha = 0.5 + hash(duni, 1, seed) * 0.3;
        ctx.beginPath();
        ctx.moveTo(lx0, ly0);
        ctx.lineTo(lx1, ly1);
        ctx.stroke();

        // Shadow on lee side
        ctx.strokeStyle = duneDark;
        ctx.lineWidth = 1.5;
        ctx.globalAlpha = 0.4;
        ctx.beginPath();
        ctx.moveTo(lx0 + Math.cos(windAngle) * 4, ly0 + Math.sin(windAngle) * 4);
        ctx.lineTo(lx1 + Math.cos(windAngle) * 4, ly1 + Math.sin(windAngle) * 4);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // 3. Cracked earth pattern in flatter areas
      // Create polygon-style cracks using a network of short lines
      ctx.save();
      ctx.strokeStyle = rgba(Math.max(0, sandR - 50), Math.max(0, sandG - 42), Math.max(0, sandB - 28), 0.55);
      ctx.lineWidth = 0.8;
      for (var ki = 0; ki < 50; ki++) {
        var kx1 = hash(ki, 0, seed) * W;
        var ky1 = hash(ki, 1, seed) * H;
        var klen = 8 + hash(ki, 2, seed) * 20;
        var kang = hash(ki, 3, seed) * Math.PI * 2;

        // Main crack
        var kx2 = kx1 + Math.cos(kang) * klen;
        var ky2 = ky1 + Math.sin(kang) * klen;
        var kmx = (kx1 + kx2) * 0.5 + (hash(ki, 4, seed) - 0.5) * 8;
        var kmy = (ky1 + ky2) * 0.5 + (hash(ki, 5, seed) - 0.5) * 8;

        ctx.beginPath();
        ctx.moveTo(kx1, ky1);
        ctx.quadraticCurveTo(kmx, kmy, kx2, ky2);
        ctx.stroke();

        // Branch crack (50% chance)
        if (hash(ki, 6, seed) > 0.5) {
          var blen = klen * 0.4;
          var bang = kang + (hash(ki, 7, seed) - 0.5) * 2.0;
          var bmx  = kmx + (hash(ki, 8, seed) - 0.5) * 5;
          var bmy  = kmy + (hash(ki, 9, seed) - 0.5) * 5;
          ctx.beginPath();
          ctx.moveTo(kmx, kmy);
          ctx.quadraticCurveTo(bmx, bmy, kmx + Math.cos(bang) * blen, kmy + Math.sin(bang) * blen);
          ctx.stroke();
        }
      }
      ctx.restore();

      // 4. Rock outcrops - irregular clusters with shadow
      var rockClusterCount = 3 + Math.round(hash(sx + 1, sy + 1, seed) * 5);
      for (var rci = 0; rci < rockClusterCount; rci++) {
        var rcx = hash(rci, 20, seed) * W;
        var rcy = hash(rci, 21, seed) * H;
        var rcr = 10 + hash(rci, 22, seed) * 20;
        var rckN = 3 + Math.round(hash(rci, 23, seed) * 5);

        // Cluster shadow
        drawShadow(ctx, rcx + rcr * 0.25, rcy + rcr * 0.25, rcr * 1.2, rcr * 0.9, 0.3);

        // Individual rocks
        for (var rki = 0; rki < rckN; rki++) {
          var rkang = (rki / rckN) * Math.PI * 2 + hash(rci, rki + 30, seed) * 1.5;
          var rkdist = hash(rci, rki + 40, seed) * rcr * 0.7;
          var rkx = rcx + Math.cos(rkang) * rkdist;
          var rky = rcy + Math.sin(rkang) * rkdist;
          var rkrx = 3 + hash(rci, rki + 50, seed) * 9;
          var rkry = rkrx * (0.45 + hash(rci, rki + 60, seed) * 0.4);
          var rkRot = hash(rci, rki + 70, seed) * Math.PI;

          // Rock body - warm brown/gray tones
          var rkColor = hash(rci, rki + 80, seed);
          var rkR = sandR - 45 + Math.round(rkColor * 25);
          var rkG = sandG - 40 + Math.round(rkColor * 20);
          var rkB = sandB - 25 + Math.round(rkColor * 15);

          var rkg = ctx.createRadialGradient(rkx - rkrx * 0.3, rky - rkry * 0.3, 0, rkx, rky, Math.max(rkrx, rkry));
          rkg.addColorStop(0, rgba(Math.min(255, rkR + 20), Math.min(255, rkG + 18), Math.min(255, rkB + 10), 0.92));
          rkg.addColorStop(0.5, rgba(rkR, rkG, rkB, 0.88));
          rkg.addColorStop(1, rgba(Math.max(0, rkR - 25), Math.max(0, rkG - 20), Math.max(0, rkB - 12), 0.5));

          ctx.save();
          ctx.translate(rkx, rky);
          ctx.rotate(rkRot);
          ctx.fillStyle = rkg;
          ctx.beginPath();
          ctx.ellipse(0, 0, rkrx, rkry, 0, 0, Math.PI * 2);
          ctx.fill();

          // Rock shadow on right/bottom face
          ctx.fillStyle = rgba(0, 0, 0, 0.22);
          ctx.beginPath();
          ctx.ellipse(rkrx * 0.2, rkry * 0.25, rkrx * 0.7, rkry * 0.6, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // 5. Dried river bed - a meandering lighter line
      if (hash(sx + 5, sy + 5, seed) > 0.35) {
        ctx.save();
        ctx.strokeStyle = rgba(Math.min(255, sandR + 18), Math.min(255, sandG + 15), Math.min(255, sandB + 10), 0.5);
        ctx.lineWidth = 4 + hash(sx, sy + 3, seed) * 6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        var rx0 = hash(0, 90, seed) * W * 0.4;
        var ry0 = hash(1, 90, seed) * H;
        var rx3 = W * 0.6 + hash(2, 90, seed) * W * 0.4;
        var ry3 = hash(3, 90, seed) * H;
        var rc1x = hash(4, 90, seed) * W;
        var rc1y = hash(5, 90, seed) * H;
        var rc2x = hash(6, 90, seed) * W;
        var rc2y = hash(7, 90, seed) * H;
        ctx.beginPath();
        ctx.moveTo(rx0, ry0);
        ctx.bezierCurveTo(rc1x, rc1y, rc2x, rc2y, rx3, ry3);
        ctx.stroke();
        ctx.restore();
      }

      // 6. Scattered small rocks casting tiny shadows
      for (var srk = 0; srk < 35; srk++) {
        var srkx = hash(srk, 100, seed) * W;
        var srky = hash(srk, 101, seed) * H;
        var srkr = 1.2 + hash(srk, 102, seed) * 2.5;

        // Tiny shadow
        ctx.fillStyle = rgba(0, 0, 0, 0.25);
        ctx.beginPath();
        ctx.ellipse(srkx + srkr * 0.5, srky + srkr * 0.4, srkr * 1.3, srkr * 0.7, 0, 0, Math.PI * 2);
        ctx.fill();

        // Rock
        var srkV = hash(srk, 103, seed);
        ctx.fillStyle = rgba(
          Math.max(0, sandR - 35 + srkV * 20),
          Math.max(0, sandG - 30 + srkV * 18),
          Math.max(0, sandB - 18 + srkV * 10),
          0.9
        );
        ctx.beginPath();
        ctx.arc(srkx, srky, srkr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  // ---------------------------------------------------------------------------
  // Particle / animation systems - lightweight, only dynamic layer
  // ---------------------------------------------------------------------------

  function makeParticles(type, w, h, seed) {
    var count = { volcanic: 22, crystalline: 18, plains: 20, barren: 12 }[type] || 10;
    var particles = [];
    for (var i = 0; i < count; i++) {
      particles.push(spawnParticle(type, w, h, seed, i, true));
    }
    return particles;
  }

  function spawnParticle(type, w, h, seed, idx, init) {
    var lt = init ? hash(idx, 99, seed) : 1.0;
    if (type === 'volcanic') {
      // Embers rising from vents / lava
      return {
        x:    hash(idx, 0, seed) * w,
        y:    init ? hash(idx, 1, seed) * h : h + 2,
        vx:   (hash(idx, 2, seed) - 0.5) * 0.5,
        vy:   -(0.35 + hash(idx, 3, seed) * 0.55),
        life: lt,
        size: 0.8 + hash(idx, 4, seed) * 1.4,
        heat: hash(idx, 5, seed)  // 0=dark red, 1=bright orange
      };
    } else if (type === 'crystalline') {
      // Rare sparkle points
      return {
        x:     hash(idx, 0, seed) * w,
        y:     hash(idx, 1, seed) * h,
        life:  lt,
        phase: hash(idx, 2, seed) * Math.PI * 2,
        size:  0.6 + hash(idx, 3, seed) * 1.2,
        color: Math.floor(hash(idx, 4, seed) * 3) // 0=blue,1=lavender,2=white
      };
    } else if (type === 'plains') {
      // Wind shimmer on grass
      return {
        x:     hash(idx, 0, seed) * w,
        y:     hash(idx, 1, seed) * h,
        phase: hash(idx, 2, seed) * Math.PI * 2,
        amp:   0.6 + hash(idx, 3, seed) * 1.4
      };
    } else if (type === 'barren') {
      // Dust wisps drifting on wind
      return {
        x:     init ? hash(idx, 0, seed) * w : -3,
        y:     hash(idx, 1, seed) * h,
        vy:    (hash(idx, 2, seed) - 0.5) * 0.12,
        vx:    0.18 + hash(idx, 3, seed) * 0.32,
        life:  lt,
        size:  0.8 + hash(idx, 4, seed) * 1.2,
        alpha: 0.10 + hash(idx, 5, seed) * 0.18
      };
    }
    return null;
  }

  function updateParticles(parts, type, w, h, seed, dt) {
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p) continue;
      if (type === 'volcanic') {
        p.x += p.vx * dt * 0.055;
        p.y += p.vy * dt * 0.055;
        p.life -= dt * 0.00035;
        if (p.life <= 0 || p.y < -5) parts[i] = spawnParticle(type, w, h, seed + i * 3, i, false);
      } else if (type === 'crystalline') {
        p.life -= dt * 0.00025;
        if (p.life <= 0) {
          var np = spawnParticle(type, w, h, seed + i * 7, i, false);
          np.x = hash(i + (Date.now() / 2000 | 0), 77, seed) * w;
          np.y = hash(i + (Date.now() / 2000 | 0), 78, seed) * h;
          np.life = 1;
          parts[i] = np;
        }
      } else if (type === 'barren') {
        p.x += p.vx * dt * 0.055;
        p.y += p.vy * dt * 0.055;
        p.life -= dt * 0.0002;
        if (p.life <= 0 || p.x > w + 5) parts[i] = spawnParticle(type, w, h, seed + i * 5, i, false);
      }
    }
  }

  function drawParticles(ctx, parts, type, t) {
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p) continue;

      if (type === 'volcanic') {
        var lifeAlpha = Math.min(1, p.life * 3) * 0.8;
        // Hot ember color
        var er = 180 + Math.round(p.heat * 60);
        var eg = 50  + Math.round(p.heat * 100);
        ctx.globalAlpha = lifeAlpha;
        ctx.fillStyle = rgba(er, eg, 0, 1);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        // Ember glow - soft
        ctx.globalAlpha = lifeAlpha * 0.3;
        var emg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 4);
        emg.addColorStop(0, rgba(er, eg, 0, 0.5));
        emg.addColorStop(1, rgba(er, eg, 0, 0));
        ctx.fillStyle = emg;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 4, 0, Math.PI * 2);
        ctx.fill();

      } else if (type === 'crystalline') {
        // Very rare sparkle - only visible when sine peaks high
        var spk = Math.pow(Math.max(0, Math.sin(t * 0.0025 + p.phase)), 4);
        if (spk < 0.4) { ctx.globalAlpha = 1; continue; }
        var sparkColors = [rgba(150, 200, 255, 1), rgba(200, 175, 255, 1), rgba(240, 245, 255, 1)];
        ctx.globalAlpha = spk * 0.85;
        ctx.fillStyle = sparkColors[p.color];
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * spk, 0, Math.PI * 2);
        ctx.fill();
        // Cross gleam only at peak
        if (spk > 0.75) {
          ctx.globalAlpha = spk * 0.4;
          ctx.strokeStyle = sparkColors[p.color];
          ctx.lineWidth = 0.5;
          var fl = p.size * 5 * spk;
          ctx.beginPath();
          ctx.moveTo(p.x - fl, p.y); ctx.lineTo(p.x + fl, p.y);
          ctx.moveTo(p.x, p.y - fl); ctx.lineTo(p.x, p.y + fl);
          ctx.stroke();
        }

      } else if (type === 'plains') {
        // Extremely subtle wind-driven grass shimmer
        var ws = Math.sin(t * 0.0012 + p.phase) * p.amp;
        ctx.globalAlpha = 0.09;
        ctx.strokeStyle = rgba(110, 185, 55, 1);
        ctx.lineWidth = 0.7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + ws * 0.6, p.y - 4);
        ctx.stroke();

      } else if (type === 'barren') {
        // Dust wisp
        ctx.globalAlpha = p.alpha * Math.min(1, p.life * 4);
        ctx.fillStyle = rgba(185, 158, 110, 1);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------------------
  // Volcanic animation layer - pulsing lava on top of cached terrain base
  // ---------------------------------------------------------------------------

  function drawVolcanicAnim(ctx, sector, rect, t) {
    var seed = (sector.coords.x * 5381 + sector.coords.y * 9001 + 2) | 0;
    var W = rect.w, H = rect.h;
    var flowCount = 4 + Math.round(hash(sector.coords.x, sector.coords.y + 1, seed) * 5);

    for (var li = 0; li < flowCount; li++) {
      var lx0 = hash(li, 10, seed) * W;
      var ly0 = hash(li, 11, seed) * H;
      var lx3 = lx0 + (hash(li, 12, seed) - 0.4) * W * 0.65;
      var ly3 = ly0 + (0.2 + hash(li, 13, seed) * 0.6) * H * 0.7;
      var lcp1x = lx0 + (hash(li, 14, seed) - 0.5) * W * 0.3;
      var lcp1y = ly0 + hash(li, 15, seed) * H * 0.35;
      var lcp2x = lx3 + (hash(li, 16, seed) - 0.5) * W * 0.3;
      var lcp2y = ly3 - hash(li, 17, seed) * H * 0.25;

      var phase  = hash(li, 30, seed) * Math.PI * 2;
      var bright = 0.4 + 0.6 * Math.abs(Math.sin(t * 0.0007 + phase));

      // Glow on the lava core - brightens and dims
      ctx.save();
      ctx.globalAlpha = bright * 0.55;
      ctx.shadowColor = rgba(255, 120, 0, 0.9);
      ctx.shadowBlur  = 6;
      ctx.strokeStyle = rgba(255, Math.round(180 + bright * 60), 30, 1);
      ctx.lineWidth = 1.5 + hash(li, 18, seed) * 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(rect.x + lx0, rect.y + ly0);
      ctx.bezierCurveTo(
        rect.x + lcp1x, rect.y + lcp1y,
        rect.x + lcp2x, rect.y + lcp2y,
        rect.x + lx3,   rect.y + ly3
      );
      ctx.stroke();
      ctx.restore();
    }

    // Vent heat shimmer - subtle brightness pulse on vent spots
    var ventCount = 2 + Math.round(hash(sector.coords.x + 2, sector.coords.y, seed) * 4);
    for (var vi = 0; vi < ventCount; vi++) {
      var vx = hash(vi, 30, seed) * W + rect.x;
      var vy = hash(vi, 31, seed) * H + rect.y;
      var vr = 8 + hash(vi, 32, seed) * 14;
      var vp = 0.3 + 0.7 * Math.abs(Math.sin(t * 0.0013 + vi * 1.7));

      ctx.save();
      ctx.globalAlpha = vp * 0.45;
      var vhg = ctx.createRadialGradient(vx, vy, 0, vx, vy, vr * 1.8);
      vhg.addColorStop(0, rgba(255, 240, 120, 0.9));
      vhg.addColorStop(0.3, rgba(255, 140, 20, 0.6));
      vhg.addColorStop(1, rgba(200, 40, 0, 0));
      ctx.fillStyle = vhg;
      ctx.beginPath();
      ctx.arc(vx, vy, vr * 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------------------
  // Node rendering - strategic installation style
  // ---------------------------------------------------------------------------

  var RESOURCE_COLORS = {
    CRYSTAL: { r: 100, g: 200, b: 220 },
    ORE:     { r: 200, g: 140, b: 40  },
    PLASMA:  { r: 170, g: 100, b: 230 }
  };

  function drawNode(ctx, node, nx, ny, nr, t, getBotColor) {
    var res   = RESOURCE_COLORS[node.resource] || RESOURCE_COLORS.CRYSTAL;
    var owned = !!node.owner;
    var pulse = 0.5 + 0.5 * Math.sin(t * 0.0018 + nx * 0.4 + ny * 0.3);

    // Cleared platform area - subtle flattened ground
    var platformGrad = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr);
    platformGrad.addColorStop(0, rgba(200, 195, 185, 0.3));
    platformGrad.addColorStop(0.7, rgba(180, 175, 165, 0.12));
    platformGrad.addColorStop(1, rgba(160, 155, 145, 0));
    ctx.fillStyle = platformGrad;
    ctx.beginPath();
    ctx.arc(nx, ny, nr, 0, Math.PI * 2);
    ctx.fill();

    if (owned) {
      // Claimed: tactical base with owner color marker
      var oc = hexToRgb(getBotColor(node.owner));

      // Ownership platform ring - solid perimeter
      ctx.save();
      ctx.strokeStyle = rgba(oc.r, oc.g, oc.b, 0.75);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(nx, ny, nr * 0.82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Center flag/marker - colored dot
      var markerGrad = ctx.createRadialGradient(nx - nr * 0.08, ny - nr * 0.08, 0, nx, ny, nr * 0.28);
      markerGrad.addColorStop(0, rgba(Math.min(255, oc.r + 50), Math.min(255, oc.g + 50), Math.min(255, oc.b + 50), 0.95));
      markerGrad.addColorStop(0.6, rgba(oc.r, oc.g, oc.b, 0.85));
      markerGrad.addColorStop(1, rgba(Math.max(0, oc.r - 40), Math.max(0, oc.g - 40), Math.max(0, oc.b - 40), 0.6));
      ctx.fillStyle = markerGrad;
      ctx.beginPath();
      ctx.arc(nx, ny, nr * 0.28, 0, Math.PI * 2);
      ctx.fill();

      // Very slow ownership pulse - just a subtle ring expansion
      var pr = nr * 0.82 + pulse * nr * 0.18;
      ctx.save();
      ctx.globalAlpha = (1 - pulse) * 0.35;
      ctx.strokeStyle = rgba(oc.r, oc.g, oc.b, 1);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(nx, ny, pr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

    } else {
      // Unclaimed: resource indicator dot - subtle, natural
      var resAlpha = 0.25 + pulse * 0.2;
      var rdg = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr * 0.3);
      rdg.addColorStop(0, rgba(res.r, res.g, res.b, resAlpha));
      rdg.addColorStop(0.6, rgba(res.r, res.g, res.b, resAlpha * 0.4));
      rdg.addColorStop(1, rgba(res.r, res.g, res.b, 0));
      ctx.fillStyle = rdg;
      ctx.beginPath();
      ctx.arc(nx, ny, nr * 0.3, 0, Math.PI * 2);
      ctx.fill();

      // Small center dot
      ctx.fillStyle = rgba(res.r, res.g, res.b, 0.5 + pulse * 0.3);
      ctx.beginPath();
      ctx.arc(nx, ny, nr * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Structures on top
    if (node.structures && node.structures.length > 0) {
      for (var si = 0; si < node.structures.length; si++) {
        ctx.save();
        drawStructure(ctx, node.structures[si], nx, ny, nr, t, si, node.structures.length);
        ctx.restore();
      }
    }

    // --- Tactical label below node ---
    drawNodeLabel(ctx, node, nx, ny, nr, owned, getBotColor);
  }

  var RESOURCE_SHORT = { CRYSTAL: 'CRY', ORE: 'ORE', PLASMA: 'PLS' };
  var STRUCTURE_ICONS = {
    extractor: '\u2692',   // ⚒
    refinery: '\u2697',    // ⚗
    beacon: '\u2609',      // ☉
    wall: '\u2B1C',        // ⬜ (shield-like)
    teleporter: '\u29BF'   // ⦿
  };

  function drawNodeLabel(ctx, node, nx, ny, nr, owned, getBotColor) {
    ctx.save();

    var res = RESOURCE_SHORT[node.resource] || '???';
    var rc = RESOURCE_COLORS[node.resource] || RESOURCE_COLORS.CRYSTAL;

    // Build label lines
    var line1 = res;
    if (owned) {
      line1 = res + ' \u2022 ' + node.owner.slice(0, 6); // • short owner
    }
    var line2 = '';
    if (node.structures && node.structures.length > 0) {
      var parts = [];
      for (var i = 0; i < node.structures.length; i++) {
        var s = node.structures[i];
        var icon = STRUCTURE_ICONS[s.type] || '?';
        var label = icon;
        if (s.level > 1) label += s.level;
        parts.push(label);
      }
      line2 = parts.join(' ');
    }

    var fontSize = Math.max(7, Math.min(11, nr * 0.36));
    ctx.font = fontSize + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    var w1 = ctx.measureText(line1).width;
    var w2 = line2 ? ctx.measureText(line2).width : 0;
    var padX = 5;
    var padY = 2;
    var lineH = fontSize + 2;
    var lines = line2 ? 2 : 1;
    var pillW = Math.max(w1, w2) + padX * 2;
    var pillH = lineH * lines + padY * 2;
    var pillX = nx - pillW / 2;
    var pillY = ny + nr + 4;

    // Dark pill background with rounded corners
    var cornerR = 3;
    ctx.fillStyle = 'rgba(8, 10, 16, 0.72)';
    ctx.beginPath();
    ctx.moveTo(pillX + cornerR, pillY);
    ctx.lineTo(pillX + pillW - cornerR, pillY);
    ctx.quadraticCurveTo(pillX + pillW, pillY, pillX + pillW, pillY + cornerR);
    ctx.lineTo(pillX + pillW, pillY + pillH - cornerR);
    ctx.quadraticCurveTo(pillX + pillW, pillY + pillH, pillX + pillW - cornerR, pillY + pillH);
    ctx.lineTo(pillX + cornerR, pillY + pillH);
    ctx.quadraticCurveTo(pillX, pillY + pillH, pillX, pillY + pillH - cornerR);
    ctx.lineTo(pillX, pillY + cornerR);
    ctx.quadraticCurveTo(pillX, pillY, pillX + cornerR, pillY);
    ctx.closePath();
    ctx.fill();

    // Subtle border matching resource color
    ctx.strokeStyle = rgba(rc.r, rc.g, rc.b, owned ? 0.5 : 0.2);
    ctx.lineWidth = 0.5;
    ctx.stroke();

    // Line 1: resource (+ owner if claimed)
    var textY = pillY + padY;
    if (owned) {
      // Resource in resource color
      ctx.fillStyle = rgba(rc.r, rc.g, rc.b, 0.95);
      var resW = ctx.measureText(res + ' \u2022 ').width;
      var fullW = w1;
      var startX = nx - fullW / 2;
      ctx.textAlign = 'left';
      ctx.fillText(res, startX, textY);

      // Dot separator
      ctx.fillStyle = 'rgba(150, 150, 150, 0.5)';
      ctx.fillText(' \u2022 ', startX + ctx.measureText(res).width, textY);

      // Owner ID in owner color
      var oc = hexToRgb(getBotColor(node.owner));
      ctx.fillStyle = rgba(Math.min(255, oc.r + 40), Math.min(255, oc.g + 40), Math.min(255, oc.b + 40), 0.95);
      ctx.fillText(node.owner.slice(0, 6), startX + resW, textY);
      ctx.textAlign = 'center';
    } else {
      ctx.fillStyle = rgba(rc.r, rc.g, rc.b, 0.7);
      ctx.fillText(line1, nx, textY);
    }

    // Line 2: structure icons
    if (line2) {
      ctx.fillStyle = 'rgba(200, 195, 180, 0.8)';
      ctx.fillText(line2, nx, textY + lineH);
    }

    ctx.restore();
  }

  function drawStructure(ctx, st, nx, ny, nr, t, idx, total) {
    var level = st.level || 1;
    var scale = 0.28 + level * 0.10;
    var sr    = nr * scale;

    // Offset multiple structures so they don't overlap
    var sx, sy2;
    if (total === 1) {
      sx = nx; sy2 = ny;
    } else {
      var ang = ((idx / total) * Math.PI * 2) - Math.PI * 0.5;
      var dist = nr * 0.4;
      sx = nx + Math.cos(ang) * dist;
      sy2 = ny + Math.sin(ang) * dist;
    }

    ctx.translate(sx, sy2);

    switch (st.type) {
      case 'extractor':   drawExtractor(ctx, sr, t, level); break;
      case 'refinery':    drawRefinery(ctx, sr, t, level); break;
      case 'beacon':      drawBeacon(ctx, sr, t, level); break;
      case 'wall':
        ctx.translate(-sx + nx, -sy2 + ny);
        drawWall(ctx, nr, t, level);
        break;
      case 'teleporter':  drawTeleporter(ctx, sr, t, level); break;
      default:
        ctx.fillStyle = rgba(180, 180, 180, 0.7);
        ctx.beginPath();
        ctx.arc(0, 0, sr * 0.5, 0, Math.PI * 2);
        ctx.fill();
    }
  }

  // Mining derrick - top-down view of an oil/mineral derrick
  function drawExtractor(ctx, sr, t, level) {
    var rot = (t * 0.0008) % (Math.PI * 2);
    var baseSize = sr * 0.85;

    // Derrick platform base - rectangular pad
    ctx.fillStyle = rgba(80, 75, 65, 0.9);
    ctx.fillRect(-baseSize * 0.7, -baseSize * 0.5, baseSize * 1.4, baseSize);

    // Platform highlight (top-left lit)
    ctx.fillStyle = rgba(120, 115, 100, 0.45);
    ctx.fillRect(-baseSize * 0.7, -baseSize * 0.5, baseSize * 1.4, baseSize * 0.35);

    // Rotating arm (top-down view of derrick arm)
    ctx.save();
    ctx.rotate(rot);
    ctx.fillStyle = rgba(160, 130, 50, 0.9);
    ctx.fillRect(-sr * 0.08, -sr * 0.75, sr * 0.16, sr * 0.75);
    // Counterweight on opposite end
    ctx.fillStyle = rgba(90, 75, 35, 0.85);
    ctx.fillRect(-sr * 0.12, sr * 0.05, sr * 0.24, sr * 0.3);
    ctx.restore();

    // Center hub
    ctx.fillStyle = rgba(50, 45, 35, 0.95);
    ctx.beginPath();
    ctx.arc(0, 0, sr * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(180, 150, 60, 0.8);
    ctx.beginPath();
    ctx.arc(0, 0, sr * 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Level badge
    if (level > 1) {
      ctx.fillStyle = rgba(220, 185, 70, 0.85);
      ctx.font = 'bold ' + Math.round(sr * 0.55) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(level, sr * 0.7, -sr * 0.7);
    }
  }

  // Industrial refinery - connected rectangles with smoke stacks
  function drawRefinery(ctx, sr, t, level) {
    var stackCount = 1 + level;

    // Main building body
    ctx.fillStyle = rgba(65, 62, 58, 0.92);
    ctx.fillRect(-sr * 0.55, -sr * 0.3, sr * 1.1, sr * 0.6);
    // Lit face
    ctx.fillStyle = rgba(95, 90, 82, 0.4);
    ctx.fillRect(-sr * 0.55, -sr * 0.3, sr * 1.1, sr * 0.22);

    // Secondary module
    ctx.fillStyle = rgba(55, 52, 48, 0.9);
    ctx.fillRect(-sr * 0.3, -sr * 0.55, sr * 0.6, sr * 0.28);

    // Smoke stacks (top-down: just circles)
    for (var si3 = 0; si3 < stackCount; si3++) {
      var stx = -sr * 0.3 + si3 * (sr * 0.6 / Math.max(1, stackCount - 1));
      ctx.fillStyle = rgba(40, 38, 35, 0.95);
      ctx.beginPath();
      ctx.arc(stx, -sr * 0.42, sr * 0.1, 0, Math.PI * 2);
      ctx.fill();

      // Animated smoke wisp rising
      var sPhase = ((t * 0.0012 + si3 * 0.8) % 1);
      var smokeY = -sr * 0.42 - sPhase * sr * 0.7;
      var smokeR = sr * 0.08 * (1 + sPhase * 1.2);
      ctx.globalAlpha = (1 - sPhase) * 0.38;
      ctx.fillStyle = rgba(160, 155, 148, 1);
      ctx.beginPath();
      ctx.arc(stx + sr * 0.04, smokeY, smokeR, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Connection piping
    ctx.strokeStyle = rgba(90, 85, 75, 0.8);
    ctx.lineWidth = sr * 0.1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-sr * 0.35, -sr * 0.3);
    ctx.lineTo(-sr * 0.35, -sr * 0.27);
    ctx.moveTo(sr * 0.35, -sr * 0.3);
    ctx.lineTo(sr * 0.35, -sr * 0.27);
    ctx.stroke();
  }

  // Beacon / radio tower - signal rings emanating
  function drawBeacon(ctx, sr, t, level) {
    var pulse = 0.5 + 0.5 * Math.sin(t * 0.003);

    // Tower base - small square platform
    ctx.fillStyle = rgba(50, 55, 65, 0.9);
    ctx.fillRect(-sr * 0.3, -sr * 0.3, sr * 0.6, sr * 0.6);
    ctx.fillStyle = rgba(75, 80, 95, 0.5);
    ctx.fillRect(-sr * 0.3, -sr * 0.3, sr * 0.6, sr * 0.22);

    // Tower mast (center cross shape)
    ctx.fillStyle = rgba(100, 110, 130, 0.9);
    ctx.fillRect(-sr * 0.06, -sr * 0.06, sr * 0.12, sr * 0.12);

    // Signal rings - concentric, pulsing outward at intervals
    for (var ri = 0; ri < 2 + level; ri++) {
      var rPhase = (t * 0.0009 + ri / (2 + level)) % 1;
      var rr = sr * 0.5 + rPhase * sr * (1.5 + level * 0.4);
      ctx.globalAlpha = (1 - rPhase) * 0.55;
      ctx.strokeStyle = rgba(100, 160, 220, 1);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Bright center LED
    ctx.fillStyle = rgba(150, 200, 255, 0.7 + pulse * 0.3);
    ctx.beginPath();
    ctx.arc(0, 0, sr * 0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Wall - fortification perimeter around the node
  function drawWall(ctx, nr, t, level) {
    var glow  = 0.5 + 0.5 * Math.sin(t * 0.0014);
    var wallR = nr * 0.9;

    // Outer perimeter - thick segmented wall
    var segments = 12;
    var gap = 0.12;
    ctx.save();
    ctx.strokeStyle = rgba(130, 145, 165, 0.65 + level * 0.08 + glow * 0.12);
    ctx.lineWidth = 2 + level;
    ctx.lineCap = 'butt';
    for (var wi = 0; wi < segments; wi++) {
      var wa = (wi / segments) * Math.PI * 2;
      var wb = ((wi + 1 - gap) / segments) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(0, 0, wallR, wa, wb);
      ctx.stroke();
    }

    // Wall battlements (small squares at segment ends)
    ctx.fillStyle = rgba(110, 125, 145, 0.8);
    for (var bi = 0; bi < segments; bi++) {
      var ba = ((bi + 0.5) / segments) * Math.PI * 2;
      var bx = Math.cos(ba) * wallR;
      var by = Math.sin(ba) * wallR;
      ctx.fillRect(bx - 1.5, by - 1.5, 3, 3);
    }

    // Inner defensive line if level >= 2
    if (level >= 2) {
      ctx.strokeStyle = rgba(100, 115, 135, 0.4);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, wallR * 0.82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // Teleporter - glowing portal pad with swirl
  function drawTeleporter(ctx, sr, t, level) {
    var rot = (t * 0.0012) % (Math.PI * 2);

    // Portal pad base
    var padGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, sr * 0.7);
    padGrad.addColorStop(0, rgba(90, 30, 150, 0.85));
    padGrad.addColorStop(0.5, rgba(60, 20, 110, 0.6));
    padGrad.addColorStop(1, rgba(30, 10, 70, 0));
    ctx.fillStyle = padGrad;
    ctx.beginPath();
    ctx.arc(0, 0, sr * 0.7, 0, Math.PI * 2);
    ctx.fill();

    // Swirling arcs
    ctx.save();
    ctx.rotate(rot);
    var arcCount = 3 + level;
    for (var ai = 0; ai < arcCount; ai++) {
      var aa = (ai / arcCount) * Math.PI * 2;
      var ab = aa + Math.PI * (0.55 + level * 0.08);
      ctx.strokeStyle = rgba(170, 90, 250, 0.75);
      ctx.lineWidth = 1.2 + level * 0.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, sr * 0.5, aa, ab);
      ctx.stroke();
    }
    ctx.restore();

    // Center vortex glow
    var vg = ctx.createRadialGradient(0, 0, 0, 0, 0, sr * 0.28);
    vg.addColorStop(0, rgba(220, 160, 255, 0.9));
    vg.addColorStop(0.5, rgba(150, 70, 230, 0.5));
    vg.addColorStop(1, rgba(80, 20, 160, 0));
    ctx.fillStyle = vg;
    ctx.beginPath();
    ctx.arc(0, 0, sr * 0.28, 0, Math.PI * 2);
    ctx.fill();

    // Outer ring
    ctx.strokeStyle = rgba(180, 100, 255, 0.55);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(0, 0, sr * 0.65, 0, Math.PI * 2);
    ctx.stroke();
  }

  // ---------------------------------------------------------------------------
  // Flash effects
  // ---------------------------------------------------------------------------

  function FlashEffect(coords, color, duration) {
    this.coords   = coords;
    this.color    = color;
    this.duration = duration || 900;
    this.elapsed  = 0;
  }

  FlashEffect.prototype.update = function (dt) {
    this.elapsed += dt;
    return this.elapsed < this.duration;
  };

  FlashEffect.prototype.alpha = function () {
    var t = this.elapsed / this.duration;
    if (t < 0.12) return t / 0.12;
    return Math.pow(1 - (t - 0.12) / 0.88, 1.4);
  };

  // ---------------------------------------------------------------------------
  // TerrainRenderer - main class
  // ---------------------------------------------------------------------------

  function TerrainRenderer(canvas) {
    this.canvas           = canvas;
    this.ctx              = canvas.getContext('2d');
    this.dpr              = window.devicePixelRatio || 1;
    this._terrainCache    = {};  // key "x,y" -> { canvas, w, h, dirty }
    this._particles       = {};  // key "x,y" -> Array<Particle>
    this._seeds           = {};  // key "x,y" -> Number
    this._world           = null;
    this._selectedSector  = null;
    this._getBotColor     = null;
    this._hoverSector     = null;
    this._rafId           = null;
    this._lastTime        = 0;
    this._time            = 0;
    this._running         = false;
    this._flashes         = [];

    this.resize();

    this._onResize    = this.resize.bind(this);
    this._onMouseMove = this._handleMouseMove.bind(this);
    this._onMouseLeave = this._handleMouseLeave.bind(this);
    window.addEventListener('resize', this._onResize);
    canvas.addEventListener('mousemove', this._onMouseMove);
    canvas.addEventListener('mouseleave', this._onMouseLeave);
  }

  TerrainRenderer.prototype.destroy = function () {
    this.stopAnimation();
    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('mousemove', this._onMouseMove);
    this.canvas.removeEventListener('mouseleave', this._onMouseLeave);
  };

  // ---------------------------------------------------------------------------
  // Layout helpers
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype._computeLayout = function () {
    if (!this._world || !this._world.sectors || this._world.sectors.length === 0) return null;
    var sectors = this._world.sectors;
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (var i = 0; i < sectors.length; i++) {
      var c = sectors[i].coords;
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
    }
    var cols  = maxX - minX + 1;
    var rows  = maxY - minY + 1;
    var W     = this.canvas.width  / this.dpr;
    var H     = this.canvas.height / this.dpr;
    return { minX: minX, minY: minY, cols: cols, rows: rows,
             cellW: W / cols, cellH: H / rows, W: W, H: H };
  };

  TerrainRenderer.prototype._sectorRect = function (layout, sx, sy) {
    return {
      x: (sx - layout.minX) * layout.cellW,
      y: (sy - layout.minY) * layout.cellH,
      w: layout.cellW,
      h: layout.cellH
    };
  };

  // ---------------------------------------------------------------------------
  // Terrain cache
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype._ensureTerrainCache = function (sector, w, h) {
    var key   = sector.coords.x + ',' + sector.coords.y;
    var entry = this._terrainCache[key];
    var rw    = Math.round(w);
    var rh    = Math.round(h);

    if (entry && entry.w === rw && entry.h === rh && !entry.dirty) {
      return entry.canvas;
    }

    var oc  = document.createElement('canvas');
    oc.width  = rw;
    oc.height = rh;
    var oct = oc.getContext('2d');

    var terrain = sector.terrain || 'barren';
    var painter = TERRAIN_PAINTERS[terrain] || TERRAIN_PAINTERS.barren;
    painter(oct, rw, rh, sector.coords.x, sector.coords.y);

    this._terrainCache[key] = { canvas: oc, w: rw, h: rh, dirty: false };

    if (!this._particles[key]) {
      var seed = (sector.coords.x * 7919 + sector.coords.y * 6271) | 0;
      this._seeds[key]     = seed;
      this._particles[key] = makeParticles(terrain, rw, rh, seed);
    }

    return oc;
  };

  TerrainRenderer.prototype._markDirty = function (key) {
    if (this._terrainCache[key]) this._terrainCache[key].dirty = true;
  };

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype.render = function (world, selectedSector, getBotColor) {
    if (world && world.sectors) {
      var self = this;
      world.sectors.forEach(function (s) {
        var key = s.coords.x + ',' + s.coords.y;
        if (!self._terrainCache[key] || (s._cachedTerrain && s._cachedTerrain !== s.terrain)) {
          self._markDirty(key);
        }
        s._cachedTerrain = s.terrain;
      });
    }
    this._world          = world;
    this._selectedSector = selectedSector;
    this._getBotColor    = getBotColor;
    this._drawFrame(this._time || 0, 0);
  };

  TerrainRenderer.prototype.startAnimation = function () {
    if (this._running) return;
    this._running  = true;
    this._lastTime = 0;
    var self = this;
    function loop(ts) {
      if (!self._running) return;
      var dt = self._lastTime ? ts - self._lastTime : 16;
      self._lastTime = ts;
      self._time    += dt;
      self._drawFrame(self._time, dt);
      self._rafId = requestAnimationFrame(loop);
    }
    this._rafId = requestAnimationFrame(loop);
  };

  TerrainRenderer.prototype.stopAnimation = function () {
    this._running = false;
    if (this._rafId) { cancelAnimationFrame(this._rafId); this._rafId = null; }
  };

  TerrainRenderer.prototype.resize = function () {
    var dpr  = window.devicePixelRatio || 1;
    this.dpr = dpr;
    var rect = this.canvas.getBoundingClientRect();
    var w    = rect.width  || this.canvas.offsetWidth  || 600;
    var h    = rect.height || this.canvas.offsetHeight || 600;
    this.canvas.width  = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    for (var k in this._terrainCache) this._terrainCache[k].dirty = true;
    this._particles = {};
    if (this._world) this._drawFrame(this._time, 0);
  };

  TerrainRenderer.prototype.getSectorAt = function (pixelX, pixelY) {
    var layout = this._computeLayout();
    if (!layout) return null;
    var col = Math.floor(pixelX / layout.cellW);
    var row = Math.floor(pixelY / layout.cellH);
    if (col < 0 || col >= layout.cols || row < 0 || row >= layout.rows) return null;
    var sx = layout.minX + col;
    var sy = layout.minY + row;
    if (!this._world) return null;
    for (var i = 0; i < this._world.sectors.length; i++) {
      var s = this._world.sectors[i];
      if (s.coords.x === sx && s.coords.y === sy) return { x: sx, y: sy };
    }
    return null;
  };

  TerrainRenderer.prototype.flashSector = function (coords, color) {
    this._flashes.push(new FlashEffect(coords, color, 900));
  };

  // ---------------------------------------------------------------------------
  // Main draw loop
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype._drawFrame = function (t, dt) {
    var ctx    = this.ctx;
    var canvas = this.canvas;
    var dpr    = this.dpr;
    var world  = this._world;

    ctx.save();
    ctx.scale(dpr, dpr);

    var W = canvas.width  / dpr;
    var H = canvas.height / dpr;

    // Dark earth tone background for any unfilled areas
    ctx.fillStyle = '#1a1510';
    ctx.fillRect(0, 0, W, H);

    if (!world || !world.sectors || world.sectors.length === 0) {
      ctx.fillStyle = rgba(130, 120, 100, 0.5);
      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Waiting for world data...', W / 2, H / 2);
      ctx.restore();
      return;
    }

    var layout = this._computeLayout();
    if (!layout) { ctx.restore(); return; }

    var getBotColor = this._getBotColor || function () { return '#4a9fd4'; };

    // Build sector lookup map
    var sectorLookup = {};
    for (var si4 = 0; si4 < world.sectors.length; si4++) {
      var s = world.sectors[si4];
      sectorLookup[s.coords.x + ',' + s.coords.y] = s;
    }

    // Advance flash effects
    this._flashes = this._flashes.filter(function (f) { return f.update(dt); });

    var self = this;

    // Draw sectors
    for (var gy = layout.minY; gy <= layout.minY + layout.rows - 1; gy++) {
      for (var gx = layout.minX; gx <= layout.minX + layout.cols - 1; gx++) {
        var sector = sectorLookup[gx + ',' + gy];
        var rect   = self._sectorRect(layout, gx, gy);
        if (!sector) {
          self._drawUndiscoveredSector(ctx, rect, gx, gy, t);
        } else {
          self._drawSector(ctx, sector, rect, t, dt, getBotColor);
        }
      }
    }

    // Subtle grid lines (satellite map style)
    self._drawGridLines(ctx, layout, t);

    // Selection overlay
    if (self._selectedSector) {
      var selKey = self._selectedSector.x + ',' + self._selectedSector.y;
      if (sectorLookup[selKey]) {
        var selRect = self._sectorRect(layout, self._selectedSector.x, self._selectedSector.y);
        self._drawSelectionOverlay(ctx, selRect, t);
      }
    }

    // Hover overlay - very subtle
    if (self._hoverSector) {
      var hovRect = self._sectorRect(layout, self._hoverSector.x, self._hoverSector.y);
      ctx.save();
      ctx.globalAlpha = 0.06;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(hovRect.x + 1, hovRect.y + 1, hovRect.w - 2, hovRect.h - 2);
      ctx.restore();
    }

    // Flash overlays
    self._flashes.forEach(function (flash) {
      var fr = self._sectorRect(layout, flash.coords.x, flash.coords.y);
      var fa = flash.alpha();
      ctx.save();
      ctx.globalAlpha = fa * 0.4;
      ctx.fillStyle = flash.color;
      ctx.fillRect(fr.x + 1, fr.y + 1, fr.w - 2, fr.h - 2);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = fa * 0.8;
      ctx.strokeStyle = flash.color;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(fr.x + 2, fr.y + 2, fr.w - 4, fr.h - 4);
      ctx.restore();
    });

    ctx.restore();
  };

  // ---------------------------------------------------------------------------
  // Per-sector draw
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype._drawSector = function (ctx, sector, rect, t, dt, getBotColor) {
    var key     = sector.coords.x + ',' + sector.coords.y;
    var terrain = sector.terrain || 'barren';

    // Draw cached terrain base
    var tc = this._ensureTerrainCache(sector, rect.w, rect.h);
    ctx.drawImage(tc, rect.x, rect.y, rect.w, rect.h);

    // Particles (clipped to sector bounds)
    var parts = this._particles[key];
    var seed  = this._seeds[key];
    if (parts) {
      if (dt > 0) updateParticles(parts, terrain, Math.round(rect.w), Math.round(rect.h), seed, dt);
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.w, rect.h);
      ctx.clip();
      ctx.translate(rect.x, rect.y);
      drawParticles(ctx, parts, terrain, t);
      ctx.restore();
    }

    // Volcanic lava animation layer
    if (terrain === 'volcanic') {
      drawVolcanicAnim(ctx, sector, rect, t);
    }

    // Nodes
    if (sector.nodes && sector.nodes.length > 0) {
      this._drawNodes(ctx, sector, rect, t, getBotColor);
    }

    // --- Sector header label: terrain name + coordinates ---
    ctx.save();
    var labelFont = Math.max(9, Math.min(13, rect.w * 0.035));
    var coordFont = Math.max(8, labelFont - 1);
    var terrainName = terrain.charAt(0).toUpperCase() + terrain.slice(1);
    var coordStr = '(' + sector.coords.x + ',' + sector.coords.y + ')';

    ctx.font = 'bold ' + labelFont + 'px sans-serif';
    var tnW = ctx.measureText(terrainName).width;
    ctx.font = coordFont + 'px sans-serif';
    var coW = ctx.measureText(coordStr).width;
    var hPadX = 6, hPadY = 3, hGap = 6;
    var hPillW = tnW + hGap + coW + hPadX * 2;
    var hPillH = labelFont + hPadY * 2;
    var hPillX = rect.x + 6;
    var hPillY = rect.y + 6;
    var hCr = 3;

    // Pill background
    ctx.fillStyle = 'rgba(8, 10, 16, 0.6)';
    ctx.beginPath();
    ctx.moveTo(hPillX + hCr, hPillY);
    ctx.lineTo(hPillX + hPillW - hCr, hPillY);
    ctx.quadraticCurveTo(hPillX + hPillW, hPillY, hPillX + hPillW, hPillY + hCr);
    ctx.lineTo(hPillX + hPillW, hPillY + hPillH - hCr);
    ctx.quadraticCurveTo(hPillX + hPillW, hPillY + hPillH, hPillX + hPillW - hCr, hPillY + hPillH);
    ctx.lineTo(hPillX + hCr, hPillY + hPillH);
    ctx.quadraticCurveTo(hPillX, hPillY + hPillH, hPillX, hPillY + hPillH - hCr);
    ctx.lineTo(hPillX, hPillY + hCr);
    ctx.quadraticCurveTo(hPillX, hPillY, hPillX + hCr, hPillY);
    ctx.closePath();
    ctx.fill();

    // Terrain name
    var terrainColors = { plains: '#7cc46a', volcanic: '#e85830', crystalline: '#70b8e0', barren: '#c4a86a' };
    ctx.font = 'bold ' + labelFont + 'px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = terrainColors[terrain] || '#c8c0b0';
    ctx.fillText(terrainName, hPillX + hPadX, hPillY + hPillH / 2);

    // Coordinates
    ctx.font = coordFont + 'px sans-serif';
    ctx.fillStyle = 'rgba(160, 155, 145, 0.7)';
    ctx.fillText(coordStr, hPillX + hPadX + tnW + hGap, hPillY + hPillH / 2);
    ctx.restore();
  };

  TerrainRenderer.prototype._drawNodes = function (ctx, sector, rect, t, getBotColor) {
    var nodes = sector.nodes;
    var count = nodes.length;
    if (count === 0) return;

    var cols    = Math.ceil(Math.sqrt(count));
    var rows    = Math.ceil(count / cols);
    var marginX = rect.w * 0.14;
    var marginY = rect.h * 0.18;
    var innerW  = rect.w - marginX * 2;
    var innerH  = rect.h - marginY * 2;
    var nodeR   = Math.min(innerW / cols, innerH / rows) * 0.34;

    for (var ni = 0; ni < count; ni++) {
      var col = ni % cols;
      var row = Math.floor(ni / cols);
      var nx  = rect.x + marginX + (col + 0.5) * (innerW / cols);
      var ny  = rect.y + marginY + (row + 0.5) * (innerH / rows);
      ctx.save();
      drawNode(ctx, nodes[ni], nx, ny, nodeR, t, getBotColor);
      ctx.restore();
    }
  };

  // ---------------------------------------------------------------------------
  // Undiscovered sector - fog of war
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype._drawUndiscoveredSector = function (ctx, rect, gx, gy, t) {
    // Dark terrain-colored fog
    ctx.fillStyle = '#0e0c09';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

    // Very subtle dot grid
    ctx.save();
    var dotAlpha = 0.06 + 0.03 * Math.sin(t * 0.0008 + gx * 0.9 + gy * 0.6);
    ctx.globalAlpha = dotAlpha;
    ctx.fillStyle = '#5a4e3c';
    var spacing = 14;
    for (var dx = rect.x + 7; dx < rect.x + rect.w - 4; dx += spacing) {
      for (var dy = rect.y + 7; dy < rect.y + rect.h - 4; dy += spacing) {
        ctx.beginPath();
        ctx.arc(dx, dy, 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // Subtle question mark
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = '#7a6a50';
    ctx.font = 'bold ' + Math.round(rect.h * 0.32) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', rect.x + rect.w / 2, rect.y + rect.h / 2);
    ctx.restore();

    // Coords label
    ctx.save();
    ctx.font = '9px sans-serif';
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = '#7a6a50';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('(' + gx + ',' + gy + ')', rect.x + 4, rect.y + 4);
    ctx.restore();
  };

  // ---------------------------------------------------------------------------
  // Grid lines - satellite map style, very subtle
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype._drawGridLines = function (ctx, layout, t) {
    var W = layout.W;
    var H = layout.H;
    ctx.save();

    // Thin, semi-transparent lines only - no glow
    ctx.globalAlpha = 0.18;
    ctx.strokeStyle = '#8a7a60';
    ctx.lineWidth   = 0.8;
    ctx.setLineDash([]);

    for (var col = 1; col < layout.cols; col++) {
      var lx = col * layout.cellW;
      ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx, H); ctx.stroke();
    }
    for (var row = 1; row < layout.rows; row++) {
      var ly = row * layout.cellH;
      ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(W, ly); ctx.stroke();
    }

    ctx.restore();
  };

  // ---------------------------------------------------------------------------
  // Selection overlay - tactical corner brackets, thin cyan border
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype._drawSelectionOverlay = function (ctx, rect, t) {
    var pulse = 0.65 + 0.35 * Math.sin(t * 0.0028);
    ctx.save();

    // Very subtle interior tint
    ctx.globalAlpha = 0.05 * pulse;
    ctx.fillStyle = '#00c8ff';
    ctx.fillRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);

    // Thin border - no shadow/glow
    ctx.globalAlpha = 0.75 * pulse;
    ctx.strokeStyle = '#00c8ff';
    ctx.lineWidth   = 1.5;
    ctx.strokeRect(rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2);

    // Corner brackets - tactical style
    ctx.globalAlpha = 0.95 * pulse;
    ctx.strokeStyle = '#00d8ff';
    ctx.lineWidth   = 2;
    var blen = Math.min(rect.w, rect.h) * 0.15;
    var corners = [
      { cx: rect.x + 1,          cy: rect.y + 1,          dx:  1, dy:  1 },
      { cx: rect.x + rect.w - 1, cy: rect.y + 1,          dx: -1, dy:  1 },
      { cx: rect.x + 1,          cy: rect.y + rect.h - 1, dx:  1, dy: -1 },
      { cx: rect.x + rect.w - 1, cy: rect.y + rect.h - 1, dx: -1, dy: -1 }
    ];
    corners.forEach(function (c) {
      ctx.beginPath();
      ctx.moveTo(c.cx + c.dx * blen, c.cy);
      ctx.lineTo(c.cx, c.cy);
      ctx.lineTo(c.cx, c.cy + c.dy * blen);
      ctx.stroke();
    });

    ctx.restore();
  };

  // ---------------------------------------------------------------------------
  // Mouse interaction
  // ---------------------------------------------------------------------------

  TerrainRenderer.prototype._handleMouseMove = function (evt) {
    var rect   = this.canvas.getBoundingClientRect();
    var px     = evt.clientX - rect.left;
    var py     = evt.clientY - rect.top;
    this._hoverSector = this.getSectorAt(px, py);
  };

  TerrainRenderer.prototype._handleMouseLeave = function () {
    this._hoverSector = null;
  };

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  global.TerrainRenderer = TerrainRenderer;

}(window));
