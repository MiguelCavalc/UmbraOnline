export function normalizeDeg(deg) {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

function normalizeRad(rad) {
  let r = rad;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function raySegmentIntersect(ox, oy, dx, dy, seg) {
  const rx = dx;
  const ry = dy;
  const sx = seg.x2 - seg.x1;
  const sy = seg.y2 - seg.y1;

  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-9) return null;

  const qpx = seg.x1 - ox;
  const qpy = seg.y1 - oy;

  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;

  if (t >= 0 && u >= 0 && u <= 1) {
    return t;
  }
  return null;
}

/**
 * Calcula o polígono de visibilidade 2D a partir de (ox, oy).
 * Suporta visão 360° ou cone direcional (fovDeg < 360).
 */
export function computeVisibilityPolygon(ox, oy, radius, segments, facingDeg = 0, fovDeg = 360) {
  const isCone = fovDeg < 359;
  const centerRad = (facingDeg * Math.PI) / 180;
  const halfRad = ((fovDeg / 2) * Math.PI) / 180;

  // Filtra segmentos próximos ao alcance para manter 60 FPS
  const nearSegments = [];
  const rPad = radius + 40;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const minX = Math.min(s.x1, s.x2);
    const maxX = Math.max(s.x1, s.x2);
    const minY = Math.min(s.y1, s.y2);
    const maxY = Math.max(s.y1, s.y2);
    if (maxX < ox - rPad || minX > ox + rPad || maxY < oy - rPad || minY > oy + rPad) continue;
    nearSegments.push(s);
  }

  const angles = [];
  const eps = 0.00025;

  // Raios regulares para suavizar a borda circular do alcance
  const stepCount = isCone ? Math.max(24, Math.ceil(fovDeg / 3)) : 96;
  if (isCone) {
    for (let i = 0; i <= stepCount; i++) {
      const a = centerRad - halfRad + (i / stepCount) * (halfRad * 2);
      angles.push(a);
    }
  } else {
    for (let i = 0; i < stepCount; i++) {
      angles.push((i / stepCount) * Math.PI * 2 - Math.PI);
    }
  }

  // Raios nos vértices dos segmentos (paredes + portas fechadas)
  for (let i = 0; i < nearSegments.length; i++) {
    const s = nearSegments[i];
    const pts = [
      [s.x1, s.y1],
      [s.x2, s.y2],
    ];
    for (let j = 0; j < 2; j++) {
      const a = Math.atan2(pts[j][1] - oy, pts[j][0] - ox);
      if (isCone && Math.abs(normalizeRad(a - centerRad)) > halfRad + 0.005) continue;
      angles.push(a - eps, a, a + eps);
    }
  }

  const hits = [];
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i];
    const rel = isCone ? normalizeRad(a - centerRad) : a;
    if (isCone && Math.abs(rel) > halfRad + 0.001) continue;

    const dx = Math.cos(a);
    const dy = Math.sin(a);
    let minT = radius;

    for (let j = 0; j < nearSegments.length; j++) {
      const t = raySegmentIntersect(ox, oy, dx, dy, nearSegments[j]);
      if (t !== null && t < minT) {
        minT = t;
      }
    }

    hits.push({
      sortKey: rel,
      x: ox + dx * minT,
      y: oy + dy * minT,
    });
  }

  hits.sort((a, b) => a.sortKey - b.sortKey);

  const polygon = [];
  if (isCone) {
    polygon.push({ x: ox, y: oy });
  }
  for (let i = 0; i < hits.length; i++) {
    polygon.push({ x: hits[i].x, y: hits[i].y });
  }
  return polygon;
}

export function pointInPolygon(px, py, polygon) {
  if (!polygon || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distToSegment(px, py, seg) {
  const vx = seg.x2 - seg.x1;
  const vy = seg.y2 - seg.y1;
  const wx = px - seg.x1;
  const wy = py - seg.y1;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - seg.x1, py - seg.y1);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - seg.x2, py - seg.y2);
  const b = c1 / c2;
  const bx = seg.x1 + b * vx;
  const by = seg.y1 + b * vy;
  return Math.hypot(px - bx, py - by);
}

/**
 * Gruda a ponta da parede/porta em vértices próximos para evitar vazamento de luz.
 */
export function snapEndpoint(x, y, walls, doors, threshold = 14, axis = null, origin = null) {
  let bestX = x;
  let bestY = y;
  let bestD = threshold;

  const list = [...walls, ...doors];
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    for (const point of [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }]) {
      if (axis === 'horizontal' && Math.abs(point.y - origin.y) > 1.5) continue;
      if (axis === 'vertical' && Math.abs(point.x - origin.x) > 1.5) continue;

      const candidate = {
        x: axis === 'vertical' ? origin.x : point.x,
        y: axis === 'horizontal' ? origin.y : point.y,
      };
      const d = Math.hypot(x - candidate.x, y - candidate.y);
      if (d < bestD) {
        bestD = d;
        bestX = candidate.x;
        bestY = candidate.y;
      }
    }
  }
  return { x: bestX, y: bestY };
}
