import * as net from './net.js';
import {
  computeVisibilityPolygon,
  pointInPolygon,
  distToSegment,
  snapEndpoint,
  normalizeDeg,
} from './raycast.js';
import { DEMO_MAP_ID, getDemoMapCanvas, getDemoScenePreset } from './demo.js';

// ---------- Estado Global ----------
const state = {
  user: null,
  nickname: 'Jogador',
  isGM: false,
  playerPreview: false,
  room: null,
  scenes: [],
  scene: null,
  tokens: [],
  members: [],
  online: [],
  initiative: { entries: [], current_turn: 0 },
  diceLog: [],
  pings: [],
  tokens: [],
  bundles: [],
  selectedBundleId: null,
  members: [],

  tool: 'select', // select | pan | ruler | ping | wall | door | erase
  selectedTokenId: null,
  cam: { x: 0, y: 0, zoom: 0.85 },

  // Interação de ponteiro
  pointer: {
    down: false,
    mode: null, // pan | drag-token | rotate-token | draw-wall | draw-door | ruler
    startScreenX: 0,
    startScreenY: 0,
    startWorldX: 0,
    startWorldY: 0,
    rawWorldX: 0,
    rawWorldY: 0,
    curWorldX: 0,
    curWorldY: 0,
    camStartX: 0,
    camStartY: 0,
    dragTokenOffsetX: 0,
    dragTokenOffsetY: 0,
    moved: false,
  },

  lastFogResetAt: 0,
  calibratorOffset: 0,
};

const imageCache = new Map();
const fogCanvas = document.createElement('canvas');
const fogCtx = fogCanvas.getContext('2d');
const exploredCanvas = document.createElement('canvas');
const exploredCtx = exploredCanvas.getContext('2d');

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $('vtt-canvas');
const ctx = canvas.getContext('2d');
const calCanvas = $('calibrator-canvas');
const calCtx = calCanvas.getContext('2d');

let toastTimer = null;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function showLobbyError(msg) {
  const el = $('lobby-error');
  if (!msg) {
    el.classList.add('hidden');
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
}

function isViewingAsPlayer() {
  return !state.isGM || state.playerPreview;
}

function canControlToken(tk) {
  if (!tk) return false;
  if (state.isGM) return true;
  return tk.owner_id === state.user?.id;
}

function getSceneMeta() {
  return {
    gridMeters: 1.5,
    showGrid: true,
    snapGrid: false,
    dynamicVision: true,
    exploredFog: true,
    fogResetAt: 0,
    ...(state.scene?.meta || {}),
  };
}

function getTokenMeta(tk) {
  return {
    type: 'ally',
    color: '#38bdf8',
    visionMeters: 12,
    fovDeg: 360,
    ...(tk?.meta || {}),
  };
}

function getImage(url) {
  if (!url || url === DEMO_MAP_ID) return null;
  if (imageCache.has(url)) return imageCache.get(url);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  imageCache.set(url, img);
  return img;
}

// ---------- Conversões de Coordenada ----------
function screenToWorld(sx, sy) {
  return {
    x: (sx - state.cam.x) / state.cam.zoom,
    y: (sy - state.cam.y) / state.cam.zoom,
  };
}

function worldToScreen(wx, wy) {
  return {
    x: wx * state.cam.zoom + state.cam.x,
    y: wy * state.cam.zoom + state.cam.y,
  };
}

function fitCameraToScene() {
  if (!state.scene) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const sw = state.scene.width || 1600;
  const sh = state.scene.height || 1100;
  const zoom = Math.min((rect.width - 60) / sw, (rect.height - 60) / sh, 1.2);
  state.cam.zoom = Math.max(0.2, zoom);
  state.cam.x = (rect.width - sw * state.cam.zoom) / 2;
  state.cam.y = (rect.height - sh * state.cam.zoom) / 2;
  updateZoomLabel();
}

function updateZoomLabel() {
  $('btn-reset-zoom').textContent = `${Math.round(state.cam.zoom * 100)}%`;
}

function resetExploredFog() {
  if (!state.scene) return;
  exploredCanvas.width = state.scene.width || 1600;
  exploredCanvas.height = state.scene.height || 1100;
  exploredCtx.clearRect(0, 0, exploredCanvas.width, exploredCanvas.height);
}

// ---------- Lobby & Autenticação ----------

function switchLobbyTab(tab) {
  showLobbyError('');
  const isPlayer = tab === 'player';
  $('tab-player').classList.toggle('active', isPlayer);
  $('tab-gm').classList.toggle('active', !isPlayer);
  $('form-player-join').classList.toggle('hidden', !isPlayer);

  if (isPlayer) {
    $('gm-auth-box').classList.add('hidden');
    $('gm-rooms-box').classList.add('hidden');
  } else {
    refreshGmLobby();
  }
}

async function refreshGmLobby() {
  const session = await net.getSession();
  const isEmailUser = Boolean(session?.user && !session.user.is_anonymous && session.user.email);

  $('gm-auth-box').classList.toggle('hidden', isEmailUser);
  $('gm-rooms-box').classList.toggle('hidden', !isEmailUser);

  if (isEmailUser) {
    $('gm-user-email').textContent = session.user.email;
    await renderGmRooms();
  }
}

async function renderGmRooms() {
  const container = $('gm-rooms-list');
  container.innerHTML = '<span class="muted">Carregando salas...</span>';
  try {
    const rooms = await net.listGmRooms();
    if (!rooms.length) {
      container.innerHTML = '<span class="muted">Nenhuma sala criada ainda. Crie sua primeira campanha acima.</span>';
      return;
    }
    container.innerHTML = '';
    for (const r of rooms) {
      const div = document.createElement('div');
      div.className = 'room-item';
      div.innerHTML = `
        <div class="room-item-info">
          <span class="room-item-name"></span>
          <span class="room-item-code">Código: ${r.code}</span>
        </div>
        <div class="row">
          <button class="sm primary btn-open-room" type="button">Abrir</button>
          <button class="sm danger btn-del-room" type="button">×</button>
        </div>
      `;
      div.querySelector('.room-item-name').textContent = r.name;
      div.querySelector('.btn-open-room').onclick = async () => {
        const session = await net.getSession();
        const nick = session.user.email.split('@')[0] || 'Mestre';
        await enterRoom(r.id, session.user, nick, true);
      };
      div.querySelector('.btn-del-room').onclick = async () => {
        if (!confirm(`Excluir a sala "${r.name}" e todas as suas cenas?`)) return;
        await net.deleteRoom(r.id);
        await renderGmRooms();
      };
      container.appendChild(div);
    }
  } catch (err) {
    showLobbyError(err.message);
  }
}

// ---------- Entrada na Sala & Realtime ----------

async function enterRoom(roomId, user, nickname, isGM) {
  try {
    showLobbyError('');
    state.user = user;
    state.nickname = nickname;
    state.isGM = isGM;
    state.playerPreview = false;

    const snap = await net.fetchRoomSnapshot(roomId);
    state.room = snap.room;
    state.scenes = snap.scenes;
    state.scene = snap.activeScene;
    state.tokens = snap.tokens;
    state.members = snap.members;
    state.initiative = snap.initiative || { entries: [], current_turn: 0 };
    state.selectedTokenId = null;

    state.bundles = isGM ? await net.listBundles() : [];
    state.selectedBundleId = state.bundles[0]?.id || null;
    
    document.body.classList.toggle('role-player', !isGM);
    $('lobby-view').classList.add('hidden');
    $('app-view').classList.remove('hidden');

    const badge = $('role-badge');
    badge.textContent = isGM ? 'MESTRE' : `JOGADOR: ${nickname}`;
    badge.className = `badge ${isGM ? 'gm' : 'player'}`;
    $('room-code-btn').textContent = `SALA ${state.room.code}`;

    const inviteUrl = `${location.origin}${location.pathname}?sala=${state.room.code}`;
    $('invite-link-input').value = inviteUrl;

    resetExploredFog();
    state.lastFogResetAt = getSceneMeta().fogResetAt || 0;

    resizeCanvas();
    fitCameraToScene();
    refreshAllUI();
    setupRealtime();

    if (state.initiative.entries?.length) {
      $('init-bar').classList.remove('hidden');
    }
  } catch (err) {
    showLobbyError(err.message || 'Erro ao entrar na sala.');
  }
}

function setupRealtime() {
  net.connectRoom(
    state.room.id,
    { userId: state.user.id, nickname: state.nickname, role: state.isGM ? 'gm' : 'player' },
    {
      onStatus: (status) => {
        const ok = status === 'SUBSCRIBED';
        $('conn-dot').classList.toggle('ok', ok);
        $('conn-label').textContent = ok ? 'Conectado (Realtime)' : status;
      },
      onPresence: (online) => {
        state.online = online;
        renderOnlineList();
        // Garante que a lista de membros esteja fresca quando alguém entrar
        net.listRoomMembers(state.room.id).then((m) => {
          state.members = m;
          populateOwnerSelects();
        }).catch(() => {});
      },
      onTokenDrag: ({ id, x, y, facing_deg }) => {
        const tk = state.tokens.find((t) => t.id === id);
        if (tk) {
          tk.x = x;
          tk.y = y;
          if (typeof facing_deg === 'number') tk.facing_deg = facing_deg;
        }
      },
      onPing: (ping) => {
        state.pings.push({ ...ping, startedAt: performance.now() });
      },
      onDiceRoll: (entry) => {
        addDiceEntry(entry);
      },
      onSyncTokens: async () => {
        if (!state.scene) return;
        state.tokens = await net.listSceneTokens(state.scene.id);
        renderTokenList();
        renderTokenInspector();
      },
      onSyncScenes: async () => {
        const snap = await net.fetchRoomSnapshot(state.room.id);
        state.scenes = snap.scenes;
        renderSceneSelect();
      },
      onRoomUpdate: async (newRoom) => {
        const changedScene = newRoom.active_scene_id !== state.room.active_scene_id;
        state.room = newRoom;
        if (changedScene) {
          await switchLocalScene(newRoom.active_scene_id);
        }
      },
      onInitiativeUpdate: (newInit) => {
        if (!newInit) return;
        state.initiative = newInit;
        renderInitiative();
      },
      onMembersChanged: async () => {
        state.members = await net.listRoomMembers(state.room.id);
        populateOwnerSelects();
      },
    }
  );

  subscribeActiveScene();
}

function subscribeActiveScene() {
  if (!state.scene) return;
  net.connectScene(state.scene.id, {
    onSceneUpdate: (updated) => {
      const prevReset = state.lastFogResetAt;
      state.scene = updated;
      const idx = state.scenes.findIndex((s) => s.id === updated.id);
      if (idx >= 0) state.scenes[idx] = updated;

      const nextReset = getSceneMeta().fogResetAt || 0;
      if (nextReset !== prevReset) {
        state.lastFogResetAt = nextReset;
        resetExploredFog();
      }
      renderSceneSelect();
      renderSceneConfig();
    },
    onTokenChange: (payload) => {
      const { eventType, new: row, old } = payload;
      if (eventType === 'INSERT' && row) {
        if (!state.tokens.some((t) => t.id === row.id)) {
          state.tokens.push(row);
        }
      } else if (eventType === 'UPDATE' && row) {
        const idx = state.tokens.findIndex((t) => t.id === row.id);
        if (idx >= 0) state.tokens[idx] = row;
        else state.tokens.push(row);
      } else if (eventType === 'DELETE' && old) {
        state.tokens = state.tokens.filter((t) => t.id !== old.id);
        if (state.selectedTokenId === old.id) state.selectedTokenId = null;
      }
      renderTokenList();
      renderTokenInspector();
    },
  });
}

async function switchLocalScene(sceneId) {
  const snap = await net.fetchRoomSnapshot(state.room.id);
  state.scenes = snap.scenes;
  state.scene = snap.scenes.find((s) => s.id === sceneId) || snap.activeScene;
  state.tokens = state.scene ? await net.listSceneTokens(state.scene.id) : [];
  state.selectedTokenId = null;

  resetExploredFog();
  state.lastFogResetAt = getSceneMeta().fogResetAt || 0;
  fitCameraToScene();
  subscribeActiveScene();
  refreshAllUI();
}

// ---------- UI Sync ----------

function refreshAllUI() {
  renderSceneSelect();
  renderSceneConfig();
  populateOwnerSelects();
  renderTokenList();
  renderTokenInspector();
  renderBundles();
  renderInitiative();
  renderOnlineList();
}

function renderSceneSelect() {
  const sel = $('scene-select');
  sel.innerHTML = '';
  for (const s of state.scenes) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.name;
    opt.selected = s.id === state.scene?.id;
    sel.appendChild(opt);
  }
}

function renderSceneConfig() {
  if (!state.scene) return;
  const meta = getSceneMeta();
  $('sc-name').value = state.scene.name || '';
  $('sc-grid-size').value = state.scene.grid_size || 64;
  $('sc-grid-meters').value = meta.gridMeters ?? 1.5;
  $('sc-show-grid').checked = meta.showGrid !== false;
  $('sc-snap-grid').checked = Boolean(meta.snapGrid);
  $('sc-dynamic-vision').checked = meta.dynamicVision !== false;
  $('sc-explored-fog').checked = meta.exploredFog !== false;
}

function populateOwnerSelects() {
  const selects = [$('tk-new-owner'), $('ed-tk-owner')];
  for (const sel of selects) {
    const prev = sel.value;
    sel.innerHTML = '<option value="">Somente Mestre</option>';
    for (const m of state.members) {
      if (m.role === 'gm') continue;
      const opt = document.createElement('option');
      opt.value = m.user_id;
      opt.textContent = m.nickname;
      sel.appendChild(opt);
    }
    if (prev) sel.value = prev;
  }
  if (state.selectedTokenId) {
    const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
    if (tk) $('ed-tk-owner').value = tk.owner_id || '';
  }
}

function renderTokenList() {
  const list = $('token-list');
  list.innerHTML = '';

  const visibleTokens = state.isGM
    ? state.tokens
    : state.tokens.filter((t) => t.owner_id === state.user.id || getTokenMeta(t).type === 'ally');

  if (!visibleTokens.length) {
    list.innerHTML = '<span class="muted">Nenhum token disponível.</span>';
    return;
  }

  for (const tk of visibleTokens) {
    const meta = getTokenMeta(tk);
    const row = document.createElement('div');
    row.className = `token-row ${tk.id === state.selectedTokenId ? 'selected' : ''}`;
    const owner = state.members.find((m) => m.user_id === tk.owner_id)?.nickname;
    const tag = tk.is_hidden ? ' [OCULTO]' : owner ? ` (${owner})` : '';
    row.innerHTML = `
      <div class="row" style="min-width:0">
        <span class="token-dot" style="background:${meta.color}"></span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>
      </div>
      <span class="muted mono">${meta.type === 'enemy' ? 'INI' : 'ALI'}</span>
    `;
    row.querySelectorAll('span')[1].textContent = `${tk.name}${tag}`;
    row.onclick = () => {
      state.selectedTokenId = tk.id;
      renderTokenList();
      renderTokenInspector();
      centerOnPoint(tk.x, tk.y);
    };
    list.appendChild(row);
  }
}

function renderTokenInspector() {
  const box = $('token-inspector');
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk || !canControlToken(tk)) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');

  const meta = getTokenMeta(tk);
  $('ed-tk-name').value = tk.name;
  $('ed-tk-type').value = meta.type;
  $('ed-tk-color').value = meta.color;
  $('ed-tk-owner').value = tk.owner_id || '';
  const pct = Math.round((tk.scale || 1) * 100);
  $('ed-tk-scale').value = pct;
  $('ed-tk-scale-val').textContent = `${pct}%`;
  $('ed-tk-range').value = meta.visionMeters ?? 12;
  $('ed-tk-fov').value = meta.fovDeg ?? (meta.type === 'enemy' ? 85 : 360);
  const face = Math.round(normalizeDeg(tk.facing_deg || 0));
  $('ed-tk-facing').value = face;
  $('ed-tk-facing-val').textContent = `${face}°`;
  $('ed-tk-hidden').checked = Boolean(tk.is_hidden);
}

function renderOnlineList() {
  const box = $('online-list');
  box.innerHTML = '';
  const seen = new Set();
  for (const p of state.online) {
    if (seen.has(p.userId)) continue;
    seen.add(p.userId);
    const div = document.createElement('div');
    div.className = 'row between';
    div.innerHTML = `
      <span><span class="status-dot ok"></span><strong class="u-nick"></strong></span>
      <span class="badge ${p.role === 'gm' ? 'gm' : 'player'}">${p.role === 'gm' ? 'GM' : 'JOG'}</span>
    `;
    div.querySelector('.u-nick').textContent = p.nickname || 'Sem nome';
    box.appendChild(div);
  }
  if (!seen.size) {
    box.innerHTML = '<span class="muted">Conectando presença...</span>';
  }
}

function centerOnPoint(wx, wy) {
  const rect = canvas.getBoundingClientRect();
  state.cam.x = rect.width / 2 - wx * state.cam.zoom;
  state.cam.y = rect.height / 2 - wy * state.cam.zoom;
}

// ---------- Iniciativa ----------

function renderInitiative() {
  const box = $('init-entries');
  const entries = state.initiative?.entries || [];
  const cur = state.initiative?.current_turn || 0;
  box.innerHTML = '';

  if (!entries.length) {
    box.innerHTML = '<span class="muted">Sem combatentes</span>';
    return;
  }

  entries.forEach((e, idx) => {
    const chip = document.createElement('div');
    chip.className = `init-chip ${idx === cur ? 'current' : ''}`;
    chip.innerHTML = `<span class="val">${e.value}</span><span class="iname"></span>`;
    chip.querySelector('.iname').textContent = e.name;

    if (state.isGM) {
      const del = document.createElement('button');
      del.className = 'del-init';
      del.textContent = '×';
      del.onclick = async () => {
        const next = entries.filter((_, i) => i !== idx);
        const nextTurn = next.length ? Math.min(cur, next.length - 1) : 0;
        state.initiative = { ...state.initiative, entries: next, current_turn: nextTurn };
        renderInitiative();
        await net.saveInitiative(state.room.id, next, nextTurn);
      };
      chip.appendChild(del);
    }
    box.appendChild(chip);
  });
}

// ---------- Rolador de Dados ----------

function rollDiceExpression(expr) {
  const clean = expr.replace(/\s+/g, '').toLowerCase();
  const match = clean.match(/^(\d*)d(\d+)([+-]\d+)?$/);
  if (!match) throw new Error('Use o formato NdX ou NdX+M (ex.: 1d20+3, 1d100).');

  const count = Math.min(20, Math.max(1, parseInt(match[1] || '1', 10)));
  const sides = Math.min(1000, Math.max(2, parseInt(match[2], 10)));
  const mod = parseInt(match[3] || '0', 10);

  const rolls = [];
  for (let i = 0; i < count; i++) {
    rolls.push(Math.floor(Math.random() * sides) + 1);
  }
  const sum = rolls.reduce((a, b) => a + b, 0);
  const entry = {
    nickname: state.nickname,
    expr: `${count}d${sides}${mod ? (mod > 0 ? `+${mod}` : mod) : ''}`,
    rolls,
    mod,
    total: sum + mod,
    ts: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
  };

  addDiceEntry(entry);
  net.sendDiceRoll(entry);
  $('dice-panel').classList.remove('hidden');
}

function addDiceEntry(entry) {
  state.diceLog.unshift(entry);
  if (state.diceLog.length > 30) state.diceLog.pop();
  const box = $('dice-log');
  box.innerHTML = '';
  for (const e of state.diceLog) {
    const div = document.createElement('div');
    div.className = 'dice-entry';
    div.innerHTML = `
      <div class="row between">
        <strong class="d-who"></strong>
        <span class="muted mono">${e.ts || ''}</span>
      </div>
      <div class="row between" style="margin-top:2px">
        <span class="mono muted">${e.expr} [${e.rolls.join(', ')}]${e.mod ? (e.mod > 0 ? ` +${e.mod}` : ` ${e.mod}`) : ''}</span>
        <span class="total">${e.total}</span>
      </div>
    `;
    div.querySelector('.d-who').textContent = e.nickname;
    box.appendChild(div);
  }
}

// ---------- Renderização Canvas (60 FPS) ----------

function getBlockingSegments() {
  if (!state.scene) return [];
  const walls = state.scene.walls || [];
  const closedDoors = (state.scene.doors || []).filter((d) => !d.open);
  const w = state.scene.width || 1600;
  const h = state.scene.height || 1100;
  const bounds = [
    { x1: 0, y1: 0, x2: w, y2: 0 },
    { x1: w, y1: 0, x2: w, y2: h },
    { x1: w, y1: h, x2: 0, y2: h },
    { x1: 0, y1: h, x2: 0, y2: 0 },
  ];
  return [...walls, ...closedDoors, ...bounds];
}

function getTokenRadiusPx(tk) {
  const grid = state.scene?.grid_size || 64;
  return grid * 0.42;
}

function drawPolygonPath(c, poly) {
  if (!poly || poly.length < 3) return;
  c.beginPath();
  c.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) {
    c.lineTo(poly[i].x, poly[i].y);
  }
  c.closePath();
}

function drawTokenSprite(tk) {
  const meta = getTokenMeta(tk);
  const baseR = getTokenRadiusPx(tk);
  const scale = tk.scale || 1.0;
  const effAngle = ((normalizeDeg((tk.facing_deg || 0) + (tk.fov_offset_deg || 0))) * Math.PI) / 180;
  const img = tk.image_url ? getImage(tk.image_url) : null;

  ctx.save();
  ctx.translate(tk.x, tk.y);
  if (tk.is_hidden) ctx.globalAlpha = 0.45;

  // Anel de seleção
  if (tk.id === state.selectedTokenId) {
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.5 / state.cam.zoom;
    ctx.beginPath();
    ctx.arc(0, 0, baseR + 5, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (img && img.complete && img.naturalWidth > 0) {
    // Base sutil sob silhueta PNG transparente
    ctx.fillStyle = `${meta.color}33`;
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, baseR * 0.88, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const maxDim = baseR * 2 * scale;
    const ratio = img.naturalWidth / img.naturalHeight;
    const dw = ratio >= 1 ? maxDim : maxDim * ratio;
    const dh = ratio >= 1 ? maxDim / ratio : maxDim;

    ctx.save();
    ctx.rotate((normalizeDeg(tk.facing_deg || 0) * Math.PI) / 180);
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  } else {
    // Token vetorial tático
    ctx.fillStyle = '#11151c';
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, baseR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Iniciais
    ctx.fillStyle = '#eef2f7';
    ctx.font = `700 ${Math.max(12, Math.round(baseR * 0.72))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const initials = (tk.name || '?').trim().slice(0, 2).toUpperCase();
    ctx.fillText(initials, 0, 1);
  }

  // Seta discreta indicando a direção real do FOV
  const arrowDist = baseR + 9;
  const ax = Math.cos(effAngle) * arrowDist;
  const ay = Math.sin(effAngle) * arrowDist;
  ctx.fillStyle = meta.type === 'enemy' ? '#ef4444' : '#f59e0b';
  ctx.beginPath();
  ctx.arc(ax, ay, 4, 0, Math.PI * 2);
  ctx.fill();

  // Alça de rotação para token selecionado controlável
  if (tk.id === state.selectedTokenId && canControlToken(tk)) {
    const rotDist = baseR + 22;
    const rx = Math.cos(effAngle) * rotDist;
    const ry = Math.sin(effAngle) * rotDist;
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(rx, ry);
    ctx.stroke();

    ctx.fillStyle = '#090b0f';
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(rx, ry, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Nome do token
  ctx.font = '600 11.5px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const labelW = ctx.measureText(tk.name).width + 10;
  ctx.fillStyle = 'rgba(9, 11, 15, 0.8)';
  ctx.fillRect(-labelW / 2, baseR + 8, labelW, 17);
  ctx.fillStyle = '#eef2f7';
  ctx.fillText(tk.name, 0, baseR + 10);

  ctx.restore();
}

function renderFrame() {
  requestAnimationFrame(renderFrame);
  if (!state.scene || $('app-view').classList.contains('hidden')) return;

  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#06070a';
  ctx.fillRect(0, 0, rect.width, rect.height);

  const scene = state.scene;
  const meta = getSceneMeta();
  const sw = scene.width || 1600;
  const sh = scene.height || 1100;
  const grid = scene.grid_size || 64;
  const pxPerMeter = grid / (meta.gridMeters || 1.5);
  const asPlayer = isViewingAsPlayer();

  // Calcula polígonos de visão dos aliados (visão compartilhada)
  const segments = getBlockingSegments();
  const allyPolys = [];
  const enemyCones = [];

  if (meta.dynamicVision) {
    for (const tk of state.tokens) {
      const tm = getTokenMeta(tk);
      const radiusPx = (tm.visionMeters || 12) * pxPerMeter;
      const facing = normalizeDeg((tk.facing_deg || 0) + (tk.fov_offset_deg || 0));

      if (tm.type === 'ally' && !tk.is_hidden) {
        const poly = computeVisibilityPolygon(tk.x, tk.y, radiusPx, segments, facing, tm.fovDeg || 360);
        allyPolys.push(poly);
      } else if (tm.type === 'enemy' && (!asPlayer || !tk.is_hidden)) {
        const cone = computeVisibilityPolygon(tk.x, tk.y, radiusPx, segments, facing, tm.fovDeg || 85);
        enemyCones.push({ tk, cone, color: tm.color || '#ef4444' });
      }
    }
  }

  // Atualiza névoa explorada
  if (meta.dynamicVision && meta.exploredFog && allyPolys.length) {
    if (exploredCanvas.width !== sw || exploredCanvas.height !== sh) {
      resetExploredFog();
    }
    exploredCtx.fillStyle = '#ffffff';
    for (const poly of allyPolys) {
      drawPolygonPath(exploredCtx, poly);
      exploredCtx.fill();
    }
  }

  ctx.save();
  ctx.translate(state.cam.x, state.cam.y);
  ctx.scale(state.cam.zoom, state.cam.zoom);

  // 1. Mapa
  ctx.fillStyle = '#11151c';
  ctx.fillRect(0, 0, sw, sh);
  if (scene.map_url === DEMO_MAP_ID) {
    ctx.drawImage(getDemoMapCanvas(), 0, 0, sw, sh);
  } else if (scene.map_url) {
    const mapImg = getImage(scene.map_url);
    if (mapImg && mapImg.complete && mapImg.naturalWidth > 0) {
      ctx.drawImage(mapImg, 0, 0, sw, sh);
    }
  }

  // 2. Grade
  if (meta.showGrid) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1 / state.cam.zoom;
    ctx.beginPath();
    for (let x = 0; x <= sw; x += grid) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, sh);
    }
    for (let y = 0; y <= sh; y += grid) {
      ctx.moveTo(0, y);
      ctx.lineTo(sw, y);
    }
    ctx.stroke();
  }

  // 3. Cones de visão dos inimigos
  for (const ec of enemyCones) {
    const enemySeen =
      !asPlayer || !meta.dynamicVision || allyPolys.some((p) => pointInPolygon(ec.tk.x, ec.tk.y, p));
    if (!enemySeen && asPlayer) continue;

    ctx.save();
    if (asPlayer && meta.dynamicVision && allyPolys.length) {
      ctx.beginPath();
      for (const p of allyPolys) {
        if (p.length < 3) continue;
        ctx.moveTo(p[0].x, p[0].y);
        for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
        ctx.closePath();
      }
      ctx.clip();
    }
    drawPolygonPath(ctx, ec.cone);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.45)';
    ctx.lineWidth = 1.5 / state.cam.zoom;
    ctx.stroke();
    ctx.restore();
  }

  // 4. Tokens inimigos (ocultos fora da visão compartilhada para jogadores)
  for (const tk of state.tokens) {
    const tm = getTokenMeta(tk);
    if (tm.type !== 'enemy') continue;
    if (asPlayer) {
      if (tk.is_hidden) continue;
      if (meta.dynamicVision && !allyPolys.some((p) => pointInPolygon(tk.x, tk.y, p))) continue;
    }
    drawTokenSprite(tk);
  }

  // 5. Névoa de Guerra (Dinâmica + Explorada)
  if (meta.dynamicVision) {
    if (fogCanvas.width !== sw || fogCanvas.height !== sh) {
      fogCanvas.width = sw;
      fogCanvas.height = sh;
    }
    fogCtx.globalCompositeOperation = 'source-over';
    fogCtx.clearRect(0, 0, sw, sh);
    fogCtx.fillStyle = asPlayer ? 'rgba(4, 6, 9, 0.97)' : 'rgba(4, 6, 9, 0.56)';
    fogCtx.fillRect(0, 0, sw, sh);

    if (meta.exploredFog) {
      fogCtx.globalCompositeOperation = 'destination-out';
      fogCtx.globalAlpha = asPlayer ? 0.38 : 0.45;
      fogCtx.drawImage(exploredCanvas, 0, 0);
      fogCtx.globalAlpha = 1;
    }

    fogCtx.globalCompositeOperation = 'destination-out';
    fogCtx.fillStyle = '#000000';
    for (const poly of allyPolys) {
      drawPolygonPath(fogCtx, poly);
      fogCtx.fill();
    }
    fogCtx.globalCompositeOperation = 'source-over';

    ctx.drawImage(fogCanvas, 0, 0);
  }

  // 6. Tokens aliados sempre nítidos sobre a névoa
  for (const tk of state.tokens) {
    const tm = getTokenMeta(tk);
    if (tm.type !== 'ally') continue;
    if (asPlayer && tk.is_hidden) continue;
    drawTokenSprite(tk);
  }

  // 7. Paredes e Portas
  const walls = scene.walls || [];
  const doors = scene.doors || [];

  if (!asPlayer) {
    // Visão tática completa do Mestre
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3 / state.cam.zoom;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const w of walls) {
      ctx.moveTo(w.x1, w.y1);
      ctx.lineTo(w.x2, w.y2);
    }
    ctx.stroke();
  }

  for (const d of doors) {
    // Jogadores só veem portas que estão no campo de visão (ou se visão dinâmica desligada)
    const mx = (d.x1 + d.x2) / 2;
    const my = (d.y1 + d.y2) / 2;
    if (asPlayer && meta.dynamicVision) {
      const nearSight = allyPolys.some(
        (p) => pointInPolygon(mx, my, p) || pointInPolygon(d.x1, d.y1, p) || pointInPolygon(d.x2, d.y2, p)
      );
      if (!nearSight) continue;
    }

    ctx.save();
    ctx.strokeStyle = d.open ? '#10b981' : '#f59e0b';
    ctx.lineWidth = (d.open ? 2.5 : 5) / state.cam.zoom;
    if (d.open) ctx.setLineDash([6 / state.cam.zoom, 6 / state.cam.zoom]);
    ctx.beginPath();
    ctx.moveTo(d.x1, d.y1);
    ctx.lineTo(d.x2, d.y2);
    ctx.stroke();
    ctx.restore();

    if (!asPlayer) {
      ctx.fillStyle = d.open ? '#10b981' : '#f59e0b';
      ctx.beginPath();
      ctx.arc(mx, my, 5 / state.cam.zoom, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (!asPlayer && (state.tool === 'wall' || state.tool === 'door')) {
    const anchors = new Set();
    ctx.save();
    for (const [segments, color] of [[walls, '#38bdf8'], [doors, '#f59e0b']]) {
      ctx.fillStyle = '#090b0f';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 / state.cam.zoom;
      for (const segment of segments) {
        for (const point of [[segment.x1, segment.y1], [segment.x2, segment.y2]]) {
          const key = `${point[0]},${point[1]}`;
          if (anchors.has(key)) continue;
          anchors.add(key);
          ctx.beginPath();
          ctx.arc(point[0], point[1], 6 / state.cam.zoom, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // 8. Preview de desenho (parede, porta ou régua)
  if (state.pointer.down && (state.pointer.mode === 'draw-wall' || state.pointer.mode === 'draw-door')) {
    ctx.strokeStyle = state.pointer.mode === 'draw-door' ? '#f59e0b' : '#38bdf8';
    ctx.lineWidth = 3 / state.cam.zoom;
    ctx.beginPath();
    ctx.moveTo(state.pointer.startWorldX, state.pointer.startWorldY);
    ctx.lineTo(state.pointer.curWorldX, state.pointer.curWorldY);
    ctx.stroke();
  }

  if (state.pointer.down && state.pointer.mode === 'ruler') {
    const x1 = state.pointer.startWorldX;
    const y1 = state.pointer.startWorldY;
    const x2 = state.pointer.curWorldX;
    const y2 = state.pointer.curWorldY;
    const distPx = Math.hypot(x2 - x1, y2 - y1);
    const meters = (distPx / grid) * (meta.gridMeters || 1.5);
    const cells = distPx / grid;

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.5 / state.cam.zoom;
    ctx.setLineDash([7 / state.cam.zoom, 5 / state.cam.zoom]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);

    const label = `${meters.toFixed(1)} m (${cells.toFixed(1)} q)`;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    ctx.font = `700 ${13 / state.cam.zoom}px monospace`;
    const tw = ctx.measureText(label).width + 12 / state.cam.zoom;
    const th = 22 / state.cam.zoom;
    ctx.fillStyle = 'rgba(9, 11, 15, 0.9)';
    ctx.fillRect(mx - tw / 2, my - th / 2, tw, th);
    ctx.fillStyle = '#f59e0b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, mx, my);
  }

  // 9. Pings animados
  const now = performance.now();
  state.pings = state.pings.filter((p) => now - p.startedAt < 2200);
  for (const p of state.pings) {
    const t = (now - p.startedAt) / 2200;
    const r = (14 + t * 54) / state.cam.zoom;
    ctx.save();
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = p.color || '#f59e0b';
    ctx.lineWidth = 3 / state.cam.zoom;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = p.color || '#f59e0b';
    ctx.font = `700 ${12 / state.cam.zoom}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(p.nickname || 'Ping', p.x, p.y - r - 6 / state.cam.zoom);
    ctx.restore();
  }

  ctx.restore();
}

// ---------- Interação de Ponteiro no Canvas ----------

function hitTestRotateHandle(wx, wy) {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk || !canControlToken(tk)) return false;
  const effAngle = ((normalizeDeg((tk.facing_deg || 0) + (tk.fov_offset_deg || 0))) * Math.PI) / 180;
  const rotDist = getTokenRadiusPx(tk) + 22;
  const rx = tk.x + Math.cos(effAngle) * rotDist;
  const ry = tk.y + Math.sin(effAngle) * rotDist;
  return Math.hypot(wx - rx, wy - ry) <= 14 / state.cam.zoom;
}

function hitTestToken(wx, wy) {
  for (let i = state.tokens.length - 1; i >= 0; i--) {
    const tk = state.tokens[i];
    const r = getTokenRadiusPx(tk);
    if (Math.hypot(wx - tk.x, wy - tk.y) <= r + 4) {
      if (isViewingAsPlayer() && tk.is_hidden) continue;
      return tk;
    }
  }
  return null;
}

function hitTestDoor(wx, wy) {
  const doors = state.scene?.doors || [];
  const tol = Math.max(12, 14 / state.cam.zoom);
  return doors.find((d) => distToSegment(wx, wy, d) <= tol) || null;
}

function updateDrawingEndpoint(x, y, constrain) {
  const origin = { x: state.pointer.startWorldX, y: state.pointer.startWorldY };
  let axis = null;
  if (constrain) {
    axis = Math.abs(x - origin.x) >= Math.abs(y - origin.y) ? 'horizontal' : 'vertical';
    if (axis === 'horizontal') y = origin.y;
    else x = origin.x;
  }

  const snapped = snapEndpoint(
    x,
    y,
    state.scene.walls || [],
    state.scene.doors || [],
    12 / state.cam.zoom,
    axis,
    origin
  );
  state.pointer.curWorldX = snapped.x;
  state.pointer.curWorldY = snapped.y;
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', async (e) => {
  if (!state.scene) return;
  canvas.setPointerCapture(e.pointerId);
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const w = screenToWorld(sx, sy);

  state.pointer.down = true;
  state.pointer.moved = false;
  state.pointer.startScreenX = sx;
  state.pointer.startScreenY = sy;
  state.pointer.startWorldX = w.x;
  state.pointer.startWorldY = w.y;
  state.pointer.curWorldX = w.x;
  state.pointer.curWorldY = w.y;
  state.pointer.rawWorldX = w.x;
  state.pointer.rawWorldY = w.y;

  // Botão direito / meio ou ferramenta Mapa => Pan
  if (e.button === 1 || e.button === 2 || state.tool === 'pan') {
    state.pointer.mode = 'pan';
    state.pointer.camStartX = state.cam.x;
    state.pointer.camStartY = state.cam.y;
    return;
  }

  if (state.tool === 'ping') {
    const ping = {
      x: w.x,
      y: w.y,
      color: state.isGM ? '#f59e0b' : '#38bdf8',
      nickname: state.nickname,
    };
    state.pings.push({ ...ping, startedAt: performance.now() });
    net.sendPing(ping);
    state.pointer.down = false;
    return;
  }

  if (state.tool === 'ruler') {
    state.pointer.mode = 'ruler';
    return;
  }

  if (state.isGM && (state.tool === 'wall' || state.tool === 'door')) {
    const snapped = snapEndpoint(
      w.x,
      w.y,
      state.scene.walls || [],
      state.scene.doors || [],
      12 / state.cam.zoom
    );
    state.pointer.startWorldX = snapped.x;
    state.pointer.startWorldY = snapped.y;
    state.pointer.curWorldX = snapped.x;
    state.pointer.curWorldY = snapped.y;
    state.pointer.mode = state.tool === 'wall' ? 'draw-wall' : 'draw-door';
    return;
  }

  if (state.isGM && state.tool === 'erase') {
    state.pointer.down = false;
    const tol = Math.max(10, 12 / state.cam.zoom);
    const doors = state.scene.doors || [];
    const doorIdx = doors.findIndex((d) => distToSegment(w.x, w.y, d) <= tol);
    if (doorIdx >= 0) {
      const nextDoors = doors.filter((_, i) => i !== doorIdx);
      state.scene.doors = nextDoors;
      await net.updateScene(state.scene.id, { doors: nextDoors });
      return;
    }
    const walls = state.scene.walls || [];
    const wallIdx = walls.findIndex((wl) => distToSegment(w.x, w.y, wl) <= tol);
    if (wallIdx >= 0) {
      const nextWalls = walls.filter((_, i) => i !== wallIdx);
      state.scene.walls = nextWalls;
      await net.updateScene(state.scene.id, { walls: nextWalls });
    }
    return;
  }

  // Modo Selecionar / Mover
  if (hitTestRotateHandle(w.x, w.y)) {
    state.pointer.mode = 'rotate-token';
    return;
  }

  const tk = hitTestToken(w.x, w.y);
  if (tk) {
    state.selectedTokenId = tk.id;
    renderTokenList();
    renderTokenInspector();
    if (canControlToken(tk)) {
      state.pointer.mode = 'drag-token';
      state.pointer.dragTokenOffsetX = tk.x - w.x;
      state.pointer.dragTokenOffsetY = tk.y - w.y;
    } else {
      state.pointer.down = false;
    }
    return;
  }

  // Mestre clicando em porta => abre/fecha
  if (state.isGM) {
    const door = hitTestDoor(w.x, w.y);
    if (door) {
      door.open = !door.open;
      await net.updateScene(state.scene.id, { doors: state.scene.doors });
      state.pointer.down = false;
      return;
    }
  }

  // Clicou no vazio => desseleciona e permite pan leve
  state.selectedTokenId = null;
  renderTokenList();
  renderTokenInspector();
  state.pointer.mode = 'pan';
  state.pointer.camStartX = state.cam.x;
  state.pointer.camStartY = state.cam.y;
});

canvas.addEventListener('pointermove', (e) => {
  if (!state.scene) return;
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const w = screenToWorld(sx, sy);

  $('coord-label').textContent = `${Math.round(w.x)}, ${Math.round(w.y)}`;

  if (!state.pointer.down) return;
  state.pointer.rawWorldX = w.x;
  state.pointer.rawWorldY = w.y;
  if (Math.hypot(sx - state.pointer.startScreenX, sy - state.pointer.startScreenY) > 3) {
    state.pointer.moved = true;
  }

  if (state.pointer.mode === 'pan') {
    state.cam.x = state.pointer.camStartX + (sx - state.pointer.startScreenX);
    state.cam.y = state.pointer.camStartY + (sy - state.pointer.startScreenY);
    return;
  }

  if (state.pointer.mode === 'ruler') {
    state.pointer.curWorldX = w.x;
    state.pointer.curWorldY = w.y;
    return;
  }

  if (state.pointer.mode === 'draw-wall' || state.pointer.mode === 'draw-door') {
    updateDrawingEndpoint(w.x, w.y, e.shiftKey);
    return;
  }

  if (state.pointer.mode === 'drag-token') {
    const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
    if (!tk) return;
    tk.x = w.x + state.pointer.dragTokenOffsetX;
    tk.y = w.y + state.pointer.dragTokenOffsetY;
    net.sendTokenDrag({ id: tk.id, x: tk.x, y: tk.y, facing_deg: tk.facing_deg });
    return;
  }

  if (state.pointer.mode === 'rotate-token') {
    const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
    if (!tk) return;
    const rawDeg = (Math.atan2(w.y - tk.y, w.x - tk.x) * 180) / Math.PI;
    tk.facing_deg = normalizeDeg(rawDeg - (tk.fov_offset_deg || 0));
    $('ed-tk-facing').value = Math.round(tk.facing_deg);
    $('ed-tk-facing-val').textContent = `${Math.round(tk.facing_deg)}°`;
    net.sendTokenDrag({ id: tk.id, x: tk.x, y: tk.y, facing_deg: tk.facing_deg });
  }
});

canvas.addEventListener('pointerup', async (e) => {
  if (!state.pointer.down) return;
  const mode = state.pointer.mode;
  if (mode === 'draw-wall' || mode === 'draw-door') {
    const rect = canvas.getBoundingClientRect();
    const w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    updateDrawingEndpoint(w.x, w.y, e.shiftKey);
  }
  state.pointer.down = false;
  state.pointer.mode = null;

  if (mode === 'drag-token' || mode === 'rotate-token') {
    const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
    if (!tk || !state.pointer.moved) return;
    const meta = getSceneMeta();
    if (mode === 'drag-token' && meta.snapGrid && !e.altKey) {
      const g = state.scene.grid_size || 64;
      tk.x = Math.floor(tk.x / g) * g + g / 2;
      tk.y = Math.floor(tk.y / g) * g + g / 2;
    }
    try {
      await net.updateToken(tk.id, { x: tk.x, y: tk.y, facing_deg: tk.facing_deg });
    } catch (err) {
      showToast(`Erro ao salvar posição: ${err.message}`);
    }
    return;
  }

  if (mode === 'draw-wall' || mode === 'draw-door') {
    const seg = {
      id: crypto.randomUUID(),
      x1: Math.round(state.pointer.startWorldX),
      y1: Math.round(state.pointer.startWorldY),
      x2: Math.round(state.pointer.curWorldX),
      y2: Math.round(state.pointer.curWorldY),
    };
    if (Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1) < 8) return;

    if (mode === 'draw-wall') {
      const walls = [...(state.scene.walls || []), seg];
      state.scene.walls = walls;
      await net.updateScene(state.scene.id, { walls });
    } else {
      const doors = [...(state.scene.doors || []), { ...seg, open: false }];
      state.scene.doors = doors;
      await net.updateScene(state.scene.id, { doors });
    }
  }
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);

    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    state.cam.zoom = Math.min(4, Math.max(0.2, state.cam.zoom * factor));
    state.cam.x = sx - before.x * state.cam.zoom;
    state.cam.y = sy - before.y * state.cam.zoom;
    updateZoomLabel();
  },
  { passive: false }
);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Shift' && state.pointer.down &&
    (state.pointer.mode === 'draw-wall' || state.pointer.mode === 'draw-door')) {
    updateDrawingEndpoint(state.pointer.rawWorldX, state.pointer.rawWorldY, true);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.key === 'Shift' && state.pointer.down &&
    (state.pointer.mode === 'draw-wall' || state.pointer.mode === 'draw-door')) {
    updateDrawingEndpoint(state.pointer.rawWorldX, state.pointer.rawWorldY, false);
  }
});

// ---------- Calibrador Visual de Direção FOV ----------

function drawCalibrator() {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk) return;

  const w = calCanvas.width;
  const h = calCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const r = 95;

  calCtx.clearRect(0, 0, w, h);

  // Círculo de bússola
  calCtx.strokeStyle = '#2a3342';
  calCtx.lineWidth = 1.5;
  calCtx.beginPath();
  calCtx.arc(cx, cy, r, 0, Math.PI * 2);
  calCtx.stroke();

  // Cone de visualização (mostra onde o FOV vai apontar relativo à arte)
  const rad = (state.calibratorOffset * Math.PI) / 180;
  const half = (40 * Math.PI) / 180;
  calCtx.fillStyle = 'rgba(245, 158, 11, 0.22)';
  calCtx.beginPath();
  calCtx.moveTo(cx, cy);
  calCtx.arc(cx, cy, r, rad - half, rad + half);
  calCtx.closePath();
  calCtx.fill();

  // Seta frontal
  const ax = cx + Math.cos(rad) * r;
  const ay = cy + Math.sin(rad) * r;
  calCtx.strokeStyle = '#f59e0b';
  calCtx.lineWidth = 2.5;
  calCtx.beginPath();
  calCtx.moveTo(cx, cy);
  calCtx.lineTo(ax, ay);
  calCtx.stroke();

  calCtx.fillStyle = '#f59e0b';
  calCtx.beginPath();
  calCtx.arc(ax, ay, 5, 0, Math.PI * 2);
  calCtx.fill();

  // Arte do token sem rotação de jogo (0°) para calibrar o offset original da imagem
  const img = tk.image_url ? getImage(tk.image_url) : null;
  if (img && img.complete && img.naturalWidth > 0) {
    const maxDim = 110;
    const ratio = img.naturalWidth / img.naturalHeight;
    const dw = ratio >= 1 ? maxDim : maxDim * ratio;
    const dh = ratio >= 1 ? maxDim / ratio : maxDim;
    calCtx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    calCtx.fillStyle = '#181e28';
    calCtx.strokeStyle = getTokenMeta(tk).color;
    calCtx.lineWidth = 3;
    calCtx.beginPath();
    calCtx.arc(cx, cy, 34, 0, Math.PI * 2);
    calCtx.fill();
    calCtx.stroke();
  }

  $('cal-deg-label').textContent = `${Math.round(state.calibratorOffset)}°`;
}

let calDragging = false;
function updateCalibratorFromEvent(e) {
  const rect = calCanvas.getBoundingClientRect();
  const x = e.clientX - rect.left - rect.width / 2;
  const y = e.clientY - rect.top - rect.height / 2;
  state.calibratorOffset = normalizeDeg((Math.atan2(y, x) * 180) / Math.PI);
  drawCalibrator();
}

calCanvas.addEventListener('pointerdown', (e) => {
  calDragging = true;
  updateCalibratorFromEvent(e);
});
calCanvas.addEventListener('pointermove', (e) => {
  if (calDragging) updateCalibratorFromEvent(e);
});
window.addEventListener('pointerup', () => {
  calDragging = false;
});

// ---------- Exportar / Importar Backup .json ----------

async function urlToWebPDataUrl(url) {
  if (!url || url === DEMO_MAP_ID || url.startsWith('data:')) return url;
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
  } catch {
    return url;
  }
}

async function exportCampaignJson() {
  showToast('Gerando backup .json...');
  const exportedScenes = [];

  for (const s of state.scenes) {
    const tks = await net.listSceneTokens(s.id);
    const mapEmbedded = await urlToWebPDataUrl(s.map_url);
    const exportedTokens = [];
    for (const tk of tks) {
      exportedTokens.push({
        name: tk.name,
        image_url: await urlToWebPDataUrl(tk.image_url),
        x: tk.x,
        y: tk.y,
        scale: tk.scale,
        facing_deg: tk.facing_deg,
        fov_offset_deg: tk.fov_offset_deg,
        is_hidden: tk.is_hidden,
        meta: tk.meta || {},
      });
    }
    exportedScenes.push({
      name: s.name,
      map_url: mapEmbedded,
      grid_size: s.grid_size,
      width: s.width,
      height: s.height,
      walls: s.walls || [],
      doors: s.doors || [],
      meta: s.meta || {},
      tokens: exportedTokens,
    });
  }

  const payload = {
    format: 'umbravtt-online-v1',
    exportedAt: new Date().toISOString(),
    roomName: state.room.name,
    initiative: state.initiative,
    scenes: exportedScenes,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `umbravtt-${state.room.code.toLowerCase()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast('Backup exportado.');
}

async function importCampaignJson(file) {
  try {
    showToast('Importando campanha...');
    const text = await file.text();
    const data = JSON.parse(text);
    if (!Array.isArray(data.scenes) || !data.scenes.length) {
      throw new Error('Arquivo JSON sem cenas válidas.');
    }

    let firstSceneId = null;
    for (const s of data.scenes) {
      let mapUrl = s.map_url || null;
      if (mapUrl && mapUrl.startsWith('data:image/')) {
        const up = await net.uploadDataUrlWebP(mapUrl, state.room.id, 'map');
        mapUrl = up.url;
      }

      const createdScene = await net.createScene(state.room.id, {
        name: s.name || 'Cena Importada',
        map_url: mapUrl,
        grid_size: s.grid_size || 64,
        width: s.width || 1600,
        height: s.height || 1100,
        walls: s.walls || [],
        doors: s.doors || [],
        meta: s.meta || {},
      });

      if (!firstSceneId) firstSceneId = createdScene.id;

      for (const tk of s.tokens || []) {
        let tkImg = tk.image_url || null;
        if (tkImg && tkImg.startsWith('data:image/')) {
          const up = await net.uploadDataUrlWebP(tkImg, state.room.id, 'token');
          tkImg = up.url;
        }
        await net.createToken(createdScene.id, {
          name: tk.name || 'Token',
          image_url: tkImg,
          x: tk.x ?? 200,
          y: tk.y ?? 200,
          scale: tk.scale ?? 1,
          facing_deg: tk.facing_deg ?? 0,
          fov_offset_deg: tk.fov_offset_deg ?? 0,
          is_hidden: Boolean(tk.is_hidden),
          meta: tk.meta || {},
        });
      }
    }

    if (data.initiative?.entries) {
      await net.saveInitiative(state.room.id, data.initiative.entries, data.initiative.current_turn || 0);
    }

    if (firstSceneId) {
      await net.setActiveScene(state.room.id, firstSceneId);
      net.sendSyncHint('sync:scenes');
      await switchLocalScene(firstSceneId);
    }
    showToast('Campanha importada com sucesso.');
  } catch (err) {
    showToast(`Erro ao importar: ${err.message}`);
  }
}

// ---------- Eventos da Interface ----------

function setTool(tool) {
  state.tool = tool;
  document.querySelectorAll('.tool-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });
  const hints = {
    select: 'Arraste tokens, gire pela alça ou clique em portas (Mestre).',
    pan: 'Arraste o mapa para navegar. Scroll para zoom.',
    ruler: 'Clique e arraste para medir distâncias em metros e quadrados.',
    ping: 'Clique no mapa para enviar um ping sincronizado.',
    wall: 'Arraste para criar paredes; Shift alinha na horizontal/vertical. Pontos mostram onde conectar.',
    door: 'Arraste entre pontos de engate para cobrir uma abertura; Shift alinha na horizontal/vertical.',
    erase: 'Clique sobre uma parede ou porta para remover.',
  };
  $('tool-hint').textContent = hints[tool] || '';
}

function resizeCanvas() {
  const rect = $('canvas-wrap').getBoundingClientRect();
  canvas.style.width = `${rect.width}px`;
  canvas.style.height = `${rect.height}px`;
}

new ResizeObserver(resizeCanvas).observe($('canvas-wrap'));

// Lobby bindings
$('tab-player').onclick = () => switchLobbyTab('player');
$('tab-gm').onclick = () => switchLobbyTab('gm');

$('form-player-join').onsubmit = async (e) => {
  e.preventDefault();
  try {
    showLobbyError('');
    const code = $('join-code').value.trim();
    const nick = $('join-nick').value.trim();
    const { room, user } = await net.joinRoomByCode(code, nick);
    await enterRoom(room.id, user, nick, room.gm_id === user.id);
  } catch (err) {
    showLobbyError(err.message || 'Não foi possível entrar na sala.');
  }
};

$('form-gm-login').onsubmit = async (e) => {
  e.preventDefault();
  try {
    showLobbyError('');
    await net.gmSignIn($('gm-email').value.trim(), $('gm-pass').value);
    await refreshGmLobby();
  } catch (err) {
    showLobbyError(err.message);
  }
};

$('btn-gm-signup').onclick = async () => {
  try {
    showLobbyError('');
    const email = $('gm-email').value.trim();
    const pass = $('gm-pass').value;
    if (!email || pass.length < 6) {
      showLobbyError('Informe e-mail válido e senha com no mínimo 6 caracteres.');
      return;
    }
    const res = await net.gmSignUp(email, pass);
    if (!res.session) {
      showLobbyError('Conta criada! Verifique seu e-mail para confirmar o cadastro ou desative "Confirm email" no Supabase.');
      return;
    }
    await refreshGmLobby();
  } catch (err) {
    showLobbyError(err.message);
  }
};

$('btn-gm-logout').onclick = async () => {
  await net.signOut();
  await refreshGmLobby();
};

$('form-create-room').onsubmit = async (e) => {
  e.preventDefault();
  try {
    showLobbyError('');
    const name = $('new-room-name').value.trim();
    const session = await net.getSession();
    const nick = session.user.email.split('@')[0] || 'Mestre';
    const room = await net.createRoom(name, nick);
    $('new-room-name').value = '';
    await enterRoom(room.id, session.user, nick, true);
  } catch (err) {
    showLobbyError(err.message);
  }
};

// Topbar bindings
document.querySelectorAll('.tool-btn').forEach((btn) => {
  btn.onclick = () => setTool(btn.dataset.tool);
});

$('room-code-btn').onclick = () => {
  navigator.clipboard?.writeText($('invite-link-input').value);
  showToast('Link de convite copiado.');
};
$('btn-copy-invite').onclick = () => {
  navigator.clipboard?.writeText($('invite-link-input').value);
  showToast('Link de convite copiado.');
};

$('btn-toggle-sidebar').onclick = () => $('sidebar').classList.toggle('collapsed');
$('btn-toggle-init').onclick = () => $('init-bar').classList.toggle('hidden');
$('btn-toggle-dice').onclick = () => $('dice-panel').classList.toggle('hidden');
$('btn-close-dice').onclick = () => $('dice-panel').classList.add('hidden');
$('btn-reset-zoom').onclick = () => fitCameraToScene();

$('btn-leave-room').onclick = async () => {
  await net.disconnectAll();
  $('app-view').classList.add('hidden');
  $('lobby-view').classList.remove('hidden');
  if (state.isGM) switchLobbyTab('gm');
  else switchLobbyTab('player');
};

$('btn-player-preview').onclick = () => {
  state.playerPreview = !state.playerPreview;
  $('btn-player-preview').classList.toggle('active', state.playerPreview);
  showToast(state.playerPreview ? 'Prévia da visão dos jogadores ativa.' : 'Visão completa do Mestre.');
};

$('btn-reset-fog').onclick = async () => {
  if (!state.scene) return;
  const meta = { ...getSceneMeta(), fogResetAt: Date.now() };
  state.scene.meta = meta;
  state.lastFogResetAt = meta.fogResetAt;
  resetExploredFog();
  await net.updateScene(state.scene.id, { meta });
  showToast('Névoa explorada reiniciada para todos.');
};

// Cenas
$('scene-select').onchange = async (e) => {
  const id = e.target.value;
  await net.setActiveScene(state.room.id, id);
  await switchLocalScene(id);
};

$('btn-new-scene').onclick = async () => {
  const name = prompt('Nome da nova cena:', `Cena ${state.scenes.length + 1}`);
  if (!name) return;
  const sc = await net.createScene(state.room.id, {
    name,
    width: 1600,
    height: 1100,
    grid_size: 64,
    meta: { gridMeters: 1.5, showGrid: true, snapGrid: false, dynamicVision: true, exploredFog: true },
  });
  await net.setActiveScene(state.room.id, sc.id);
  net.sendSyncHint('sync:scenes');
  await switchLocalScene(sc.id);
};

$('btn-demo-scene').onclick = async () => {
  try {
    showToast('Carregando Mansão Sombria...');
    const preset = getDemoScenePreset();
    const sc = await net.createScene(state.room.id, {
      name: preset.name,
      map_url: preset.map_url,
      width: preset.width,
      height: preset.height,
      grid_size: preset.grid_size,
      walls: preset.walls,
      doors: preset.doors,
      meta: preset.meta,
    });
    for (const tk of preset.tokens) {
      await net.createToken(sc.id, tk);
    }
    await net.setActiveScene(state.room.id, sc.id);
    net.sendSyncHint('sync:scenes');
    await switchLocalScene(sc.id);
    showToast('Mansão Sombria carregada!');
  } catch (err) {
    showToast(`Erro na cena demo: ${err.message}`);
  }
};

$('btn-del-scene').onclick = async () => {
  if (state.scenes.length <= 1) {
    showToast('A sala precisa manter pelo menos uma cena.');
    return;
  }
  if (!confirm(`Excluir a cena "${state.scene.name}"?`)) return;
  const toDelete = state.scene.id;
  const fallback = state.scenes.find((s) => s.id !== toDelete);
  await net.setActiveScene(state.room.id, fallback.id);
  await net.deleteScene(toDelete);
  net.sendSyncHint('sync:scenes');
  await switchLocalScene(fallback.id);
};

// Configurações da cena & Upload de Mapa
$('sc-map-file').onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file || !state.scene) return;
  try {
    showToast('Convertendo mapa para WebP e enviando...');
    const up = await net.uploadAssetWebP(file, state.room.id, 'map');
    const updated = await net.updateScene(state.scene.id, {
      map_url: up.url,
      width: up.width,
      height: up.height,
    });
    state.scene = updated;
    resetExploredFog();
    fitCameraToScene();
    showToast('Mapa atualizado.');
  } catch (err) {
    showToast(`Erro no upload: ${err.message}`);
  } finally {
    e.target.value = '';
  }
};

$('btn-save-scene-cfg').onclick = async () => {
  if (!state.scene) return;
  const meta = {
    ...getSceneMeta(),
    gridMeters: parseFloat($('sc-grid-meters').value) || 1.5,
    showGrid: $('sc-show-grid').checked,
    snapGrid: $('sc-snap-grid').checked,
    dynamicVision: $('sc-dynamic-vision').checked,
    exploredFog: $('sc-explored-fog').checked,
  };
  const updated = await net.updateScene(state.scene.id, {
    name: $('sc-name').value.trim() || state.scene.name,
    grid_size: parseInt($('sc-grid-size').value, 10) || 64,
    meta,
  });
  state.scene = updated;
  const idx = state.scenes.findIndex((s) => s.id === updated.id);
  if (idx >= 0) state.scenes[idx] = updated;
  renderSceneSelect();
  showToast('Configurações da cena salvas.');
};

$('btn-clear-walls').onclick = async () => {
  if (!confirm('Remover todas as paredes desta cena?')) return;
  state.scene.walls = [];
  await net.updateScene(state.scene.id, { walls: [] });
};

$('btn-clear-doors').onclick = async () => {
  if (!confirm('Remover todas as portas desta cena?')) return;
  state.scene.doors = [];
  await net.updateScene(state.scene.id, { doors: [] });
};

// Sidebar Tabs
document.querySelectorAll('.side-tab').forEach((tab) => {
  tab.onclick = () => {
    document.querySelectorAll('.side-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    ['pane-tokens', 'pane-bundles', 'pane-scene', 'pane-room'].forEach((id) => {
      $(id).classList.toggle('hidden', id !== tab.dataset.pane);
    });
  };
});

// Tokens CRUD
$('btn-add-token').onclick = async () => {
  if (!state.scene) return;
  const name = $('tk-new-name').value.trim() || 'Token';
  const type = $('tk-new-type').value;
  const color = $('tk-new-color').value;
  const ownerId = $('tk-new-owner').value || null;
  const file = $('tk-new-file').files?.[0];

  try {
    let imageUrl = null;
    if (file) {
      showToast('Enviando silhueta PNG em WebP...');
      const up = await net.uploadAssetWebP(file, state.room.id, 'token');
      imageUrl = up.url;
    }

    const rect = canvas.getBoundingClientRect();
    const center = screenToWorld(rect.width / 2, rect.height / 2);

    const tk = await net.createToken(state.scene.id, {
      name,
      owner_id: ownerId,
      image_url: imageUrl,
      x: Math.round(center.x),
      y: Math.round(center.y),
      scale: 1.0,
      facing_deg: 0,
      fov_offset_deg: 0,
      is_hidden: false,
      meta: {
        type,
        color,
        visionMeters: type === 'enemy' ? 10 : 12,
        fovDeg: type === 'enemy' ? 85 : 360,
      },
    });

    if (!state.tokens.some((t) => t.id === tk.id)) state.tokens.push(tk);
    state.selectedTokenId = tk.id;
    $('tk-new-name').value = '';
    $('tk-new-file').value = '';
    net.sendSyncHint('sync:tokens');
    renderTokenList();
    renderTokenInspector();
  } catch (err) {
    showToast(`Erro ao criar token: ${err.message}`);
  }
};

async function saveSelectedTokenPatch(patch, broadcastSync = false) {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk) return;
  Object.assign(tk, patch);
  renderTokenList();
  try {
    await net.updateToken(tk.id, patch);
    if (broadcastSync) net.sendSyncHint('sync:tokens');
  } catch (err) {
    showToast(`Erro ao atualizar token: ${err.message}`);
  }
}

$('ed-tk-name').onchange = (e) => saveSelectedTokenPatch({ name: e.target.value.trim() || 'Token' });
$('ed-tk-owner').onchange = (e) => saveSelectedTokenPatch({ owner_id: e.target.value || null }, true);
$('ed-tk-hidden').onchange = (e) => saveSelectedTokenPatch({ is_hidden: e.target.checked }, true);

$('ed-tk-type').onchange = (e) => {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk) return;
  const type = e.target.value;
  const meta = {
    ...getTokenMeta(tk),
    type,
    fovDeg: type === 'enemy' ? 85 : 360,
  };
  $('ed-tk-fov').value = meta.fovDeg;
  saveSelectedTokenPatch({ meta }, true);
};

$('ed-tk-color').onchange = (e) => {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk) return;
  saveSelectedTokenPatch({ meta: { ...getTokenMeta(tk), color: e.target.value } });
};

$('ed-tk-scale').oninput = (e) => {
  const pct = parseInt(e.target.value, 10);
  $('ed-tk-scale-val').textContent = `${pct}%`;
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (tk) tk.scale = pct / 100;
};
$('ed-tk-scale').onchange = (e) => saveSelectedTokenPatch({ scale: parseInt(e.target.value, 10) / 100 });

$('ed-tk-range').onchange = (e) => {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk) return;
  saveSelectedTokenPatch({ meta: { ...getTokenMeta(tk), visionMeters: parseFloat(e.target.value) || 12 } });
};

$('ed-tk-fov').onchange = (e) => {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk) return;
  saveSelectedTokenPatch({ meta: { ...getTokenMeta(tk), fovDeg: parseInt(e.target.value, 10) || 360 } });
};

$('ed-tk-facing').oninput = (e) => {
  const deg = parseInt(e.target.value, 10);
  $('ed-tk-facing-val').textContent = `${deg}°`;
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (tk) {
    tk.facing_deg = deg;
    net.sendTokenDrag({ id: tk.id, x: tk.x, y: tk.y, facing_deg: deg });
  }
};
$('ed-tk-facing').onchange = (e) => saveSelectedTokenPatch({ facing_deg: parseInt(e.target.value, 10) });

$('ed-tk-file').onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file || !state.selectedTokenId) return;
  try {
    showToast('Atualizando silhueta...');
    const up = await net.uploadAssetWebP(file, state.room.id, 'token');
    await saveSelectedTokenPatch({ image_url: up.url });
  } catch (err) {
    showToast(`Erro no upload: ${err.message}`);
  } finally {
    e.target.value = '';
  }
};

$('btn-tk-delete').onclick = async () => {
  const id = state.selectedTokenId;
  if (!id) return;
  state.tokens = state.tokens.filter((t) => t.id !== id);
  state.selectedTokenId = null;
  renderTokenList();
  renderTokenInspector();
  await net.deleteToken(id);
  net.sendSyncHint('sync:tokens');
};

// Calibrador Modal
$('btn-open-calibrator').onclick = () => {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  if (!tk) return;
  state.calibratorOffset = normalizeDeg(tk.fov_offset_deg || 0);
  $('calibrator-modal').classList.remove('hidden');
  drawCalibrator();
};
$('btn-close-calibrator').onclick = () => $('calibrator-modal').classList.add('hidden');
$('btn-cal-reset').onclick = () => {
  state.calibratorOffset = 0;
  drawCalibrator();
};
$('btn-cal-save').onclick = async () => {
  await saveSelectedTokenPatch({ fov_offset_deg: Math.round(state.calibratorOffset) });
  $('calibrator-modal').classList.add('hidden');
  showToast('Calibração salva.');
};

// Iniciativa Bindings
$('btn-init-import').onclick = async () => {
  const entries = state.tokens.map((tk) => ({
    id: tk.id,
    name: tk.name,
    value: Math.floor(Math.random() * 20) + 1,
  }));
  entries.sort((a, b) => b.value - a.value);
  state.initiative = { ...state.initiative, entries, current_turn: 0 };
  renderInitiative();
  await net.saveInitiative(state.room.id, entries, 0);
};

$('btn-init-add').onclick = async () => {
  const name = prompt('Nome do combatente:');
  if (!name) return;
  const val = parseInt(prompt('Valor de iniciativa (ou deixe vazio para 1d20):', ''), 10);
  const rolled = Number.isFinite(val) ? val : Math.floor(Math.random() * 20) + 1;
  const entries = [...(state.initiative.entries || []), { id: crypto.randomUUID(), name, value: rolled }];
  entries.sort((a, b) => b.value - a.value);
  state.initiative = { ...state.initiative, entries, current_turn: 0 };
  renderInitiative();
  await net.saveInitiative(state.room.id, entries, 0);
};

$('btn-init-next').onclick = async () => {
  const entries = state.initiative.entries || [];
  if (!entries.length) return;
  const next = ((state.initiative.current_turn || 0) + 1) % entries.length;
  state.initiative.current_turn = next;
  renderInitiative();
  await net.saveInitiative(state.room.id, entries, next);
};

$('btn-init-prev').onclick = async () => {
  const entries = state.initiative.entries || [];
  if (!entries.length) return;
  const prev = ((state.initiative.current_turn || 0) - 1 + entries.length) % entries.length;
  state.initiative.current_turn = prev;
  renderInitiative();
  await net.saveInitiative(state.room.id, entries, prev);
};

$('btn-init-clear').onclick = async () => {
  state.initiative = { ...state.initiative, entries: [], current_turn: 0 };
  renderInitiative();
  await net.saveInitiative(state.room.id, [], 0);
};

// Dados Bindings
document.querySelectorAll('.dice-quick').forEach((btn) => {
  btn.onclick = () => rollDiceExpression(btn.dataset.dice);
});

$('form-dice').onsubmit = (e) => {
  e.preventDefault();
  try {
    rollDiceExpression($('dice-expr').value);
  } catch (err) {
    showToast(err.message);
  }
};

// Export / Import JSON
$('btn-export-json').onclick = () => exportCampaignJson();
$('btn-import-json').onclick = () => $('input-import-json').click();
$('input-import-json').onchange = (e) => {
  const file = e.target.files?.[0];
  if (file) importCampaignJson(file);
  e.target.value = '';
};

// Atalhos de Teclado
window.addEventListener('keydown', async (e) => {
  if ($('app-view').classList.contains('hidden')) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

  const k = e.key.toLowerCase();
  if (k === 'i') $('init-bar').classList.toggle('hidden');
  else if (k === 'v') setTool('select');
  else if (k === 'h') setTool('pan');
  else if (k === 'r') setTool('ruler');
  else if (k === 'p') setTool('ping');
  else if (state.isGM && k === 'w') setTool('wall');
  else if (state.isGM && k === 'd') setTool('door');
  else if (state.isGM && k === 'x') setTool('erase');
  else if (k === 'q' || k === 'e') {
    const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
    if (!tk || !canControlToken(tk)) return;
    const step = k === 'q' ? -15 : 15;
    const deg = normalizeDeg((tk.facing_deg || 0) + step);
    tk.facing_deg = deg;
    $('ed-tk-facing').value = Math.round(deg);
    $('ed-tk-facing-val').textContent = `${Math.round(deg)}°`;
    net.sendTokenDrag({ id: tk.id, x: tk.x, y: tk.y, facing_deg: deg });
    await net.updateToken(tk.id, { facing_deg: deg });
  }
});

// ---------- Inicialização ----------

async function boot() {
  const params = new URLSearchParams(location.search);
  const salaParam = params.get('sala');

  if (salaParam) {
    $('join-code').value = salaParam.toUpperCase();
    switchLobbyTab('player');
  } else {
    const session = await net.getSession();
    if (session?.user && !session.user.is_anonymous && session.user.email) {
      switchLobbyTab('gm');
    }
  }

  requestAnimationFrame(renderFrame);
}

// ---------- Bundles de Personagens ----------

function tokenToPreset(tk) {
  const meta = getTokenMeta(tk);
  return {
    id: crypto.randomUUID(),
    name: tk.name || 'Token',
    image_url: tk.image_url || null,
    scale: tk.scale ?? 1.0,
    facing_deg: tk.facing_deg ?? 0,
    fov_offset_deg: tk.fov_offset_deg ?? 0,
    is_hidden: Boolean(tk.is_hidden),
    meta: {
      type: meta.type,
      color: meta.color,
      visionMeters: meta.visionMeters,
      fovDeg: meta.fovDeg,
    },
  };
}

function getSelectedBundle() {
  return state.bundles.find((b) => b.id === state.selectedBundleId) || null;
}

function renderBundles() {
  if (!state.isGM) return;

  const selMain = $('bd-select');
  const selTarget = $('ed-tk-bundle-target');

  if (!state.bundles.length) {
    selMain.innerHTML = '<option value="">Nenhum bundle criado</option>';
    selTarget.innerHTML = '<option value="">Crie um bundle na aba Bundles</option>';
    $('bd-items-list').innerHTML = '<span class="muted">Crie seu primeiro bundle acima.</span>';
    return;
  }

  if (!state.bundles.some((b) => b.id === state.selectedBundleId)) {
    state.selectedBundleId = state.bundles[0].id;
  }

  for (const sel of [selMain, selTarget]) {
    const prev = sel === selMain ? state.selectedBundleId : sel.value;
    sel.innerHTML = '';
    for (const b of state.bundles) {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = `${b.name} (${(b.items || []).length})`;
      if (b.id === prev) opt.selected = true;
      sel.appendChild(opt);
    }
  }
  selMain.value = state.selectedBundleId;

  const bundle = getSelectedBundle();
  const list = $('bd-items-list');
  list.innerHTML = '';

  const items = bundle?.items || [];
  if (!items.length) {
    list.innerHTML = '<span class="muted">Bundle vazio. Selecione um token na cena e clique em Salvar.</span>';
    return;
  }

  for (const preset of items) {
    const meta = preset.meta || {};
    const card = document.createElement('div');
    card.className = 'bundle-card';

    const thumbHtml = preset.image_url
      ? `<img class="bundle-thumb" src="${preset.image_url}" alt="" />`
      : `<div class="bundle-thumb" style="border-color:${meta.color || '#38bdf8'};color:${meta.color || '#38bdf8'}">${(preset.name || '?').slice(0, 2).toUpperCase()}</div>`;

    const pct = Math.round((preset.scale || 1) * 100);
    const fovInfo = `${meta.visionMeters || 12}m · ${meta.fovDeg || 360}° · cal ${Math.round(preset.fov_offset_deg || 0)}°`;

    card.innerHTML = `
      ${thumbHtml}
      <div class="bundle-meta">
        <strong class="b-name"></strong>
        <span class="muted mono">${pct}% · ${fovInfo}</span>
      </div>
      <div class="row">
        <button class="sm primary btn-spawn-one" type="button" title="Inserir na cena">+</button>
        <button class="sm danger btn-rm-preset" type="button" title="Remover do bundle">×</button>
      </div>
    `;
    card.querySelector('.b-name').textContent = preset.name;

    card.querySelector('.btn-spawn-one').onclick = () => spawnPresetsInScene([preset]);
    card.querySelector('.btn-rm-preset').onclick = async () => {
      const nextItems = items.filter((it) => it.id !== preset.id);
      const updated = await net.updateBundle(bundle.id, { items: nextItems });
      bundle.items = updated.items;
      renderBundles();
    };

    list.appendChild(card);
  }
}

async function spawnPresetsInScene(presets) {
  if (!state.scene || !presets.length) return;
  try {
    const rect = canvas.getBoundingClientRect();
    const center = screenToWorld(rect.width / 2, rect.height / 2);
    const spacing = Math.round((state.scene.grid_size || 64) * 1.25);
    const cols = Math.ceil(Math.sqrt(presets.length));

    let lastCreatedId = null;

    for (let i = 0; i < presets.length; i++) {
      const p = presets[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const offsetX = (col - (cols - 1) / 2) * spacing;
      const offsetY = (row - (Math.ceil(presets.length / cols) - 1) / 2) * spacing;

      const tk = await net.createToken(state.scene.id, {
        name: p.name,
        owner_id: null,
        image_url: p.image_url || null,
        x: Math.round(center.x + offsetX),
        y: Math.round(center.y + offsetY),
        scale: p.scale ?? 1.0,
        facing_deg: p.facing_deg ?? 0,
        fov_offset_deg: p.fov_offset_deg ?? 0,
        is_hidden: Boolean(p.is_hidden),
        meta: p.meta || { type: 'ally', color: '#38bdf8', visionMeters: 12, fovDeg: 360 },
      });

      if (!state.tokens.some((t) => t.id === tk.id)) state.tokens.push(tk);
      lastCreatedId = tk.id;
    }

    state.selectedTokenId = lastCreatedId;
    net.sendSyncHint('sync:tokens');
    renderTokenList();
    renderTokenInspector();
    showToast(
      presets.length === 1
        ? `"${presets[0].name}" inserido na cena.`
        : `${presets.length} personagens inseridos na cena.`
    );
  } catch (err) {
    showToast(`Erro ao inserir bundle: ${err.message}`);
  }
}

$('bd-select').onchange = (e) => {
  state.selectedBundleId = e.target.value;
  renderBundles();
};

$('btn-bd-create').onclick = async () => {
  const name = $('bd-new-name').value.trim();
  if (!name) {
    showToast('Digite um nome para o bundle.');
    return;
  }
  try {
    const created = await net.createBundle(name, []);
    state.bundles.unshift(created);
    state.selectedBundleId = created.id;
    $('bd-new-name').value = '';
    renderBundles();
    showToast(`Bundle "${name}" criado.`);
  } catch (err) {
    showToast(`Erro ao criar bundle: ${err.message}`);
  }
};

$('btn-bd-from-scene').onclick = async () => {
  if (!state.tokens.length) {
    showToast('Não há tokens na cena atual para salvar.');
    return;
  }
  const name = $('bd-new-name').value.trim() || `${state.scene.name} (Bundle)`;
  try {
    const presets = state.tokens.map(tokenToPreset);
    const created = await net.createBundle(name, presets);
    state.bundles.unshift(created);
    state.selectedBundleId = created.id;
    $('bd-new-name').value = '';
    renderBundles();
    showToast(`Bundle "${name}" salvo com ${presets.length} personagens.`);
  } catch (err) {
    showToast(`Erro ao salvar cena como bundle: ${err.message}`);
  }
};

$('btn-bd-delete').onclick = async () => {
  const bundle = getSelectedBundle();
  if (!bundle) return;
  if (!confirm(`Excluir o bundle "${bundle.name}"?`)) return;
  try {
    await net.deleteBundle(bundle.id);
    state.bundles = state.bundles.filter((b) => b.id !== bundle.id);
    state.selectedBundleId = state.bundles[0]?.id || null;
    renderBundles();
    showToast('Bundle excluído.');
  } catch (err) {
    showToast(`Erro ao excluir bundle: ${err.message}`);
  }
};

$('btn-bd-spawn-all').onclick = () => {
  const bundle = getSelectedBundle();
  if (!bundle || !bundle.items?.length) {
    showToast('O bundle selecionado está vazio.');
    return;
  }
  spawnPresetsInScene(bundle.items);
};

$('btn-tk-save-bundle').onclick = async () => {
  const tk = state.tokens.find((t) => t.id === state.selectedTokenId);
  const bundleId = $('ed-tk-bundle-target').value;
  if (!tk) return;
  if (!bundleId) {
    showToast('Crie um bundle primeiro na aba Bundles.');
    return;
  }
  const bundle = state.bundles.find((b) => b.id === bundleId);
  if (!bundle) return;

  try {
    const nextItems = [...(bundle.items || []), tokenToPreset(tk)];
    const updated = await net.updateBundle(bundle.id, { items: nextItems });
    bundle.items = updated.items;
    renderBundles();
    showToast(`"${tk.name}" salvo no bundle "${bundle.name}".`);
  } catch (err) {
    showToast(`Erro ao salvar no bundle: ${err.message}`);
  }
};

boot();
