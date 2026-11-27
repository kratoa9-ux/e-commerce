export const SPRING_K = 95;
export const SPRING_C = 2 * Math.sqrt(SPRING_K);
export const CLASSIC_LAG = 0.04;
export const LOOK_COUNT = 6;
export const BODY_COUNT = 12; // 6 * Math.ceil(8 / 6)

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function wrapMod(n, m) {
  return ((n % m) + m) % m;
}

export function wrapPi(angle) {
  let a = angle % (2 * Math.PI);
  if (a <= -Math.PI) a += 2 * Math.PI;
  if (a > Math.PI) a -= 2 * Math.PI;
  return a;
}

export function wrapN(n, total = BODY_COUNT) {
  return wrapMod(n, total);
}

export function shortestDelta(fromIndex, toIndex, count = LOOK_COUNT) {
  let d = wrapMod(toIndex - fromIndex, count);
  if (d > count / 2) d -= count;
  return d;
}

export function computeFrameDimensions({
  innerHeight,
  headerHeight,
  mheightVh,
  isMobile,
  stageW,
  stageH,
  style,
}) {
  const frameH = isMobile
    ? (innerHeight * clamp(mheightVh, 50, 120)) / 100
    : Math.max(380, innerHeight - headerHeight);

  const fs = !isMobile && style === 'ring' ? 1.08 : 1;

  let modelH;
  if (!isMobile && style === 'ring') {
    modelH = Math.max(200, Math.round((stageH - 34 - 18) / 1.08));
  } else if (isMobile) {
    modelH = Math.max(200, Math.round(stageH - 24 - 18));
  } else {
    modelH = Math.max(200, Math.round(stageH - 36 - 18));
  }

  const hx = !isMobile && style === 'ring' ? 0.5 * stageW : 0.3 * stageW;
  const hy = !isMobile && style === 'ring' ? 34 : 22;
  const axPct = stageW > 0 ? (hx / stageW) * 100 : 40;

  return { frameH, fs, modelH, hx, hy, axPct };
}

export function computeRingPose(a, cur, W, H, isMobile, fs, isStill) {
  const cx = 0.5 * W;
  const R = (isMobile ? 0.72 : 0.62) * W;
  const P = (isMobile ? 1.9 : 1.65) * W;
  const floor = H - 34;
  const horizon = 0.36 * H;
  const step = (2 * Math.PI) / BODY_COUNT;

  const phi = wrapPi((a - cur) * step);
  const zDepth = R * (1 - Math.cos(phi));
  const persp = P / (P + zDepth);
  const sl = Math.abs(phi) / step;
  const scale = persp * (1 + (fs - 1) * clamp(1 - sl, 0, 1));
  const x = cx + R * Math.sin(phi) * persp;
  const feet = horizon + (floor - horizon) * persp;
  const bottom = H - feet;
  const blur = sl <= 1 ? 1.8 * sl : Math.min(1.8 + (sl - 1) * 2, 6.5);
  let opacity = clamp((Math.cos(phi) + 0.55) / 0.3, 0, 1);
  if (isStill && sl < 0.02) {
    opacity = 0;
  }
  const z = Math.round(scale * 1000);

  return { x, bottom, scale, opacity, blur, z, sl, phi };
}

export function stepRingSpring(cur, vel, target, dt) {
  const subDt = dt / 3;
  let nextCur = cur;
  let nextVel = vel;
  for (let s = 0; s < 3; s++) {
    const acc = -SPRING_K * (nextCur - target) - SPRING_C * nextVel;
    nextVel += acc * subDt;
    nextCur += nextVel * subDt;
  }
  if (Math.abs(nextCur - target) <= 0.0005 && Math.abs(nextVel) <= 0.0005) {
    return { cur: target, vel: 0, settled: true };
  }
  return { cur: nextCur, vel: nextVel, settled: false };
}

export const CLASSIC_PHONE = {
  ax: 0.3,
  ay: 22,
  sx: 0.32,
  sy: 22,
  sr: 0.76,
  ex: 0.55,
  d: 4,
};

export const CLASSIC_DESKTOP = {
  ax: 0.4,
  ay: 36,
  sx: 0.125,
  sy: 58,
  sr: 0.76,
  ex: 0.38,
  d: 5,
};

export function stepClassicBody(body, goal, dt, isDragging) {
  if (body.lastGoal !== undefined && Math.abs(goal - body.lastGoal) > BODY_COUNT / 2) {
    body.onTrip = true;
    body.from = body.x;
  }
  body.lastGoal = goal;

  const tau = isDragging
    ? 0.016
    : body.onTrip
      ? 0.1
      : 0.03 + CLASSIC_LAG * Math.min(goal, 4);

  const alpha = 1 - Math.exp(-dt / tau);
  body.g += (goal - body.g) * alpha;

  const subDt = dt / 3;
  for (let s = 0; s < 3; s++) {
    const acc = -SPRING_K * (body.x - body.g) - SPRING_C * body.v;
    body.v += acc * subDt;
    body.x += body.v * subDt;
  }

  if (body.onTrip && Math.abs(body.x - goal) < 0.02) {
    body.onTrip = false;
  }

  const settled =
    !body.onTrip &&
    Math.abs(body.x - goal) <= 0.0006 &&
    Math.abs(body.g - goal) <= 0.0006 &&
    Math.abs(body.v) <= 0.0006;

  if (settled) {
    body.x = goal;
    body.g = goal;
    body.v = 0;
  }

  return settled;
}

export function computeClassicPose(body, goal, W, cfg, isStill) {
  let k = body.x;
  let e = -1;

  if (body.onTrip) {
    const span = Math.abs(goal - body.from) || 1;
    const u = Math.abs(body.x - body.from) / span;
    if (goal > body.from) {
      if (u < 0.5) {
        e = 2 * u * 1.4;
      } else {
        k = goal + 2 * (1 - u);
      }
    } else {
      if (u < 0.5) {
        k = body.from + 2 * u;
      } else {
        e = 2 * (1 - u) * 1.4;
      }
    }
  } else if (k < 0) {
    e = Math.min(-k, 1.4);
  }

  if (e >= 0) {
    const x = W * (cfg.ax - cfg.ex * e);
    const bottom = cfg.ay - 22 * e;
    const scale = 1 + 0.14 * e;
    const opacity = Math.max(0, 1 - 1.05 * e);
    const blur = 4 * Math.min(e, 1);
    const z = 1100;
    return { x, bottom, scale, opacity, blur, z, k, e };
  }

  const x = W * (cfg.ax + cfg.sx * k);
  const bottom = cfg.ay + cfg.sy * k;
  const scale = Math.pow(cfg.sr, k);
  let opacity = k <= cfg.d - 1 ? 1 - 0.13 * k : Math.max(0, 0.61 * (cfg.d - k));
  if (isStill && Math.abs(k) < 0.02) {
    opacity = 0;
  }
  const blur = Math.min(0.9 * k, 3.2);
  const z = 1000 - Math.round(10 * k);

  return { x, bottom, scale, opacity, blur, z, k, e };
}

export function findBottomOpaqueRow(rgbaData, width, height, alphaThreshold = 40) {
  let lastRow = height - 1;
  let found = false;
  for (let y = height - 1; y >= 0; y--) {
    const rowStart = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (rgbaData[rowStart + x * 4 + 3] > alphaThreshold) {
        lastRow = y;
        found = true;
        break;
      }
    }
    if (found) break;
  }
  if (!found || height <= 0) return 0;
  return clamp((height - 1 - lastRow) / height, 0, 0.4);
}

export function computeHorizontalRevealTarget({
  currentScrollLeft,
  scrollWidth,
  clientWidth,
  cardLeft,
  listLeft,
  scrollPaddingLeft,
}) {
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  const inset = Number.isFinite(scrollPaddingLeft) && scrollPaddingLeft >= 0 ? scrollPaddingLeft : 20;
  const rawLeft = currentScrollLeft + (cardLeft - listLeft - inset);
  const left = clamp(rawLeft, 0, maxScroll);
  return {
    left,
    shouldScroll: Math.abs(left - currentScrollLeft) > 1,
  };
}

export function sanitizeBagEntries(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Map();
  for (const entry of raw) {
    if (!entry || !Number.isSafeInteger(entry.id) || !Number.isSafeInteger(entry.quantity)) {
      continue;
    }
    const qty = clamp(entry.quantity, 1, 20);
    if (entry.quantity < 1 || entry.quantity > 20) continue;
    if (seen.has(entry.id)) {
      const existing = seen.get(entry.id);
      existing.quantity = clamp(existing.quantity + qty, 1, 20);
    } else {
      const clean = { id: entry.id, quantity: qty };
      seen.set(entry.id, clean);
      out.push(clean);
      if (out.length >= 50) break;
    }
  }
  return out;
}

export function addItemsToBagEntries(entries, itemsToAdd, variantMap) {
  if (!Array.isArray(itemsToAdd) || itemsToAdd.length === 0) return entries;
  const next = entries.map((e) => ({ ...e }));

  for (const req of itemsToAdd) {
    const match = variantMap.get(req?.id);
    if (!match || !match.variant.a) {
      throw new Error('Please choose an available size.');
    }
    const qty = Number.isSafeInteger(req.quantity) ? clamp(req.quantity, 1, 20) : 1;
    const existing = next.find((e) => e.id === req.id);
    if (existing) {
      existing.quantity = Math.min(20, existing.quantity + qty);
    } else if (next.length < 50) {
      next.push({ id: req.id, quantity: qty });
    }
  }
  return next;
}

export function updateBagEntryQuantity(entries, variantId, delta) {
  if (!Array.isArray(entries) || !Number.isSafeInteger(variantId) || !Number.isFinite(delta)) {
    return Array.isArray(entries) ? entries.map((e) => ({ ...e })) : [];
  }
  const out = [];
  for (const entry of entries) {
    if (entry.id !== variantId) {
      out.push({ ...entry });
      continue;
    }
    const nextQty = Math.min(20, entry.quantity + Math.trunc(delta));
    if (nextQty >= 1) {
      out.push({ id: entry.id, quantity: nextQty });
    }
  }
  return out;
}

export function computeBagSubtotal(entries, variantMap) {
  let sum = 0;
  for (const entry of entries) {
    const match = variantMap.get(entry.id);
    if (match) {
      sum += match.item.price * entry.quantity;
    }
  }
  return sum;
}

export function formatUsd(amount) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount);
}

export function formatShortlistText(entries, variantMap) {
  const parts = [
    'RUNWAY — STYLING SHORTLIST',
    'Reference prices; no order or payment has been placed.',
    '',
  ];
  for (const entry of entries) {
    const match = variantMap.get(entry.id);
    if (!match) continue;
    const size = match.variant.o[0] || '';
    parts.push(`${match.item.name} · Size ${size} · Quantity ${entry.quantity}\n${match.item.url}`);
  }
  return parts.join('\n\n');
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function mergeBagEntries(localEntries, remoteEntries) {
  const cleanRemote = sanitizeBagEntries(remoteEntries);
  const cleanLocal = sanitizeBagEntries(localEntries);
  const byId = new Map();

  for (const entry of cleanRemote) {
    byId.set(entry.id, { id: entry.id, quantity: entry.quantity });
  }
  for (const entry of cleanLocal) {
    const existing = byId.get(entry.id);
    if (existing) {
      existing.quantity = clamp(Math.max(existing.quantity, entry.quantity), 1, 20);
    } else if (byId.size < 50) {
      byId.set(entry.id, { id: entry.id, quantity: entry.quantity });
    }
  }
  return Array.from(byId.values());
}

export function normalizeProfileFields(input) {
  const uid = typeof input?.uid === 'string' ? input.uid.trim() : '';
  if (!VALID_ID_RE.test(uid)) {
    throw new Error('Invalid account identifier.');
  }

  const rawEmail = typeof input?.email === 'string' ? input.email.trim() : '';
  if (rawEmail.length < 3 || rawEmail.length > 254 || !rawEmail.includes('@')) {
    throw new Error('Verified email address is required.');
  }

  const fallbackName = rawEmail.split('@')[0] || 'Runner';
  const rawName = typeof input?.displayName === 'string' ? input.displayName.trim() : '';
  const displayName = (rawName || fallbackName).slice(0, 100);

  const out = {
    uid,
    email: rawEmail.slice(0, 254),
    displayName,
  };

  const rawPhoto = typeof input?.photoURL === 'string' ? input.photoURL.trim() : '';
  if (rawPhoto.startsWith('https://') && rawPhoto.length <= 500) {
    out.photoURL = rawPhoto;
  }

  return out;
}

export function normalizeBagItemPayload(input) {
  const userId = typeof input?.userId === 'string' ? input.userId.trim() : '';
  if (!VALID_ID_RE.test(userId)) {
    throw new Error('Invalid owner identifier.');
  }
  const variantId = Number(input?.variantId);
  if (!Number.isSafeInteger(variantId) || variantId <= 0) {
    throw new Error('Invalid product variant identifier.');
  }
  const rawQty = Number(input?.quantity);
  if (!Number.isSafeInteger(rawQty) || rawQty < 1) {
    throw new Error('Quantity must be at least 1.');
  }
  return {
    userId,
    variantId,
    quantity: clamp(rawQty, 1, 20),
  };
}

