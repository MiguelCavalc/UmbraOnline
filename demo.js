export const DEMO_MAP_ID = 'demo:mansao';

let cachedCanvas = null;

export function getDemoMapCanvas() {
  if (cachedCanvas) return cachedCanvas;

  const w = 1600;
  const h = 1100;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  // Terreno externo (jardim noturno)
  ctx.fillStyle = '#121614';
  ctx.fillRect(0, 0, w, h);

  // Textura sutil externa
  ctx.fillStyle = '#171d1a';
  for (let y = 0; y < h; y += 32) {
    for (let x = 0; x < w; x += 32) {
      if ((x + y) % 64 === 0) ctx.fillRect(x, y, 16, 16);
    }
  }

  // Piso interno de madeira escura (Mansão: x=160..1440, y=140..960)
  ctx.fillStyle = '#261f1a';
  ctx.fillRect(160, 140, 1280, 820);

  // Tábuas do piso
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.lineWidth = 1;
  for (let y = 140; y < 960; y += 22) {
    ctx.beginPath();
    ctx.moveTo(160, y);
    ctx.lineTo(1440, y);
    ctx.stroke();
  }

  // Hall de entrada (pedra fria)
  ctx.fillStyle = '#25282c';
  ctx.fillRect(580, 560, 440, 400);
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  for (let x = 580; x <= 1020; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, 560);
    ctx.lineTo(x, 960);
    ctx.stroke();
  }
  for (let y = 560; y <= 960; y += 44) {
    ctx.beginPath();
    ctx.moveTo(580, y);
    ctx.lineTo(1020, y);
    ctx.stroke();
  }

  // Tapete central do Hall
  ctx.fillStyle = '#471b1e';
  ctx.fillRect(720, 620, 160, 310);
  ctx.strokeStyle = '#805a36';
  ctx.lineWidth = 3;
  ctx.strokeRect(728, 628, 144, 294);

  // Mobília da Biblioteca (esquerda superior)
  ctx.fillStyle = '#38291d';
  ctx.fillRect(190, 170, 260, 32);
  ctx.fillRect(190, 250, 32, 220);
  ctx.fillRect(360, 300, 110, 70);

  // Mesa de Jantar (direita superior)
  ctx.fillStyle = '#3c2b1e';
  ctx.fillRect(1080, 250, 240, 110);
  ctx.strokeStyle = '#5c4430';
  ctx.lineWidth = 2;
  ctx.strokeRect(1080, 250, 240, 110);

  // Escritório (esquerda inferior)
  ctx.fillStyle = '#35281e';
  ctx.fillRect(240, 720, 150, 60);

  // Sala de Ritual / Salão Norte (centro superior)
  ctx.strokeStyle = 'rgba(180, 145, 95, 0.25)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(800, 340, 95, 0, Math.PI * 2);
  ctx.stroke();

  // Rótulos arquitetônicos sutis
  ctx.fillStyle = 'rgba(220, 212, 196, 0.25)';
  ctx.font = '600 18px monospace';
  ctx.fillText('BIBLIOTECA', 260, 480);
  ctx.fillText('SALAO NORTE', 730, 210);
  ctx.fillText('SALA DE JANTAR', 1120, 460);
  ctx.fillText('ESCRITORIO', 270, 890);
  ctx.fillText('HALL DE ENTRADA', 710, 920);
  ctx.fillText('COZINHA', 1160, 860);

  // Moldura arquitetônica das paredes (visual do piso)
  ctx.strokeStyle = '#4b453e';
  ctx.lineWidth = 8;
  ctx.strokeRect(160, 140, 1280, 820);

  cachedCanvas = c;
  return c;
}

export function getDemoScenePreset() {
  return {
    name: 'Mansão Sombria (Demo)',
    map_url: DEMO_MAP_ID,
    width: 1600,
    height: 1100,
    grid_size: 64,
    meta: {
      gridMeters: 1.5,
      showGrid: true,
      snapGrid: false,
      dynamicVision: true,
      exploredFog: true,
      fogResetAt: Date.now(),
    },
    walls: [
      // Perímetro externo (com abertura para porta frontal em x=760..840, y=960)
      { id: 'w1', x1: 160, y1: 140, x2: 1440, y2: 140 },
      { id: 'w2', x1: 1440, y1: 140, x2: 1440, y2: 960 },
      { id: 'w3', x1: 1440, y1: 960, x2: 840, y2: 960 },
      { id: 'w4', x1: 760, y1: 960, x2: 160, y2: 960 },
      { id: 'w5', x1: 160, y1: 960, x2: 160, y2: 140 },

      // Divisórias verticais esquerda (x=580) com aberturas de portas
      { id: 'w6', x1: 580, y1: 140, x2: 580, y2: 310 },
      { id: 'w7', x1: 580, y1: 390, x2: 580, y2: 700 },
      { id: 'w8', x1: 580, y1: 780, x2: 580, y2: 960 },

      // Divisórias verticais direita (x=1020) com aberturas de portas
      { id: 'w9', x1: 1020, y1: 140, x2: 1020, y2: 310 },
      { id: 'w10', x1: 1020, y1: 390, x2: 1020, y2: 700 },
      { id: 'w11', x1: 1020, y1: 780, x2: 1020, y2: 960 },

      // Divisória horizontal esquerda (y=560)
      { id: 'w12', x1: 160, y1: 560, x2: 580, y2: 560 },

      // Divisória horizontal centro (y=560) com porta central x=760..840
      { id: 'w13', x1: 580, y1: 560, x2: 760, y2: 560 },
      { id: 'w14', x1: 840, y1: 560, x2: 1020, y2: 560 },

      // Divisória horizontal direita (y=560)
      { id: 'w15', x1: 1020, y1: 560, x2: 1440, y2: 560 },
    ],
    doors: [
      { id: 'd1', x1: 760, y1: 960, x2: 840, y2: 960, open: false },
      { id: 'd2', x1: 760, y1: 560, x2: 840, y2: 560, open: false },
      { id: 'd3', x1: 580, y1: 310, x2: 580, y2: 390, open: false },
      { id: 'd4', x1: 580, y1: 700, x2: 580, y2: 780, open: true },
      { id: 'd5', x1: 1020, y1: 310, x2: 1020, y2: 390, open: false },
      { id: 'd6', x1: 1020, y1: 700, x2: 1020, y2: 780, open: false },
    ],
    tokens: [
      {
        name: 'Detetive Arthur',
        x: 770,
        y: 840,
        scale: 1.0,
        facing_deg: 270,
        fov_offset_deg: 0,
        is_hidden: false,
        meta: { type: 'ally', color: '#38bdf8', visionMeters: 14, fovDeg: 360 },
      },
      {
        name: 'Dra. Helena',
        x: 835,
        y: 855,
        scale: 1.0,
        facing_deg: 270,
        fov_offset_deg: 0,
        is_hidden: false,
        meta: { type: 'ally', color: '#34d399', visionMeters: 12, fovDeg: 360 },
      },
      {
        name: 'Vigia do Salão',
        x: 800,
        y: 340,
        scale: 1.1,
        facing_deg: 90,
        fov_offset_deg: 0,
        is_hidden: false,
        meta: { type: 'enemy', color: '#ef4444', visionMeters: 11, fovDeg: 85 },
      },
      {
        name: 'Cultista',
        x: 370,
        y: 740,
        scale: 1.0,
        facing_deg: 0,
        fov_offset_deg: 0,
        is_hidden: false,
        meta: { type: 'enemy', color: '#f97316', visionMeters: 9, fovDeg: 75 },
      },
    ],
  };
}
