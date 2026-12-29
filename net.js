import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

let roomChannel = null;
let sceneChannel = null;
let lastDragSentAt = 0;

function generateRoomCode(length = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => chars[b % chars.length]).join('');
}

// ---------- Autenticação ----------

export async function getSession() {
  const { data: { session } } = await supabase.auth.getSession();
  return session;
}

export async function gmSignIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.user;
}

export async function gmSignUp(email, password) {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  await disconnectAll();
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function ensurePlayerAuth() {
  const session = await getSession();
  if (session?.user) return session.user;
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  return data.user;
}

// ---------- Salas ----------

export async function listGmRooms() {
  const session = await getSession();
  if (!session?.user) return [];
  const { data, error } = await supabase
    .from('rooms')
    .select('*')
    .eq('gm_id', session.user.id)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createRoom(name, gmNickname = 'Mestre') {
  const session = await getSession();
  if (!session?.user) throw new Error('Faça login como Mestre primeiro.');
  const user = session.user;
  const code = generateRoomCode();

  const { data: room, error: roomErr } = await supabase
    .from('rooms')
    .insert({ code, name: name || 'Nova Campanha', gm_id: user.id })
    .select()
    .single();
  if (roomErr) throw roomErr;

  const { error: memErr } = await supabase
    .from('room_members')
    .insert({ room_id: room.id, user_id: user.id, nickname: gmNickname, role: 'gm' });
  if (memErr) throw memErr;

  const { data: scene, error: scErr } = await supabase
    .from('scenes')
    .insert({
      room_id: room.id,
      name: 'Cena Inicial',
      width: 1600,
      height: 1100,
      grid_size: 64,
      meta: { gridMeters: 1.5, showGrid: true, snapGrid: false, dynamicVision: true, exploredFog: true },
    })
    .select()
    .single();
  if (scErr) throw scErr;

  await supabase.from('initiative').insert({ room_id: room.id, entries: [], current_turn: 0 });

  const { data: updatedRoom, error: upErr } = await supabase
    .from('rooms')
    .update({ active_scene_id: scene.id })
    .eq('id', room.id)
    .select()
    .single();
  if (upErr) throw upErr;

  return updatedRoom;
}

export async function deleteRoom(roomId) {
  const { error } = await supabase.from('rooms').delete().eq('id', roomId);
  if (error) throw error;
}

export async function joinRoomByCode(code, nickname) {
  const user = await ensurePlayerAuth();
  const { data: room, error } = await supabase.rpc('join_room_by_code', {
    p_code: code.trim().toUpperCase(),
    p_nickname: nickname.trim() || 'Jogador',
  });
  if (error) throw error;
  return { room, user };
}

export async function fetchRoomSnapshot(roomId) {
  const { data: room, error: rErr } = await supabase
    .from('rooms')
    .select('*')
    .eq('id', roomId)
    .single();
  if (rErr) throw rErr;

  const [scenesRes, membersRes, initRes] = await Promise.all([
    supabase.from('scenes').select('*').eq('room_id', roomId).order('updated_at', { ascending: true }),
    supabase.from('room_members').select('*').eq('room_id', roomId),
    supabase.from('initiative').select('*').eq('room_id', roomId).maybeSingle(),
  ]);

  if (scenesRes.error) throw scenesRes.error;
  if (membersRes.error) throw membersRes.error;

  const scenes = scenesRes.data || [];
  let activeScene = scenes.find((s) => s.id === room.active_scene_id) || scenes[0] || null;
  let tokens = [];

  if (activeScene) {
    const { data: tk, error: tErr } = await supabase
      .from('tokens')
      .select('*')
      .eq('scene_id', activeScene.id)
      .order('updated_at', { ascending: true });
    if (tErr) throw tErr;
    tokens = tk || [];
  }

  return {
    room,
    scenes,
    activeScene,
    tokens,
    members: membersRes.data || [],
    initiative: initRes.data || { room_id: roomId, entries: [], current_turn: 0 },
  };
}

export async function listRoomMembers(roomId) {
  const { data, error } = await supabase.from('room_members').select('*').eq('room_id', roomId);
  if (error) throw error;
  return data || [];
}

export async function listSceneTokens(sceneId) {
  const { data, error } = await supabase.from('tokens').select('*').eq('scene_id', sceneId);
  if (error) throw error;
  return data || [];
}

// ---------- Cenas, Tokens e Iniciativa ----------

export async function createScene(roomId, payload) {
  const { data, error } = await supabase
    .from('scenes')
    .insert({ room_id: roomId, ...payload })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateScene(sceneId, patch) {
  const { data, error } = await supabase
    .from('scenes')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', sceneId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteScene(sceneId) {
  const { error } = await supabase.from('scenes').delete().eq('id', sceneId);
  if (error) throw error;
}

export async function setActiveScene(roomId, sceneId) {
  const { error } = await supabase
    .from('rooms')
    .update({ active_scene_id: sceneId })
    .eq('id', roomId);
  if (error) throw error;
}

export async function createToken(sceneId, payload) {
  const { data, error } = await supabase
    .from('tokens')
    .insert({ scene_id: sceneId, ...payload })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateToken(tokenId, patch) {
  const { data, error } = await supabase
    .from('tokens')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', tokenId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteToken(tokenId) {
  const { error } = await supabase.from('tokens').delete().eq('id', tokenId);
  if (error) throw error;
}

export async function saveInitiative(roomId, entries, currentTurn) {
  const { error } = await supabase.from('initiative').upsert({
    room_id: roomId,
    entries,
    current_turn: currentTurn,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

// ---------- Realtime (Broadcast + Presence + Postgres Changes) ----------

export async function disconnectAll() {
  if (roomChannel) {
    await supabase.removeChannel(roomChannel);
    roomChannel = null;
  }
  if (sceneChannel) {
    await supabase.removeChannel(sceneChannel);
    sceneChannel = null;
  }
}

export function connectRoom(roomId, presenceInfo, handlers = {}) {
  if (roomChannel) supabase.removeChannel(roomChannel);

  roomChannel = supabase
    .channel(`umbra-room:${roomId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: presenceInfo.userId },
      },
    })
    .on('broadcast', { event: 'token:drag' }, ({ payload }) => handlers.onTokenDrag?.(payload))
    .on('broadcast', { event: 'ping' }, ({ payload }) => handlers.onPing?.(payload))
    .on('broadcast', { event: 'dice' }, ({ payload }) => handlers.onDiceRoll?.(payload))
    .on('broadcast', { event: 'sync:tokens' }, () => handlers.onSyncTokens?.())
    .on('broadcast', { event: 'sync:scenes' }, () => handlers.onSyncScenes?.())
    .on('presence', { event: 'sync' }, () => {
      const state = roomChannel.presenceState();
      const online = Object.values(state).flat();
      handlers.onPresence?.(online);
    })
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
      (p) => handlers.onRoomUpdate?.(p.new)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'initiative', filter: `room_id=eq.${roomId}` },
      (p) => handlers.onInitiativeUpdate?.(p.new)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'room_members', filter: `room_id=eq.${roomId}` },
      () => handlers.onMembersChanged?.()
    )
    .subscribe(async (status) => {
      handlers.onStatus?.(status);
      if (status === 'SUBSCRIBED') {
        await roomChannel.track(presenceInfo);
      }
    });

  return roomChannel;
}

export function connectScene(sceneId, handlers = {}) {
  if (sceneChannel) supabase.removeChannel(sceneChannel);
  if (!sceneId) return null;

  sceneChannel = supabase
    .channel(`umbra-scene:${sceneId}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'scenes', filter: `id=eq.${sceneId}` },
      (p) => handlers.onSceneUpdate?.(p.new)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'tokens', filter: `scene_id=eq.${sceneId}` },
      (p) => handlers.onTokenChange?.(p)
    )
    .subscribe();

  return sceneChannel;
}

export function sendTokenDrag(payload) {
  if (!roomChannel) return;
  const now = performance.now();
  if (now - lastDragSentAt < 55) return;
  lastDragSentAt = now;
  roomChannel.send({ type: 'broadcast', event: 'token:drag', payload });
}

export function sendPing(payload) {
  if (!roomChannel) return;
  roomChannel.send({ type: 'broadcast', event: 'ping', payload });
}

export function sendDiceRoll(payload) {
  if (!roomChannel) return;
  roomChannel.send({ type: 'broadcast', event: 'dice', payload });
}

export function sendSyncHint(event = 'sync:tokens') {
  if (!roomChannel) return;
  roomChannel.send({ type: 'broadcast', event, payload: { ts: Date.now() } });
}

// ---------- Upload WebP para Storage ----------

async function compressBitmapToWebP(bitmap, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Erro ao converter imagem para WebP'))),
      'image/webp',
      quality
    );
  });
  return { blob, width: w, height: h };
}

export async function uploadAssetWebP(file, roomId, kind = 'map') {
  const bitmap = await createImageBitmap(file);
  try {
    const maxSide = kind === 'token' ? 512 : 2400;
    const quality = kind === 'token' ? 0.9 : 0.84;
    const { blob, width, height } = await compressBitmapToWebP(bitmap, maxSide, quality);
    const path = `${roomId}/${kind}s/${crypto.randomUUID()}.webp`;

    const { error } = await supabase.storage
      .from('vtt-assets')
      .upload(path, blob, { contentType: 'image/webp', upsert: false });
    if (error) throw error;

    const { data } = supabase.storage.from('vtt-assets').getPublicUrl(path);
    return { url: data.publicUrl, width, height };
  } finally {
    bitmap.close?.();
  }
}

export async function uploadDataUrlWebP(dataUrl, roomId, kind = 'map') {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return uploadAssetWebP(blob, roomId, kind);
}

// ---------- Bundles de Personagens (Global do Mestre) ----------

export async function listBundles() {
  const session = await getSession();
  if (!session?.user) return [];
  const { data, error } = await supabase
    .from('token_bundles')
    .select('*')
    .eq('gm_id', session.user.id)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createBundle(name, items = []) {
  const session = await getSession();
  if (!session?.user) throw new Error('Sessão do Mestre não encontrada.');
  const { data, error } = await supabase
    .from('token_bundles')
    .insert({ gm_id: session.user.id, name, items })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateBundle(bundleId, patch) {
  const { data, error } = await supabase
    .from('token_bundles')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', bundleId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteBundle(bundleId) {
  const { error } = await supabase
    .from('token_bundles')
    .delete()
    .eq('id', bundleId);
  if (error) throw error;
}

export async function uploadBundleAssetWebP(file) {
  const session = await getSession();
  if (!session?.user) throw new Error('Sessão do Mestre não encontrada.');
  const bitmap = await createImageBitmap(file);
  try {
    const { blob, width, height } = await compressBitmapToWebP(bitmap, 512, 0.9);
    const path = `bundles/${session.user.id}/${crypto.randomUUID()}.webp`;
    const { error } = await supabase.storage
      .from('vtt-assets')
      .upload(path, blob, { contentType: 'image/webp', upsert: false });
    if (error) throw error;
    const { data } = supabase.storage.from('vtt-assets').getPublicUrl(path);
    return { url: data.publicUrl, width, height };
  } finally {
    bitmap.close?.();
  }
}
