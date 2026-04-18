/**
 * The Drift - Spectator Client
 *
 * Connects to the spectator WebSocket server, renders the sector grid map,
 * leaderboard, sector details, and a live event log. Auto-reconnects on
 * disconnect.
 */

(function () {
  'use strict';

  // -----------------------------------------------------------------------
  // State
  // -----------------------------------------------------------------------

  let ws = null;
  let reconnectTimer = null;
  let reconnectDelay = 1000;
  let world = null;
  let selectedSector = null;
  /** Map from pubkeyHex -> color index */
  const botColors = new Map();
  let nextColorIndex = 0;
  var MAX_EVENTS = 200;

  /** Currently active bot filter (full pubkeyHex or 'all'). */
  var activeBotFilter = 'all';

  /** Ring buffer of the last 5 tick arrival timestamps (ms). */
  var tickTimestamps = [];
  /** Tick interval reported by the game:started event (ms), fallback 60000. */
  var knownTickInterval = 60000;
  /** Total event count for the status bar. */
  var totalEventCount = 0;
  /** Whether toast notifications are muted. */
  var toastsMuted = false;
  /** Whether the event log is paused (buffered events shown on resume). */
  var eventsPaused = false;
  /** Buffered events while paused. */
  var pausedEventBuffer = [];

  /** Command Center state. */
  var eventHistory = [];
  var EVENT_HISTORY_MAX = 500;
  var spotlightPlayer = null;
  var spotlightAutoEnabled = true;
  var leaderboardSortKey = 'overall';
  var leaderboardSortAsc = false;
  var leaderboardSearch = '';
  var playerSearch = '';
  var scrubberActive = false;
  var scrubberEvents = [];
  var scrubberIndex = -1;
  var scrubberTimer = null;
  var activityBuckets = {};
  var eventCategoryCounts = {};
  var lastTickTimestamp = 0;
  var eventSeqCounter = 0;

  // -----------------------------------------------------------------------
  // DOM references
  // -----------------------------------------------------------------------

  const connectionStatus = document.getElementById('connection-status');
  const gameStateEl = document.getElementById('game-state');
  const tickDisplay = document.getElementById('tick-display');
  const playerCount = document.getElementById('player-count');
  const sectorGrid = document.getElementById('sector-grid');
  const leaderboardBody = document.getElementById('leaderboard-body');
  const sectorDetails = document.getElementById('sector-details');
  const eventLog = document.getElementById('event-log');
  const playersList = document.getElementById('players-list');
  const alliancesList = document.getElementById('alliances-list');
  const colorLegend = document.getElementById('color-legend');
  const eventFilters = document.getElementById('event-filters');
  const zoomInBtn = document.getElementById('zoom-in');
  const zoomOutBtn = document.getElementById('zoom-out');
  const zoomResetBtn = document.getElementById('zoom-reset');
  const zoomLevelEl = document.getElementById('zoom-level');

  const threatLevelEl = document.getElementById('threat-level');
  const tickCountdownEl = document.getElementById('tick-countdown');
  const clockEl = document.getElementById('clock');
  const intelBriefing = document.getElementById('intel-briefing');
  const spotlightBanner = document.getElementById('spotlight-banner');
  const spotlightPrevBtn = document.getElementById('spotlight-prev');
  const spotlightNextBtn = document.getElementById('spotlight-next');
  const spotlightClearBtn = document.getElementById('spotlight-clear');
  const leaderboardSearchEl = document.getElementById('leaderboard-search');
  const playerSearchEl = document.getElementById('player-search');
  const scrubberRange = document.getElementById('scrubber-range');
  const scrubberStatus = document.getElementById('scrubber-status');
  const scrubberDetail = document.getElementById('scrubber-detail');
  const scrubberPrevBtn = document.getElementById('scrubber-prev');
  const scrubberNextBtn = document.getElementById('scrubber-next');
  const scrubberPlayBtn = document.getElementById('scrubber-play');
  const sectorXEl = document.getElementById('sector-x');
  const sectorYEl = document.getElementById('sector-y');
  const jumpSectorBtn = document.getElementById('jump-sector');

  /** Currently active event filter category. */
  var activeFilter = 'all';
  /** Current zoom level (1.0 = 100%). */
  var zoomLevel = 1.0;

  // -----------------------------------------------------------------------
  // Canvas terrain renderer
  // -----------------------------------------------------------------------

  var terrainCanvas = document.getElementById('terrain-canvas');
  var terrainRenderer = null;
  if (terrainCanvas && window.TerrainRenderer) {
    terrainRenderer = new TerrainRenderer(terrainCanvas);
    terrainRenderer.startAnimation();

    // Size canvas to fill viewport
    function sizeTerrainCanvas() {
      var viewport = document.getElementById('grid-viewport');
      if (viewport && terrainCanvas) {
        terrainCanvas.style.width = '100%';
        terrainCanvas.style.height = '100%';
        terrainRenderer.resize();
        if (world) terrainRenderer.render(world, selectedSector, getBotColor);
      }
    }
    window.addEventListener('resize', sizeTerrainCanvas);
    setTimeout(sizeTerrainCanvas, 100);

    // Canvas click handler for sector selection
    terrainCanvas.addEventListener('click', function (evt) {
      if (!terrainRenderer) return;
      var rect = terrainCanvas.getBoundingClientRect();
      var coords = terrainRenderer.getSectorAt(evt.clientX - rect.left, evt.clientY - rect.top);
      if (coords) {
        selectedSector = coords;
        terrainRenderer.render(world, selectedSector, getBotColor);
        renderSectorDetails(selectedSector);
        renderMinimap();
      }
    });
  }

  // -----------------------------------------------------------------------
  // WebSocket connection
  // -----------------------------------------------------------------------

  function connect() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = protocol + '//' + location.host;

    ws = new WebSocket(url);

    ws.onopen = function () {
      connectionStatus.textContent = 'Connected';
      connectionStatus.className = 'status-connected';
      reconnectDelay = 1000;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    ws.onclose = function () {
      connectionStatus.textContent = 'Reconnecting...';
      connectionStatus.className = 'status-reconnecting';
      scheduleReconnect();
    };

    ws.onerror = function () {
      /* onclose will fire next */
    };

    ws.onmessage = function (evt) {
      try {
        var msg = JSON.parse(evt.data);
        handleMessage(msg);
      } catch (e) {
        console.error('Failed to parse WebSocket message:', e);
      }
    };
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connect();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.5, 10000);
  }

  // -----------------------------------------------------------------------
  // Message handling
  // -----------------------------------------------------------------------

  function handleMessage(msg) {
    switch (msg.type) {
      case 'snapshot':
        world = msg.world;
        if (world && world.timestamp) lastTickTimestamp = world.timestamp;
        trackScoreHistory();
        trackTimeline();
        renderGrid();
        renderTeleporterLinks();
        renderAllianceLinks();
        renderMinimap();
        renderLeaderboard();
        renderPlayers();
        renderAlliances();
        renderStats();
        updateSpotlightAutoPick();
        updateSpotlightBanner();
        renderIntelBriefing();
        renderTimeline();
        updateStatusBar();
        updateClock();
        if (selectedSector) renderSectorDetails(selectedSector);
        break;

      case 'event':
        if (world) applyEvent(msg.event);
        rememberEvent(msg.event);
        addEventLogEntry(msg.event);
        updateSpotlightAutoPick();
        updateSpotlightBanner();
        renderIntelBriefing();
        break;

      case 'tick':
        if (world) {
          world.tick = msg.tick;
          world.timestamp = msg.timestamp;
        }
        if (msg.timestamp) lastTickTimestamp = msg.timestamp;
        trackScoreHistory();
        trackTimeline();
        renderTimeline();
        recordTickArrival();
        renderIntelBriefing();
        updateStatusBar();
        updateClock();
        break;
    }
  }

  function applyEvent(event) {
    switch (event.event) {
      case 'territory:claimed':
        applyClaimEvent(event);
        showToast(shortKey(event.claimedBy) + ' claimed ' + event.nodeId, 'claim');
        break;
      case 'structure:built':
        applyBuildEvent(event);
        showToast(shortKey(event.builtBy) + ' built ' + event.structure, 'build');
        break;
      case 'structure:decayed':
        applyDecayEvent(event);
        break;
      case 'player:joined':
        applyPlayerJoined(event);
        showToast(shortKey(event.pubkeyHex) + ' joined', 'join');
        break;
      case 'player:left':
      case 'player:disconnected':
        applyPlayerLeft(event);
        break;
      case 'leaderboard:update':
        applyLeaderboardUpdate(event);
        trackScoreHistory();
        renderLeaderboard();
        break;
      case 'alliance:formed':
        applyAllianceFormed(event);
        showToast(event.allianceName + ' alliance formed!', 'alliance');
        renderAllianceLinks();
        break;
      case 'map:overview':
        break; // snapshot handles this
      case 'upgrade:completed':
        applyUpgradeEvent(event);
        break;
      case 'sector:event':
        applySectorEvent(event);
        break;
      case 'sector:discovered':
        applySectorDiscovered(event);
        break;
      case 'teleport:used':
        // No state change needed, just log
        break;
    }
    updateStatusBar();
    renderStats();
  }

  /**
   * Flash a sector cell with a CSS animation class.
   * @param {object} coords - {x, y}
   * @param {string} flashClass - CSS class name ('claim-flash', 'decay-flash', 'build-flash')
   */
  function flashSector(coords, flashClass) {
    if (!coords || !animationsEnabled) return;
    if (terrainRenderer) {
      var colorMap = {
        'claim-flash': '#10b981',
        'build-flash': '#3b82f6',
        'decay-flash': '#ef4444'
      };
      terrainRenderer.flashSector(coords, colorMap[flashClass] || '#06b6d4');
    }
  }

  function applyClaimEvent(e) {
    var sector = findSector(e.sector);
    if (!sector) return;
    var node = sector.nodes.find(function (n) { return n.nodeId === e.nodeId; });
    if (node) {
      node.owner = e.claimedBy;
    }
    renderGrid();
    flashSector(e.sector, 'claim-flash');
    if (selectedSector && sectorKey(selectedSector) === sectorKey(e.sector)) {
      renderSectorDetails(selectedSector);
    }
  }

  function applyBuildEvent(e) {
    var sector = findSector(e.sector);
    if (!sector) return;
    var node = sector.nodes.find(function (n) { return n.nodeId === e.nodeId; });
    if (node) {
      node.structures.push({
        type: e.structure,
        level: e.level || 1,
        health: 100,
        buildProgress: 100
      });
    }
    renderGrid();
    flashSector(e.sector, 'build-flash');
    if (e.structure === 'teleporter') renderTeleporterLinks();
    if (selectedSector && sectorKey(selectedSector) === sectorKey(e.sector)) {
      renderSectorDetails(selectedSector);
    }
  }

  function applyDecayEvent(e) {
    var sector = findSector(e.sector);
    if (!sector) return;
    var node = sector.nodes.find(function (n) { return n.nodeId === e.nodeId; });
    if (node) {
      node.owner = null;
      node.structures = [];
    }
    renderGrid();
    flashSector(e.sector, 'decay-flash');
    if (selectedSector && sectorKey(selectedSector) === sectorKey(e.sector)) {
      renderSectorDetails(selectedSector);
    }
  }

  function applyUpgradeEvent(e) {
    var sector = findSector(e.sector);
    if (!sector) return;
    var node = sector.nodes.find(function (n) { return n.nodeId === e.nodeId; });
    if (node) {
      var st = node.structures.find(function (s) { return s.type === e.structure; });
      if (st) st.level = e.newLevel;
    }
    renderGrid();
    if (selectedSector && sectorKey(selectedSector) === sectorKey(e.sector)) {
      renderSectorDetails(selectedSector);
    }
  }

  function applyPlayerJoined(e) {
    if (!world) return;
    var exists = world.players.find(function (p) { return p.pubkeyHex === e.pubkeyHex; });
    if (!exists) {
      world.players.push({
        pubkeyHex: e.pubkeyHex,
        nodesOwned: 0,
        sectorsExplored: 0,
        inventory: {}
      });
    }
    renderPlayers();
  }

  function applyPlayerLeft(e) {
    if (!world) return;
    world.players = world.players.filter(function (p) { return p.pubkeyHex !== e.pubkeyHex; });
    renderPlayers();
  }

  function applySectorEvent(e) {
    // Sector events (storms, windfalls) don't change world state in the snapshot,
    // but they update the sector details if the affected sector is selected.
    if (selectedSector && e.sector &&
        selectedSector.x === e.sector.x && selectedSector.y === e.sector.y) {
      renderSectorDetails(selectedSector);
    }
  }

  function applySectorDiscovered(e) {
    // A new sector was discovered. If the snapshot already has sectors,
    // this is an incremental discovery beyond the initial grid.
    if (!world) return;
    if (e.sector && !findSector(e.sector)) {
      world.sectors.push({
        key: e.sector.x + ',' + e.sector.y,
        coords: { x: e.sector.x, y: e.sector.y },
        terrain: e.terrain || 'unknown',
        nodes: []
      });
      renderGrid();
    }
  }

  function applyAllianceFormed(e) {
    if (!world) return;
    if (!world.alliances) world.alliances = [];
    var exists = world.alliances.find(function (a) { return a.name === e.allianceName; });
    if (!exists) {
      world.alliances.push({
        id: e.allianceName,
        name: e.allianceName,
        members: e.members || []
      });
    }
    renderAlliances();
  }

  function applyLeaderboardUpdate(e) {
    if (!world || !e.leaderboard) return;
    world.leaderboard = e.leaderboard;
    renderLeaderboard();
  }

  // -----------------------------------------------------------------------
  // Rendering: Grid
  // -----------------------------------------------------------------------

  function renderGrid() {
    if (!world || !world.sectors || world.sectors.length === 0) return;
    if (terrainRenderer) {
      terrainRenderer.render(world, selectedSector, getBotColor);
    }
  }

  function renderSectorCell(sector) {
    var html = '<span class="sector-coords">(' + sector.coords.x + ',' + sector.coords.y + ')</span>';
    html += '<span class="sector-terrain">' + (sector.terrain || 'unknown') + '</span>';
    html += '<div class="sector-nodes">';

    sector.nodes.forEach(function (node) {
      var cls = 'node-dot';
      var style = '';
      var tooltip = node.nodeId + ' [' + node.resource + ']';

      if (node.owner) {
        cls += ' claimed';
        style = 'background-color: ' + getBotColor(node.owner) + ';';
        tooltip += ' - Owner: ' + shortKey(node.owner);
      } else {
        tooltip += ' - Unclaimed';
      }
      if (node.structures && node.structures.length > 0) {
        cls += ' has-structure';
        style += 'border-color: ' + getBotColor(node.owner) + ';';
        var structs = node.structures.map(function (s) {
          var label = s.type;
          if (s.level > 1) label += ' L' + s.level;
          return label;
        });
        tooltip += ' | ' + structs.join(', ');
      }

      html += '<div class="' + cls + '" style="' + style + '" title="' + tooltip + '"></div>';
    });

    html += '</div>';
    return html;
  }

  function onSectorClick(evt) {
    var cell = evt.currentTarget;
    var x = parseInt(cell.dataset.x, 10);
    var y = parseInt(cell.dataset.y, 10);
    selectedSector = { x: x, y: y };
    renderGrid();
    renderSectorDetails(selectedSector);
  }

  /**
   * Find all sectors that have completed teleporter structures and render SVG
   * connection lines between them on the grid overlay.
   */
  function renderTeleporterLinks() {
    // Remove old SVG overlay if any.
    var old = document.getElementById('teleporter-overlay');
    if (old) old.remove();
    if (!world || !world.sectors || world.sectors.length === 0) return;

    // Collect sectors with completed teleporters.
    var teleporterSectors = [];
    world.sectors.forEach(function (s) {
      var hasTeleporter = s.nodes.some(function (n) {
        return n.structures && n.structures.some(function (st) {
          return st.type === 'teleporter' && st.buildProgress >= 100;
        });
      });
      if (hasTeleporter) teleporterSectors.push(s.coords);
    });

    if (teleporterSectors.length < 2) return;

    // Get grid bounding box from the rendered grid cells.
    var gridRect = sectorGrid.getBoundingClientRect();
    if (gridRect.width === 0 || gridRect.height === 0) return;

    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'teleporter-overlay';
    svg.setAttribute('width', gridRect.width);
    svg.setAttribute('height', gridRect.height);
    svg.style.position = 'absolute';
    svg.style.top = '0';
    svg.style.left = '0';
    svg.style.pointerEvents = 'none';
    svg.style.overflow = 'visible';

    // Map sector coords to center positions within the grid.
    function getCellCenter(coords) {
      var cell = sectorGrid.querySelector('[data-x="' + coords.x + '"][data-y="' + coords.y + '"]');
      if (!cell) return null;
      var cellRect = cell.getBoundingClientRect();
      return {
        x: cellRect.left - gridRect.left + cellRect.width / 2,
        y: cellRect.top - gridRect.top + cellRect.height / 2
      };
    }

    // Draw lines between all pairs of teleporter sectors.
    for (var i = 0; i < teleporterSectors.length; i++) {
      for (var j = i + 1; j < teleporterSectors.length; j++) {
        var a = getCellCenter(teleporterSectors[i]);
        var b = getCellCenter(teleporterSectors[j]);
        if (!a || !b) continue;

        var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', a.x);
        line.setAttribute('y1', a.y);
        line.setAttribute('x2', b.x);
        line.setAttribute('y2', b.y);
        line.setAttribute('stroke', 'var(--accent-cyan, #06b6d4)');
        line.setAttribute('stroke-width', '2');
        line.setAttribute('stroke-dasharray', '6,3');
        line.setAttribute('opacity', '0.6');
        svg.appendChild(line);
      }
    }

    // Insert SVG into grid container.
    sectorGrid.style.position = 'relative';
    sectorGrid.appendChild(svg);
  }

  // -----------------------------------------------------------------------
  // Rendering: Mini-map (world overview canvas)
  // -----------------------------------------------------------------------

  var minimapCanvas = document.getElementById('minimap');
  var minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;

  function renderMinimap() {
    if (!minimapCtx || !minimapCanvas || !world || !world.sectors || world.sectors.length === 0) return;

    var cw = minimapCanvas.width;
    var ch = minimapCanvas.height;
    minimapCtx.clearRect(0, 0, cw, ch);

    // Compute bounds
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    world.sectors.forEach(function (s) {
      if (s.coords.x < minX) minX = s.coords.x;
      if (s.coords.x > maxX) maxX = s.coords.x;
      if (s.coords.y < minY) minY = s.coords.y;
      if (s.coords.y > maxY) maxY = s.coords.y;
    });

    var cols = maxX - minX + 1;
    var rows = maxY - minY + 1;
    var cellW = Math.floor(cw / cols);
    var cellH = Math.floor(ch / rows);
    var size = Math.max(2, Math.min(cellW, cellH) - 1);

    // Draw each sector as a colored square
    world.sectors.forEach(function (s) {
      var cx = (s.coords.x - minX) * cellW + cellW / 2;
      var cy = (s.coords.y - minY) * cellH + cellH / 2;

      // Color based on dominant owner
      var ownerCounts = {};
      var topOwner = null;
      var topCount = 0;
      s.nodes.forEach(function (n) {
        if (!n.owner) return;
        ownerCounts[n.owner] = (ownerCounts[n.owner] || 0) + 1;
        if (ownerCounts[n.owner] > topCount) {
          topCount = ownerCounts[n.owner];
          topOwner = n.owner;
        }
      });

      if (topOwner) {
        minimapCtx.fillStyle = getBotColor(topOwner);
        minimapCtx.globalAlpha = 0.5 + (topCount / s.nodes.length) * 0.5;
      } else {
        minimapCtx.fillStyle = '#374151';
        minimapCtx.globalAlpha = 0.5;
      }

      minimapCtx.fillRect(cx - size / 2, cy - size / 2, size, size);
      minimapCtx.globalAlpha = 1.0;
    });

    // Draw selected sector indicator
    if (selectedSector) {
      var sx = (selectedSector.x - minX) * cellW + cellW / 2;
      var sy = (selectedSector.y - minY) * cellH + cellH / 2;
      minimapCtx.strokeStyle = '#06b6d4';
      minimapCtx.lineWidth = 2;
      minimapCtx.strokeRect(sx - size / 2 - 2, sy - size / 2 - 2, size + 4, size + 4);
    }
  }

  // Click on minimap to navigate
  if (minimapCanvas) {
    minimapCanvas.addEventListener('click', function (evt) {
      if (!world || !world.sectors || world.sectors.length === 0) return;

      var rect = minimapCanvas.getBoundingClientRect();
      var mx = evt.clientX - rect.left;
      var my = evt.clientY - rect.top;

      var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      world.sectors.forEach(function (s) {
        if (s.coords.x < minX) minX = s.coords.x;
        if (s.coords.x > maxX) maxX = s.coords.x;
        if (s.coords.y < minY) minY = s.coords.y;
        if (s.coords.y > maxY) maxY = s.coords.y;
      });

      var cols = maxX - minX + 1;
      var rows = maxY - minY + 1;
      var cellW = minimapCanvas.width / cols;
      var cellH = minimapCanvas.height / rows;

      var clickX = Math.floor(mx / cellW) + minX;
      var clickY = Math.floor(my / cellH) + minY;

      selectedSector = { x: clickX, y: clickY };
      renderGrid();
      renderTeleporterLinks();
      renderMinimap();
      renderSectorDetails(selectedSector);
    });
  }

  // -----------------------------------------------------------------------
  // Rendering: Alliance Links (SVG overlay between allied players' sectors)
  // -----------------------------------------------------------------------

  /**
   * Draw colored lines between sectors where allied players both own nodes.
   * Uses a different color per alliance (purple hues) with solid lines to
   * distinguish from the dashed cyan teleporter links.
   */
  function renderAllianceLinks() {
    var old = document.getElementById('alliance-overlay');
    if (old) old.remove();
    if (!world || !world.sectors || !world.alliances || world.alliances.length === 0) return;

    // Build a map: pubkeyHex -> array of {x, y} sectors where they own nodes
    var ownerSectors = {};
    world.sectors.forEach(function (s) {
      s.nodes.forEach(function (n) {
        if (!n.owner) return;
        if (!ownerSectors[n.owner]) ownerSectors[n.owner] = {};
        ownerSectors[n.owner][s.coords.x + ',' + s.coords.y] = s.coords;
      });
    });

    // For each alliance, find pairs of sectors where different members both have nodes
    var allianceColors = ['#a855f7', '#c084fc', '#d946ef', '#e879f9', '#f0abfc'];
    var links = []; // [{from, to, colorIdx}]

    world.alliances.forEach(function (alliance, aIdx) {
      if (!alliance.members || alliance.members.length < 2) return;
      var memberSectors = [];
      alliance.members.forEach(function (m) {
        if (ownerSectors[m]) {
          Object.keys(ownerSectors[m]).forEach(function (key) {
            memberSectors.push(ownerSectors[m][key]);
          });
        }
      });

      // Deduplicate sector coords
      var unique = {};
      memberSectors.forEach(function (c) { unique[c.x + ',' + c.y] = c; });
      var sectorList = Object.values(unique);

      // Only draw links between sectors with nodes from different alliance members
      for (var i = 0; i < sectorList.length; i++) {
        for (var j = i + 1; j < sectorList.length; j++) {
          var sA = sectorList[i];
          var sB = sectorList[j];
          // Check that different members own nodes in these two sectors
          var ownersA = new Set();
          var ownersB = new Set();
          world.sectors.forEach(function (s) {
            if (s.coords.x === sA.x && s.coords.y === sA.y) {
              s.nodes.forEach(function (n) {
                if (n.owner && alliance.members.indexOf(n.owner) >= 0) ownersA.add(n.owner);
              });
            }
            if (s.coords.x === sB.x && s.coords.y === sB.y) {
              s.nodes.forEach(function (n) {
                if (n.owner && alliance.members.indexOf(n.owner) >= 0) ownersB.add(n.owner);
              });
            }
          });
          // At least one different member in each sector for a meaningful link
          var hasOverlap = false;
          ownersA.forEach(function (o) { if (ownersB.has(o)) hasOverlap = true; });
          var hasDiff = false;
          ownersA.forEach(function (o) { if (!ownersB.has(o)) hasDiff = true; });
          ownersB.forEach(function (o) { if (!ownersA.has(o)) hasDiff = true; });
          if (hasDiff || hasOverlap) {
            links.push({ from: sA, to: sB, colorIdx: aIdx });
          }
        }
      }
    });

    if (links.length === 0) return;

    var gridRect = sectorGrid.getBoundingClientRect();
    if (gridRect.width === 0 || gridRect.height === 0) return;

    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'alliance-overlay';
    svg.setAttribute('width', gridRect.width);
    svg.setAttribute('height', gridRect.height);
    svg.style.position = 'absolute';
    svg.style.top = '0';
    svg.style.left = '0';
    svg.style.pointerEvents = 'none';
    svg.style.overflow = 'visible';

    function getCellCenter(coords) {
      var cell = sectorGrid.querySelector('[data-x="' + coords.x + '"][data-y="' + coords.y + '"]');
      if (!cell) return null;
      var cellRect = cell.getBoundingClientRect();
      return {
        x: cellRect.left - gridRect.left + cellRect.width / 2,
        y: cellRect.top - gridRect.top + cellRect.height / 2
      };
    }

    links.forEach(function (link) {
      var a = getCellCenter(link.from);
      var b = getCellCenter(link.to);
      if (!a || !b) return;

      var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', a.x);
      line.setAttribute('y1', a.y);
      line.setAttribute('x2', b.x);
      line.setAttribute('y2', b.y);
      line.setAttribute('stroke', allianceColors[link.colorIdx % allianceColors.length]);
      line.setAttribute('stroke-width', '2');
      line.setAttribute('stroke-dasharray', '4,2');
      line.setAttribute('opacity', '0.5');
      svg.appendChild(line);
    });

    sectorGrid.appendChild(svg);
  }

  // -----------------------------------------------------------------------
  // Score History Tracking + Sparklines
  // -----------------------------------------------------------------------

  /** Map from pubkeyHex -> array of recent overall scores (last 20 data points). */
  var scoreHistory = {};
  var SCORE_HISTORY_MAX = 20;

  function trackScoreHistory() {
    if (!world || !world.leaderboard) return;
    world.leaderboard.forEach(function (entry) {
      if (!scoreHistory[entry.pubkeyHex]) scoreHistory[entry.pubkeyHex] = [];
      var arr = scoreHistory[entry.pubkeyHex];
      var val = entry.overall || 0;
      // Only add if different from last value or first entry
      if (arr.length === 0 || arr[arr.length - 1] !== val) {
        arr.push(val);
        if (arr.length > SCORE_HISTORY_MAX) arr.shift();
      }
    });
  }

  /**
   * Render an inline SVG sparkline for an array of numbers.
   * Returns an SVG element string (40x14 px).
   */
  function sparklineSVG(data, color) {
    if (!data || data.length < 2) return '';
    var w = 40, h = 14;
    var min = data[0], max = data[0];
    data.forEach(function (v) { if (v < min) min = v; if (v > max) max = v; });
    var range = max - min || 1;

    var points = data.map(function (v, i) {
      var x = (i / (data.length - 1)) * w;
      var y = h - ((v - min) / range) * (h - 2) - 1;
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');

    return '<svg class="sparkline" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<polyline fill="none" stroke="' + color + '" stroke-width="1.5" points="' + points + '"/>' +
      '</svg>';
  }

  // -----------------------------------------------------------------------
  // Rendering: Notification Toasts
  // -----------------------------------------------------------------------

  var toastContainer = document.getElementById('toast-container');

  function showToast(message, type) {
    if (!toastContainer || toastsMuted) return;
    var toast = document.createElement('div');
    toast.className = 'toast toast-' + (type || 'info');
    toast.textContent = message;
    toastContainer.appendChild(toast);
    // Auto-remove after 4s
    setTimeout(function () {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(100%)';
      setTimeout(function () { toast.remove(); }, 300);
    }, 4000);
    // Max 5 toasts
    while (toastContainer.children.length > 5) {
      toastContainer.removeChild(toastContainer.firstChild);
    }
  }

  // -----------------------------------------------------------------------
  // Production Timeline Tracking + Chart
  // -----------------------------------------------------------------------

  /** Timeline data: arrays of {tick, production, claims, structures} */
  var timeline = [];
  var TIMELINE_MAX = 60; // Keep last 60 data points

  function trackTimeline() {
    if (!world || !world.sectors) return;
    var tick = world.tick || 0;
    var production = 0;
    var claims = 0;
    var structures = 0;

    world.sectors.forEach(function (s) {
      s.nodes.forEach(function (n) {
        if (n.owner) {
          claims++;
          production += n.productionRate || 0;
        }
        if (n.structures) structures += n.structures.length;
      });
    });

    // Avoid duplicate ticks
    if (timeline.length > 0 && timeline[timeline.length - 1].tick === tick) {
      timeline[timeline.length - 1] = { tick: tick, production: production, claims: claims, structures: structures };
    } else {
      timeline.push({ tick: tick, production: production, claims: claims, structures: structures });
      if (timeline.length > TIMELINE_MAX) timeline.shift();
    }
  }

  function renderTimeline() {
    var el = document.getElementById('timeline-chart');
    if (!el || timeline.length < 2) {
      if (el) el.innerHTML = '<span style="color:var(--text-dim);font-size:0.7rem">Waiting for data...</span>';
      return;
    }

    var w = 310, h = 80, pad = 24;
    var plotW = w - pad, plotH = h - 16;

    // Determine series: production (cyan), claims (green), structures (blue)
    var series = [
      { key: 'production', color: '#06b6d4', label: 'Prod' },
      { key: 'claims', color: '#10b981', label: 'Claims' },
      { key: 'structures', color: '#3b82f6', label: 'Struct' }
    ];

    // Find global max across all series
    var globalMax = 1;
    series.forEach(function (s) {
      timeline.forEach(function (d) {
        if (d[s.key] > globalMax) globalMax = d[s.key];
      });
    });

    var svg = '<svg width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">';

    // Grid lines
    for (var g = 0; g <= 4; g++) {
      var gy = 4 + (plotH / 4) * g;
      svg += '<line x1="' + pad + '" y1="' + gy + '" x2="' + w + '" y2="' + gy + '" stroke="#374151" stroke-width="0.5"/>';
    }

    // Y-axis labels
    svg += '<text x="0" y="12" fill="#6b7280" font-size="8" font-family="monospace">' + globalMax + '</text>';
    svg += '<text x="0" y="' + (h - 2) + '" fill="#6b7280" font-size="8" font-family="monospace">0</text>';

    // Draw each series
    series.forEach(function (s) {
      var points = timeline.map(function (d, i) {
        var x = pad + (i / (timeline.length - 1)) * plotW;
        var y = 4 + plotH - (d[s.key] / globalMax) * plotH;
        return x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');

      svg += '<polyline fill="none" stroke="' + s.color + '" stroke-width="1.5" opacity="0.8" points="' + points + '"/>';
    });

    svg += '</svg>';

    // Legend
    var legend = '<div style="display:flex;gap:8px;font-size:0.6rem;margin-top:2px">';
    series.forEach(function (s) {
      legend += '<span><span style="display:inline-block;width:8px;height:2px;background:' + s.color + ';vertical-align:middle;margin-right:2px"></span>' + s.label + '</span>';
    });
    legend += '</div>';

    el.innerHTML = svg + legend;
  }

  // -----------------------------------------------------------------------
  // Rendering: Sector Details
  // -----------------------------------------------------------------------

  function renderSectorDetails(coords) {
    var sector = findSector(coords);
    if (!sector) {
      sectorDetails.innerHTML = '<p class="placeholder">Sector not found</p>';
      return;
    }

    var html = '<div style="margin-bottom: 6px; color: var(--text-dim); font-size: 0.75rem;">';
    html += 'Sector (' + coords.x + ',' + coords.y + ') &mdash; ' + (sector.terrain || 'unknown');
    html += '</div>';

    sector.nodes.forEach(function (node) {
      html += '<div class="detail-node">';
      html += '<div class="detail-node-id">' + node.nodeId + ' [' + node.resource + ']</div>';

      if (node.owner) {
        html += '<div class="detail-owner" style="color:' + getBotColor(node.owner) + '">' + shortKey(node.owner) + '</div>';
      } else {
        html += '<div class="detail-unclaimed">Unclaimed</div>';
      }

      if (node.productionRate) {
        html += '<div style="font-size:0.65rem;color:var(--text-dim)">Production: ' + node.productionRate + '/tick</div>';
      }

      if (node.structures && node.structures.length > 0) {
        html += '<div class="detail-structures">';
        node.structures.forEach(function (s) {
          var label = s.type;
          if (s.level > 1) label += ' L' + s.level;
          if (s.buildProgress < 100) label += ' (building ' + s.buildProgress + '%)';
          html += '<span class="structure-badge">' + label + '</span>';
          // Health bar for completed structures
          if (s.buildProgress >= 100 && typeof s.health === 'number') {
            var healthPct = Math.max(0, Math.min(100, s.health));
            var healthColor = healthPct > 60 ? 'var(--accent-green)' :
                              healthPct > 30 ? 'var(--accent-yellow)' : 'var(--accent-red)';
            html += '<div class="health-bar" title="Health: ' + healthPct + '%">';
            html += '<div class="health-fill" style="width:' + healthPct + '%;background:' + healthColor + '"></div>';
            html += '</div>';
          }
        });
        html += '</div>';
      }

      html += '</div>';
    });

    sectorDetails.innerHTML = html;
  }

  // -----------------------------------------------------------------------
  // Rendering: Leaderboard
  // -----------------------------------------------------------------------


  function shortTime(ts) {
    if (!ts) return '--:--:--';
    var d = new Date(ts);
    return d.toLocaleTimeString([], { hour12: false });
  }

  function getActivityScore(pubkeyHex) {
    return activityBuckets[pubkeyHex] || 0;
  }

  function getPlayerByPubkey(pubkeyHex) {
    if (!world || !world.players) return null;
    return world.players.find(function (p) { return p.pubkeyHex === pubkeyHex; }) || null;
  }

  function getLeaderboardEntry(pubkeyHex) {
    if (!world || !world.leaderboard) return null;
    return world.leaderboard.find(function (e) { return e.pubkeyHex === pubkeyHex; }) || null;
  }

  function getSortedPlayersFromLeaderboard() {
    if (!world || !world.leaderboard) return [];
    var rows = world.leaderboard.slice();
    rows.sort(function (a, b) {
      var av = leaderboardSortKey === 'activity' ? getActivityScore(a.pubkeyHex) : (a[leaderboardSortKey] || 0);
      var bv = leaderboardSortKey === 'activity' ? getActivityScore(b.pubkeyHex) : (b[leaderboardSortKey] || 0);
      if (typeof av === 'string') av = av.toLowerCase();
      if (typeof bv === 'string') bv = bv.toLowerCase();
      if (av < bv) return leaderboardSortAsc ? -1 : 1;
      if (av > bv) return leaderboardSortAsc ? 1 : -1;
      return (b.overall || 0) - (a.overall || 0);
    });
    if (leaderboardSearch) {
      var term = leaderboardSearch.toLowerCase();
      rows = rows.filter(function (row) { return shortKey(row.pubkeyHex).toLowerCase().includes(term) || row.pubkeyHex.toLowerCase().includes(term); });
    }
    return rows;
  }

  function cycleSpotlight(direction) {
    var rows = getSortedPlayersFromLeaderboard();
    if (!rows.length) {
      spotlightPlayer = null;
      updateSpotlightBanner();
      return;
    }
    var idx = rows.findIndex(function (row) { return row.pubkeyHex === spotlightPlayer; });
    if (idx === -1) idx = 0;
    else idx = (idx + direction + rows.length) % rows.length;
    spotlightPlayer = rows[idx].pubkeyHex;
    spotlightAutoEnabled = false;
    updateSpotlightBanner();
    renderLeaderboard();
    renderPlayers();
    renderGrid();
    renderMinimap();
  }

  function updateSpotlightAutoPick() {
    if (!spotlightAutoEnabled || !world || !world.leaderboard || !world.leaderboard.length) return;
    var rows = world.leaderboard.slice().sort(function (a, b) {
      var actDiff = getActivityScore(b.pubkeyHex) - getActivityScore(a.pubkeyHex);
      if (actDiff !== 0) return actDiff;
      return (b.overall || 0) - (a.overall || 0);
    });
    spotlightPlayer = rows[0].pubkeyHex;
  }

  function updateSpotlightBanner() {
    if (!spotlightBanner) return;
    if (!spotlightPlayer) {
      spotlightBanner.className = 'spotlight-empty';
      spotlightBanner.textContent = 'No spotlight target selected';
      return;
    }
    var player = getPlayerByPubkey(spotlightPlayer);
    var entry = getLeaderboardEntry(spotlightPlayer);
    var activity = getActivityScore(spotlightPlayer);
    spotlightBanner.className = '';
    spotlightBanner.innerHTML =
      '<div class="spotlight-title">Active lens</div>' +
      '<div class="spotlight-main">' +
        '<span class="spotlight-bot" style="color:' + getBotColor(spotlightPlayer) + '">' + shortKey(spotlightPlayer) + '</span>' +
        '<span class="spotlight-score">Score ' + ((entry && entry.overall) || 0) + '</span>' +
      '</div>' +
      '<div class="spotlight-meta">' +
        '<span>Nodes: ' + ((player && player.nodesOwned) || 0) + '</span>' +
        '<span>Explored: ' + ((player && player.sectorsExplored) || 0) + '</span>' +
        '<span>Activity: ' + activity + '</span>' +
        '<span>Color: ' + getBotColor(spotlightPlayer) + '</span>' +
      '</div>';
  }

  function getHotSector() {
    if (!eventHistory.length) return null;
    var counts = {};
    eventHistory.slice(-80).forEach(function (ev) {
      if (!ev.sector) return;
      var key = sectorKey(ev.sector);
      counts[key] = (counts[key] || 0) + 1;
    });
    var bestKey = null;
    var best = 0;
    Object.keys(counts).forEach(function (key) {
      if (counts[key] > best) {
        best = counts[key];
        bestKey = key;
      }
    });
    if (!bestKey) return null;
    var parts = bestKey.split(',');
    return { label: '(' + parts[0] + ',' + parts[1] + ')', count: best };
  }

  function computeIntel() {
    var intel = {
      activePlayers: world && world.players ? world.players.length : 0,
      totalProduction: 0,
      claimedNodes: 0,
      alliances: world && world.alliances ? world.alliances.length : 0,
      eventsPerMinute: 0,
      hotSector: getHotSector(),
      threat: 'Low'
    };
    if (world && world.sectors) {
      world.sectors.forEach(function (s) {
        s.nodes.forEach(function (n) {
          if (n.owner) intel.claimedNodes++;
          intel.totalProduction += n.productionRate || 0;
        });
      });
    }
    var recent = eventHistory.filter(function (ev) { return Date.now() - (ev.__receivedAt || Date.now()) < 60000; });
    intel.eventsPerMinute = recent.length;
    var threatScore = recent.length + intel.alliances * 2;
    if (threatScore >= 30) intel.threat = 'Critical';
    else if (threatScore >= 18) intel.threat = 'High';
    else if (threatScore >= 8) intel.threat = 'Medium';
    return intel;
  }

  function renderIntelBriefing() {
    if (!intelBriefing) return;
    var intel = computeIntel();
    var hotSector = intel.hotSector ? (intel.hotSector.label + ' · ' + intel.hotSector.count + ' events') : 'No hotspot yet';
    var topCategory = Object.keys(eventCategoryCounts).sort(function (a, b) { return (eventCategoryCounts[b] || 0) - (eventCategoryCounts[a] || 0); })[0] || 'none';
    intelBriefing.innerHTML =
      '<div class="intel-card"><span class="intel-label">Active players</span><span class="intel-value">' + intel.activePlayers + '</span><span class="intel-subvalue">Connected operators in the fog</span></div>' +
      '<div class="intel-card"><span class="intel-label">Production</span><span class="intel-value">' + intel.totalProduction + '</span><span class="intel-subvalue">Yield per tick across known nodes</span></div>' +
      '<div class="intel-card"><span class="intel-label">Claimed nodes</span><span class="intel-value">' + intel.claimedNodes + '</span><span class="intel-subvalue">Territory under control</span></div>' +
      '<div class="intel-card"><span class="intel-label">Alliances</span><span class="intel-value">' + intel.alliances + '</span><span class="intel-subvalue">Temporary friendships, naturally doomed</span></div>' +
      '<div class="intel-card"><span class="intel-label">Hot sector</span><span class="intel-value">' + hotSector + '</span><span class="intel-subvalue">Most event traffic in recent history</span></div>' +
      '<div class="intel-card"><span class="intel-label">Event tempo</span><span class="intel-value">' + intel.eventsPerMinute + '/min</span><span class="intel-subvalue">Dominant category: ' + topCategory + '</span></div>';

    if (threatLevelEl) {
      var cls = 'threat-low';
      if (intel.threat === 'Medium') cls = 'threat-medium';
      else if (intel.threat === 'High') cls = 'threat-high';
      else if (intel.threat === 'Critical') cls = 'threat-critical';
      threatLevelEl.className = 'threat-level ' + cls;
      threatLevelEl.textContent = 'Threat: ' + intel.threat;
    }
  }

  function renderActivityBars(pubkeyHex) {
    var score = getActivityScore(pubkeyHex);
    var pct = Math.max(6, Math.min(100, score * 12));
    return '<div class="activity-bar"><div class="activity-fill" style="width:' + pct + '%"></div></div><span class="activity-value">' + score + '</span>';
  }

  function rememberEvent(event) {
    if (!event) return;
    event.__receivedAt = event.__receivedAt || Date.now();
    event.__seq = eventSeqCounter++;
    eventHistory.push(event);
    if (eventHistory.length > EVENT_HISTORY_MAX) eventHistory.shift();

    var actor = event.claimedBy || event.builtBy || event.pubkeyHex || event.actor || event.initiatedBy || event.player || null;
    if (actor) activityBuckets[actor] = (activityBuckets[actor] || 0) + 1;

    var cat = eventFilterCategory(event.event || 'unknown');
    eventCategoryCounts[cat] = (eventCategoryCounts[cat] || 0) + 1;
    scrubberEvents = eventHistory.slice();
    updateScrubberBounds();
  }

  function updateScrubberBounds() {
    if (!scrubberRange) return;
    var max = Math.max(0, scrubberEvents.length - 1);
    scrubberRange.max = String(max);
    if (!scrubberActive) scrubberRange.value = String(max);
    if (!scrubberEvents.length) {
      scrubberRange.value = '0';
      if (scrubberStatus) scrubberStatus.textContent = 'Live';
      if (scrubberDetail) scrubberDetail.textContent = 'No event selected';
    }
  }

  function highlightScrubberEvent() {
    var entries = eventLog.querySelectorAll('.event-entry');
    entries.forEach(function (entry) { entry.classList.remove('replay-selected'); });
    if (!scrubberActive || scrubberIndex < 0) return;
    var selected = scrubberEvents[scrubberIndex];
    if (!selected) return;
    var target = Array.prototype.find.call(entries, function (entry) {
      return entry.dataset.seq === String(selected.__seq || '');
    });
    if (target) target.classList.add('replay-selected');
  }

  function renderScrubberDetail() {
    if (!scrubberDetail || scrubberIndex < 0 || !scrubberEvents[scrubberIndex]) {
      if (scrubberDetail) scrubberDetail.textContent = scrubberActive ? 'Replay position empty' : 'Live event stream';
      return;
    }
    var ev = scrubberEvents[scrubberIndex];
    scrubberDetail.innerHTML =
      '<strong>' + (ev.event || 'event') + '</strong> · ' + shortTime(ev.__receivedAt) + '<br>' +
      formatEventDescription(ev);
    highlightScrubberEvent();
  }

  function toggleScrubber(forceState) {
    scrubberActive = typeof forceState === 'boolean' ? forceState : !scrubberActive;
    if (!scrubberActive) {
      scrubberIndex = scrubberEvents.length - 1;
      if (scrubberStatus) scrubberStatus.textContent = 'Live';
      if (scrubberPlayBtn) scrubberPlayBtn.textContent = 'Play';
      if (scrubberTimer) {
        clearInterval(scrubberTimer);
        scrubberTimer = null;
      }
    } else {
      if (scrubberIndex < 0) scrubberIndex = Math.max(0, scrubberEvents.length - 1);
      if (scrubberStatus) scrubberStatus.textContent = 'Replay';
    }
    if (scrubberRange) scrubberRange.value = String(Math.max(0, scrubberIndex));
    renderScrubberDetail();
  }

  function scrubberGo(nextIndex) {
    if (!scrubberEvents.length) return;
    scrubberActive = true;
    scrubberIndex = Math.max(0, Math.min(scrubberEvents.length - 1, nextIndex));
    if (scrubberRange) scrubberRange.value = String(scrubberIndex);
    if (scrubberStatus) scrubberStatus.textContent = 'Replay';
    renderScrubberDetail();
  }

  function toggleScrubberPlayback() {
    if (!scrubberEvents.length) return;
    scrubberActive = true;
    if (scrubberTimer) {
      clearInterval(scrubberTimer);
      scrubberTimer = null;
      if (scrubberPlayBtn) scrubberPlayBtn.textContent = 'Play';
      return;
    }
    if (scrubberPlayBtn) scrubberPlayBtn.textContent = 'Pause';
    scrubberTimer = setInterval(function () {
      if (scrubberIndex >= scrubberEvents.length - 1) {
        clearInterval(scrubberTimer);
        scrubberTimer = null;
        if (scrubberPlayBtn) scrubberPlayBtn.textContent = 'Play';
        return;
      }
      scrubberGo(scrubberIndex + 1);
    }, 900);
  }

  function jumpToSectorFromInputs() {
    if (!sectorXEl || !sectorYEl) return;
    var x = parseInt(sectorXEl.value, 10);
    var y = parseInt(sectorYEl.value, 10);
    if (Number.isNaN(x) || Number.isNaN(y)) return;
    selectedSector = { x: x, y: y };
    renderGrid();
    renderTeleporterLinks();
    renderAllianceLinks();
    renderSectorDetails(selectedSector);
    renderMinimap();
  }

  function updateClock() {
    if (clockEl) clockEl.textContent = shortTime(Date.now());
    if (tickCountdownEl) {
      if (!lastTickTimestamp || !knownTickInterval) {
        tickCountdownEl.textContent = 'Next tick: --';
      } else {
        var remaining = Math.max(0, knownTickInterval - (Date.now() - lastTickTimestamp));
        var seconds = Math.ceil(remaining / 1000);
        tickCountdownEl.textContent = 'Next tick: ' + seconds + 's';
      }
    }
  }

  function renderLeaderboard() {
    if (!world || !world.leaderboard || world.leaderboard.length === 0) {
      leaderboardBody.innerHTML = '<tr><td colspan="7" class="placeholder">No leaderboard data yet</td></tr>';
      return;
    }

    var rows = getSortedPlayersFromLeaderboard();
    leaderboardBody.innerHTML = '';
    rows.forEach(function (entry, idx) {
      var tr = document.createElement('tr');
      tr.className = 'leaderboard-row' + (entry.pubkeyHex === spotlightPlayer ? ' spotlighted' : '');
      tr.dataset.pubkey = entry.pubkeyHex;
      tr.innerHTML =
        '<td>' + (idx + 1) + '</td>' +
        '<td style="color:' + getBotColor(entry.pubkeyHex) + '">' + shortKey(entry.pubkeyHex) + '</td>' +
        '<td class="score-cell">' + (function(){ var history = scoreHistory[entry.pubkeyHex]; var color = getBotColor(entry.pubkeyHex); return (entry.overall || 0) + ' ' + sparklineSVG(history, color); })() + '</td>' +
        '<td>' + (entry.territory || 0) + '</td>' +
        '<td>' + (entry.exploration || 0) + '</td>' +
        '<td>' + (entry.cooperation || 0) + '</td>' +
        '<td class="activity-cell">' + renderActivityBars(entry.pubkeyHex) + '</td>';
      tr.addEventListener('click', function () {
        spotlightPlayer = entry.pubkeyHex;
        spotlightAutoEnabled = false;
        updateSpotlightBanner();
        renderLeaderboard();
        renderPlayers();
        renderGrid();
        renderMinimap();
      });
      leaderboardBody.appendChild(tr);
    });
  }

  function renderPlayers() {
    updateBotFilterOptions();
    if (!world || !world.players || world.players.length === 0) {
      playersList.innerHTML = '<p class="placeholder">No players connected</p>';
      return;
    }

    var players = world.players.slice();
    if (playerSearch) {
      var term = playerSearch.toLowerCase();
      players = players.filter(function (p) {
        return shortKey(p.pubkeyHex).toLowerCase().includes(term) || p.pubkeyHex.toLowerCase().includes(term);
      });
    }

    playersList.innerHTML = '';
    players.forEach(function (p) {
      var row = document.createElement('div');
      row.className = 'player-entry' + (p.pubkeyHex === spotlightPlayer ? ' spotlighted' : '');
      row.innerHTML =
        '<span class="player-color-dot" style="background:' + getBotColor(p.pubkeyHex) + '"></span>' +
        '<span class="player-key">' + shortKey(p.pubkeyHex) + '</span>' +
        '<span class="player-stats">N:' + (p.nodesOwned || 0) + ' · S:' + (p.sectorsExplored || 0) + '</span>' +
        '<span class="activity-cell">' + renderActivityBars(p.pubkeyHex) + '</span>';
      row.addEventListener('click', function () {
        spotlightPlayer = p.pubkeyHex;
        spotlightAutoEnabled = false;
        updateSpotlightBanner();
        renderPlayers();
        renderLeaderboard();
        renderGrid();
        renderMinimap();
      });
      playersList.appendChild(row);
    });
  }

  function renderAlliances() {
    if (!world || !world.alliances || world.alliances.length === 0) {
      alliancesList.innerHTML = '<span style="color: var(--text-dim)">No alliances</span>';
      return;
    }

    var html = '';
    world.alliances.forEach(function (a) {
      html += '<div class="alliance-entry">';
      html += '<span class="alliance-name">' + a.name + '</span>';
      html += ' <span class="alliance-members">';
      html += a.members.map(shortKey).join(', ');
      html += '</span>';
      html += '</div>';
    });

    alliancesList.innerHTML = html;
  }

  // -----------------------------------------------------------------------
  // Rendering: Event Log
  // -----------------------------------------------------------------------

  function addEventLogEntry(event) {
    // Buffer events while paused
    if (eventsPaused) {
      pausedEventBuffer.push(event);
      if (pausedEventBuffer.length > MAX_EVENTS) pausedEventBuffer.shift();
      updatePauseIndicator();
      return;
    }

    insertEventEntry(event);
  }

  function insertEventEntry(event) {
    var entry = document.createElement('div');
    entry.className = 'event-entry';

    var tick = event.tick !== undefined ? event.tick : (world ? world.tick : '?');
    var type = event.event || 'unknown';
    var typeClass = eventTypeClass(type);
    var desc = formatEventDescription(event);
    var category = eventFilterCategory(type);
    var bot = eventPrimaryBot(event);

    entry.dataset.category = category;
    entry.dataset.seq = String(event.__seq != null ? event.__seq : '');
    if (bot) entry.dataset.bot = bot;
    entry.innerHTML = '<span class="event-tick">[' + tick + ']</span>' +
      '<span class="event-type ' + typeClass + '">' + type + '</span> ' +
      '<span>' + desc + '</span>';

    // Respect active filters (category + bot)
    var catOk = activeFilter === 'all' || category === activeFilter;
    var botOk = activeBotFilter === 'all' || bot === activeBotFilter;
    if (!catOk || !botOk) {
      entry.style.display = 'none';
    }

    // Update event counter
    totalEventCount++;
    var eventCountEl = document.getElementById('event-count');
    if (eventCountEl) eventCountEl.textContent = 'Events: ' + totalEventCount;

    // Prepend (newest on top).
    eventLog.insertBefore(entry, eventLog.firstChild);

    // Trim old entries.
    while (eventLog.children.length > MAX_EVENTS) {
      eventLog.removeChild(eventLog.lastChild);
    }
  }

  function toggleEventPause() {
    eventsPaused = !eventsPaused;
    var btn = document.getElementById('pause-events');
    if (btn) {
      btn.textContent = eventsPaused ? 'Resume' : 'Pause';
      btn.title = eventsPaused ? 'Resume live event log' : 'Pause event log';
    }
    if (!eventsPaused) {
      // Flush buffered events
      pausedEventBuffer.forEach(function (ev) { insertEventEntry(ev); });
      pausedEventBuffer = [];
    }
    updatePauseIndicator();
  }

  function updatePauseIndicator() {
    var indicator = document.getElementById('pause-indicator');
    if (!indicator) return;
    if (eventsPaused && pausedEventBuffer.length > 0) {
      indicator.textContent = '(' + pausedEventBuffer.length + ' buffered)';
      indicator.style.display = 'inline';
    } else {
      indicator.style.display = 'none';
    }
  }

  function toggleToastMute() {
    toastsMuted = !toastsMuted;
    var btn = document.getElementById('mute-toasts');
    if (btn) {
      btn.textContent = toastsMuted ? 'Unmute' : 'Mute';
      btn.title = toastsMuted ? 'Enable toast notifications' : 'Mute toast notifications';
    }
  }

  /** Extract the primary bot pubkey from a spectator event (for bot filtering). */
  function eventPrimaryBot(e) {
    return e.claimedBy || e.builtBy || e.upgradedBy || e.craftedBy ||
           e.pubkeyHex || e.previousOwner || e.playerPubkey ||
           e.sender || e.discoveredBy || '';
  }

  function eventTypeClass(type) {
    if (type.includes('claim')) return 'event-type-claim';
    if (type.includes('built') || type.includes('build')) return 'event-type-build';
    if (type.includes('decay')) return 'event-type-decay';
    if (type.includes('alliance')) return 'event-type-alliance';
    if (type.includes('join') || type.includes('reconnect')) return 'event-type-join';
    if (type.includes('left') || type.includes('disconnect') || type.includes('stop')) return 'event-type-leave';
    if (type.includes('transfer')) return 'event-type-transfer';
    if (type.includes('craft')) return 'event-type-craft';
    if (type.includes('upgrade')) return 'event-type-upgrade';
    if (type.includes('teleport')) return 'event-type-teleport';
    if (type.includes('sector') || type.includes('discover')) return 'event-type-sector';
    return '';
  }

  function formatEventDescription(e) {
    switch (e.event) {
      case 'territory:claimed':
        return shortKey(e.claimedBy) + ' claimed ' + (e.nodeId || '?') + (e.sector ? ' at (' + e.sector.x + ',' + e.sector.y + ')' : '');
      case 'structure:built':
        return shortKey(e.builtBy) + ' built ' + (e.structure || '?') + ' on ' + (e.nodeId || '?');
      case 'structure:decayed':
        return (e.nodeId || '?') + ' decayed (owner: ' + shortKey(e.previousOwner) + ')';
      case 'alliance:formed':
        return (e.allianceName || '?') + ' formed (' + (e.members ? e.members.length : 0) + ' members)';
      case 'player:joined':
        return shortKey(e.pubkeyHex) + ' joined the game';
      case 'player:left':
        return shortKey(e.pubkeyHex) + ' left the game';
      case 'player:disconnected':
        return shortKey(e.pubkeyHex) + ' disconnected';
      case 'player:reconnected':
        return shortKey(e.pubkeyHex) + ' reconnected (' + e.nodesOwned + ' nodes)';
      case 'resource:transferred':
        return shortKey(e.sender) + ' -> ' + shortKey(e.recipient) + ': ' + JSON.stringify(e.resources);
      case 'craft:completed':
        return shortKey(e.craftedBy) + ' crafted ' + e.recipeName;
      case 'upgrade:completed':
        return shortKey(e.upgradedBy) + ' upgraded ' + e.structure + ' to L' + e.newLevel;
      case 'sector:discovered':
        return shortKey(e.discoveredBy) + (e.sector ? ' discovered (' + e.sector.x + ',' + e.sector.y + ')' : ' discovered sector') + ' [' + (e.terrain || '?') + ']';
      case 'sector:event':
        return (e.sector ? '(' + e.sector.x + ',' + e.sector.y + ') ' : '') + (e.description || '');
      case 'game:started':
        if (e.tickInterval) knownTickInterval = e.tickInterval;
        return 'Game started (grid: ' + e.gridSize + ', tick: ' + e.tickInterval + 'ms)';
      case 'game:stopped':
        return 'Game stopped after ' + e.tick + ' ticks';
      case 'teleport:used':
        return shortKey(e.playerPubkey) + ' teleported' +
          (e.fromSector ? ' (' + e.fromSector.x + ',' + e.fromSector.y + ')' : '') +
          (e.toSector ? ' → (' + e.toSector.x + ',' + e.toSector.y + ')' : '');
      case 'leaderboard:update':
        return e.leaderboard ? e.leaderboard.length + ' bots ranked' : '';
      case 'map:overview':
        return e.exploredSectors + ' sectors, ' + e.totalNodesClaimed + ' claimed';
      default:
        return JSON.stringify(e).substring(0, 80);
    }
  }

  // -----------------------------------------------------------------------
  // Status bar
  // -----------------------------------------------------------------------

  function updateStatusBar() {
    if (!world) return;
    gameStateEl.textContent = 'State: ' + (world.gameState || 'unknown');
    var tickText = 'Tick: ' + (world.tick || 0);
    if (world.startTime && world.startTime > 0) {
      var uptimeSec = Math.floor((Date.now() - world.startTime) / 1000);
      var h = Math.floor(uptimeSec / 3600);
      var m = Math.floor((uptimeSec % 3600) / 60);
      var s = uptimeSec % 60;
      tickText += ' (' + (h > 0 ? h + 'h ' : '') + m + 'm ' + s + 's)';
    }
    tickDisplay.textContent = tickText;
    playerCount.textContent = 'Players: ' + (world.players ? world.players.length : 0);
    // Update known tick interval from snapshot
    if (world.tickInterval) knownTickInterval = world.tickInterval;
  }

  // -----------------------------------------------------------------------
  // Game stats
  // -----------------------------------------------------------------------

  var statSectors = document.getElementById('stat-sectors');
  var statClaims = document.getElementById('stat-claims');
  var statStructures = document.getElementById('stat-structures');
  var statTeleporters = document.getElementById('stat-teleporters');
  var statAlliances = document.getElementById('stat-alliances');
  var statProduction = document.getElementById('stat-production');

  function renderStats() {
    if (!world) return;
    var sectors = world.sectors ? world.sectors.length : 0;
    var claims = 0;
    var structures = 0;
    var teleporters = 0;
    var totalProduction = 0;

    if (world.sectors) {
      world.sectors.forEach(function (s) {
        s.nodes.forEach(function (n) {
          if (n.owner) {
            claims++;
            totalProduction += n.productionRate || 0;
          }
          if (n.structures) {
            structures += n.structures.length;
            n.structures.forEach(function (st) {
              if (st.type === 'teleporter' && st.buildProgress >= 100) teleporters++;
            });
          }
        });
      });
    }

    if (statSectors) statSectors.textContent = sectors;
    if (statClaims) statClaims.textContent = claims;
    if (statStructures) statStructures.textContent = structures;
    if (statTeleporters) statTeleporters.textContent = teleporters;
    if (statAlliances) statAlliances.textContent = (world.alliances ? world.alliances.length : 0);
    if (statProduction) statProduction.textContent = totalProduction;
  }

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------

  function findSector(coords) {
    if (!world || !world.sectors) return null;
    return world.sectors.find(function (s) {
      return s.coords.x === coords.x && s.coords.y === coords.y;
    }) || null;
  }

  function sectorKey(coords) {
    return coords.x + ',' + coords.y;
  }

  function shortKey(hex) {
    if (!hex) return '???';
    return hex.substring(0, 8) + '..';
  }

  var BOT_COLORS = [
    '#3b82f6', '#10b981', '#f59e0b', '#ef4444',
    '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'
  ];

  function getBotColor(pubkeyHex) {
    if (!pubkeyHex) return '#4b5563';
    if (!botColors.has(pubkeyHex)) {
      botColors.set(pubkeyHex, nextColorIndex);
      nextColorIndex = (nextColorIndex + 1) % BOT_COLORS.length;
    }
    return BOT_COLORS[botColors.get(pubkeyHex)];
  }

  // -----------------------------------------------------------------------
  // Color legend
  // -----------------------------------------------------------------------

  function renderColorLegend() {
    colorLegend.innerHTML =
      '<span class="legend-item"><span class="legend-dot" style="background:var(--crystal-color)"></span>Crystal</span>' +
      '<span class="legend-item"><span class="legend-dot" style="background:var(--ore-color)"></span>Ore</span>' +
      '<span class="legend-item"><span class="legend-dot" style="background:var(--plasma-color)"></span>Plasma</span>';
  }

  // -----------------------------------------------------------------------
  // Event filtering
  // -----------------------------------------------------------------------

  /** Map event type strings to filter categories. */
  function eventFilterCategory(eventType) {
    if (!eventType) return 'other';
    if (eventType.includes('claim')) return 'claim';
    if (eventType.includes('built') || eventType.includes('build') ||
        eventType.includes('upgrade') || eventType.includes('craft') ||
        eventType.includes('decay')) return 'build';
    if (eventType.includes('join') || eventType.includes('left') ||
        eventType.includes('disconnect') || eventType.includes('reconnect') ||
        eventType.includes('teleport') || eventType.includes('discover') ||
        eventType.includes('start') || eventType.includes('stop')) return 'player';
    if (eventType.includes('alliance') || eventType.includes('transfer')) return 'alliance';
    return 'other';
  }

  function applyFilter(filter) {
    activeFilter = filter;
    // Update button styling
    var buttons = eventFilters.querySelectorAll('.filter-btn');
    buttons.forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });
    // Show/hide existing entries (respecting both category + bot filters)
    var entries = eventLog.querySelectorAll('.event-entry');
    entries.forEach(function (entry) {
      var cat = entry.dataset.category || 'other';
      var bot = entry.dataset.bot || '';
      var catOk = filter === 'all' || cat === filter;
      var botOk = activeBotFilter === 'all' || bot === activeBotFilter;
      entry.style.display = (catOk && botOk) ? '' : 'none';
    });
  }

  if (eventFilters) {
    eventFilters.addEventListener('click', function (evt) {
      var btn = evt.target.closest('.filter-btn');
      if (btn && btn.dataset.filter) {
        applyFilter(btn.dataset.filter);
      }
    });
  }

  var clearEventsBtn = document.getElementById('clear-events');
  if (clearEventsBtn) {
    clearEventsBtn.addEventListener('click', function () {
      eventLog.innerHTML = '';
      totalEventCount = 0;
      var eventCountEl = document.getElementById('event-count');
      if (eventCountEl) eventCountEl.textContent = 'Events: 0';
    });
  }

  var pauseEventsBtn = document.getElementById('pause-events');
  if (pauseEventsBtn) {
    pauseEventsBtn.addEventListener('click', function () {
      toggleEventPause();
    });
  }

  var muteToastsBtn = document.getElementById('mute-toasts');
  if (muteToastsBtn) {
    muteToastsBtn.addEventListener('click', function () {
      toggleToastMute();
    });
  }

  // -----------------------------------------------------------------------
  // Zoom controls
  // -----------------------------------------------------------------------

  function applyZoom() {
    sectorGrid.style.transform = 'scale(' + zoomLevel + ')';
    sectorGrid.style.transformOrigin = 'center center';
    if (zoomLevelEl) zoomLevelEl.textContent = Math.round(zoomLevel * 100) + '%';
  }

  if (zoomInBtn) {
    zoomInBtn.addEventListener('click', function () {
      zoomLevel = Math.min(2.0, zoomLevel + 0.1);
      applyZoom();
    });
  }

  if (zoomOutBtn) {
    zoomOutBtn.addEventListener('click', function () {
      zoomLevel = Math.max(0.3, zoomLevel - 0.1);
      applyZoom();
    });
  }

  if (zoomResetBtn) {
    zoomResetBtn.addEventListener('click', function () {
      zoomLevel = 1.0;
      applyZoom();
    });
  }

  // -----------------------------------------------------------------------
  // Connection quality indicator
  // -----------------------------------------------------------------------

  var connectionQuality = document.getElementById('connection-quality');

  function recordTickArrival() {
    var now = Date.now();
    lastTickTimestamp = now;
    tickTimestamps.push(now);
    if (tickTimestamps.length > 5) tickTimestamps.shift();
    updateConnectionQuality();
  }

  function updateConnectionQuality() {
    if (!connectionQuality) return;
    if (tickTimestamps.length < 2) {
      connectionQuality.className = 'quality-unknown';
      connectionQuality.title = 'Not enough tick data';
      return;
    }
    // Average interval between recent ticks
    var sum = 0;
    for (var i = 1; i < tickTimestamps.length; i++) {
      sum += tickTimestamps[i] - tickTimestamps[i - 1];
    }
    var avgInterval = sum / (tickTimestamps.length - 1);
    var ratio = avgInterval / knownTickInterval;

    if (ratio >= 0.8 && ratio <= 1.3) {
      connectionQuality.className = 'quality-good';
      connectionQuality.title = 'Ticks arriving on time (~' + Math.round(avgInterval / 1000) + 's avg)';
    } else if (ratio >= 0.5 && ratio <= 2.0) {
      connectionQuality.className = 'quality-warn';
      connectionQuality.title = 'Tick timing slightly off (~' + Math.round(avgInterval / 1000) + 's avg)';
    } else {
      connectionQuality.className = 'quality-bad';
      connectionQuality.title = 'Tick timing anomaly (~' + Math.round(avgInterval / 1000) + 's avg)';
    }
  }

  // -----------------------------------------------------------------------
  // Bot filter
  // -----------------------------------------------------------------------

  var botFilterEl = document.getElementById('bot-filter');

  function updateBotFilterOptions() {
    if (!botFilterEl || !world || !world.players) return;
    var current = botFilterEl.value;
    botFilterEl.innerHTML = '<option value="all">All Bots</option>';
    world.players.forEach(function (p) {
      var opt = document.createElement('option');
      opt.value = p.pubkeyHex;
      opt.textContent = shortKey(p.pubkeyHex);
      botFilterEl.appendChild(opt);
    });
    // Preserve selection
    if (current !== 'all') {
      var exists = world.players.some(function (p) { return p.pubkeyHex === current; });
      botFilterEl.value = exists ? current : 'all';
      if (!exists) activeBotFilter = 'all';
    }
  }

  function applyBotFilter(pubkey) {
    activeBotFilter = pubkey;
    var entries = eventLog.querySelectorAll('.event-entry');
    entries.forEach(function (entry) {
      var bot = entry.dataset.bot || '';
      var catOk = activeFilter === 'all' || entry.dataset.category === activeFilter;
      var botOk = pubkey === 'all' || bot === pubkey;
      entry.style.display = (catOk && botOk) ? '' : 'none';
    });
  }

  if (botFilterEl) {
    botFilterEl.addEventListener('change', function () {
      applyBotFilter(botFilterEl.value);
    });
  }

  // -----------------------------------------------------------------------
  // Keyboard shortcuts
  // -----------------------------------------------------------------------

  document.addEventListener('keydown', function (evt) {
    // Don't intercept if typing in an input/select
    if (evt.target.tagName === 'INPUT' || evt.target.tagName === 'SELECT' || evt.target.tagName === 'TEXTAREA') return;

    switch (evt.key) {
      case '+':
      case '=':
        zoomLevel = Math.min(2.0, zoomLevel + 0.1);
        applyZoom();
        evt.preventDefault();
        break;
      case '-':
      case '_':
        zoomLevel = Math.max(0.3, zoomLevel - 0.1);
        applyZoom();
        evt.preventDefault();
        break;
      case '0':
        zoomLevel = 1.0;
        applyZoom();
        evt.preventDefault();
        break;
      case 'Escape':
        if (helpOverlay && helpOverlay.style.display !== 'none') {
          toggleHelp();
        } else if (settingsOverlay && settingsOverlay.style.display !== 'none') {
          toggleSettings();
        } else {
          selectedSector = null;
          sectorDetails.innerHTML = '<p class="placeholder">Click a sector to view details</p>';
          renderGrid();
          renderTeleporterLinks();
        }
        evt.preventDefault();
        break;
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
        navigateSector(evt.key);
        evt.preventDefault();
        break;
      case 'c':
        if (clearEventsBtn) clearEventsBtn.click();
        break;
      case '?':
        toggleHelp();
        break;
      case 'p':
        toggleEventPause();
        break;
      case 'm':
        toggleToastMute();
        break;
      case 's':
        toggleSettings();
        break;
      case '[':
        cycleSpotlight(-1);
        break;
      case ']':
        cycleSpotlight(1);
        break;
      case ',':
        scrubberGo(Math.max(0, scrubberIndex - 1));
        break;
      case '.':
        scrubberGo(Math.min(scrubberEvents.length - 1, scrubberIndex + 1));
        break;
      case 'j':
        if (sectorXEl) sectorXEl.focus();
        break;
      case 'f':
        if (leaderboardSearchEl) leaderboardSearchEl.focus();
        break;
    }
  });

  function navigateSector(key) {
    if (!selectedSector) {
      selectedSector = { x: 0, y: 0 };
    } else {
      switch (key) {
        case 'ArrowUp':    selectedSector = { x: selectedSector.x, y: selectedSector.y - 1 }; break;
        case 'ArrowDown':  selectedSector = { x: selectedSector.x, y: selectedSector.y + 1 }; break;
        case 'ArrowLeft':  selectedSector = { x: selectedSector.x - 1, y: selectedSector.y }; break;
        case 'ArrowRight': selectedSector = { x: selectedSector.x + 1, y: selectedSector.y }; break;
      }
    }
    renderGrid();
    renderTeleporterLinks();
    renderSectorDetails(selectedSector);
  }

  // -----------------------------------------------------------------------
  // Touch zoom (pinch gesture on grid)
  // -----------------------------------------------------------------------

  var lastTouchDist = 0;
  if (sectorGrid) {
    sectorGrid.addEventListener('touchstart', function (evt) {
      if (evt.touches.length === 2) {
        var dx = evt.touches[0].clientX - evt.touches[1].clientX;
        var dy = evt.touches[0].clientY - evt.touches[1].clientY;
        lastTouchDist = Math.sqrt(dx * dx + dy * dy);
      }
    }, { passive: true });

    sectorGrid.addEventListener('touchmove', function (evt) {
      if (evt.touches.length === 2 && lastTouchDist > 0) {
        var dx = evt.touches[0].clientX - evt.touches[1].clientX;
        var dy = evt.touches[0].clientY - evt.touches[1].clientY;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var scale = dist / lastTouchDist;
        zoomLevel = Math.max(0.3, Math.min(2.0, zoomLevel * scale));
        applyZoom();
        lastTouchDist = dist;
      }
    }, { passive: true });

    sectorGrid.addEventListener('touchend', function () {
      lastTouchDist = 0;
    }, { passive: true });
  }

  // -----------------------------------------------------------------------
  // Help overlay
  // -----------------------------------------------------------------------

  var helpOverlay = document.getElementById('help-overlay');

  function toggleHelp() {
    if (!helpOverlay) return;
    helpOverlay.style.display = helpOverlay.style.display === 'none' ? 'flex' : 'none';
  }

  if (helpOverlay) {
    helpOverlay.addEventListener('click', function (evt) {
      if (evt.target === helpOverlay) toggleHelp();
    });
  }

  // -----------------------------------------------------------------------
  // Settings panel
  // -----------------------------------------------------------------------

  var settingsOverlay = document.getElementById('settings-overlay');
  var animationsEnabled = true;

  function toggleSettings() {
    if (!settingsOverlay) return;
    settingsOverlay.style.display = settingsOverlay.style.display === 'none' ? 'flex' : 'none';
  }

  if (settingsOverlay) {
    settingsOverlay.addEventListener('click', function (evt) {
      if (evt.target === settingsOverlay) toggleSettings();
    });
  }

  // Max events setting
  var maxEventsSelect = document.getElementById('setting-max-events');
  if (maxEventsSelect) {
    maxEventsSelect.addEventListener('change', function () {
      MAX_EVENTS = parseInt(maxEventsSelect.value, 10) || 200;
    });
  }

  // Animations setting
  var animationsCheckbox = document.getElementById('setting-animations');
  if (animationsCheckbox) {
    animationsCheckbox.addEventListener('change', function () {
      animationsEnabled = animationsCheckbox.checked;
    });
  }

  // Toast setting
  var toastsCheckbox = document.getElementById('setting-toasts');
  if (toastsCheckbox) {
    toastsCheckbox.addEventListener('change', function () {
      toastsMuted = !toastsCheckbox.checked;
      var btn = document.getElementById('mute-toasts');
      if (btn) btn.textContent = toastsMuted ? 'Unmute' : 'Mute';
    });
  }

  var spotlightAutoCheckbox = document.getElementById('setting-spotlight-auto');
  if (spotlightAutoCheckbox) {
    spotlightAutoCheckbox.addEventListener('change', function () {
      spotlightAutoEnabled = spotlightAutoCheckbox.checked;
      updateSpotlightAutoPick();
      updateSpotlightBanner();
      renderLeaderboard();
      renderPlayers();
    });
  }

  // Minimap setting
  var minimapCheckbox = document.getElementById('setting-minimap');
  var minimapContainer = document.getElementById('minimap-container');
  if (minimapCheckbox && minimapContainer) {
    minimapCheckbox.addEventListener('change', function () {
      minimapContainer.style.display = minimapCheckbox.checked ? 'block' : 'none';
    });
  }

  // -----------------------------------------------------------------------
  // Init
  // -----------------------------------------------------------------------

  if (leaderboardSearchEl) {
    leaderboardSearchEl.addEventListener('input', function () {
      leaderboardSearch = leaderboardSearchEl.value.trim();
      renderLeaderboard();
    });
  }

  if (playerSearchEl) {
    playerSearchEl.addEventListener('input', function () {
      playerSearch = playerSearchEl.value.trim();
      renderPlayers();
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll('.sort-btn'), function (btn) {
    btn.addEventListener('click', function () {
      var nextKey = btn.dataset.sort || 'overall';
      if (leaderboardSortKey === nextKey) leaderboardSortAsc = !leaderboardSortAsc;
      else {
        leaderboardSortKey = nextKey;
        leaderboardSortAsc = false;
      }
      Array.prototype.forEach.call(document.querySelectorAll('.sort-btn'), function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      renderLeaderboard();
    });
  });

  if (spotlightPrevBtn) spotlightPrevBtn.addEventListener('click', function () { cycleSpotlight(-1); });
  if (spotlightNextBtn) spotlightNextBtn.addEventListener('click', function () { cycleSpotlight(1); });
  if (spotlightClearBtn) spotlightClearBtn.addEventListener('click', function () {
    spotlightPlayer = null;
    spotlightAutoEnabled = false;
    updateSpotlightBanner();
    renderLeaderboard();
    renderPlayers();
    renderGrid();
    renderMinimap();
  });

  if (scrubberRange) {
    scrubberRange.addEventListener('input', function () {
      scrubberGo(parseInt(scrubberRange.value, 10) || 0);
    });
  }
  if (scrubberPrevBtn) scrubberPrevBtn.addEventListener('click', function () { scrubberGo(Math.max(0, scrubberIndex - 1)); });
  if (scrubberNextBtn) scrubberNextBtn.addEventListener('click', function () { scrubberGo(Math.min(scrubberEvents.length - 1, scrubberIndex + 1)); });
  if (scrubberPlayBtn) scrubberPlayBtn.addEventListener('click', function () { toggleScrubberPlayback(); });

  if (jumpSectorBtn) jumpSectorBtn.addEventListener('click', jumpToSectorFromInputs);
  if (sectorXEl) {
    sectorXEl.addEventListener('keydown', function (evt) {
      if (evt.key === 'Enter') jumpToSectorFromInputs();
    });
  }
  if (sectorYEl) {
    sectorYEl.addEventListener('keydown', function (evt) {
      if (evt.key === 'Enter') jumpToSectorFromInputs();
    });
  }

  setInterval(updateClock, 1000);
  updateClock();
  updateSpotlightBanner();
  renderIntelBriefing();
  renderColorLegend();
  connect();

})();
