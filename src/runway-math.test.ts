import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG, validateCatalog } from './catalog.js';
import {
  computeRingPose,
  stepRingSpring,
  computeClassicPose,
  stepClassicBody,
  CLASSIC_PHONE,
  shortestDelta,
  findBottomOpaqueRow,
  sanitizeBagEntries,
  addItemsToBagEntries,
  computeBagSubtotal,
  formatShortlistText,
  computeFrameDimensions,
  computeHorizontalRevealTarget,
  updateBagEntryQuantity,
  mergeBagEntries,
  normalizeProfileFields,
  normalizeBagItemPayload,
} from './runway-math.js';

test('ring mode slots match exact specification geometry', () => {
  const W = 1000;
  const H = 800;
  const fs = 1.08;

  const front = computeRingPose(0, 0, W, H, false, fs, false);
  assert.equal(front.scale.toFixed(3), '1.080');
  assert.equal(front.x.toFixed(3), '500.000');
  assert.equal(front.blur, 0);
  assert.equal(front.opacity, 1);
  assert.equal(front.z, 1080);

  const frontStill = computeRingPose(0, 0, W, H, false, fs, true);
  assert.equal(frontStill.opacity, 0);

  const plus1 = computeRingPose(1, 0, W, H, false, fs, true);
  assert.equal(plus1.scale.toFixed(3), '0.952');
  assert.equal((plus1.x / W).toFixed(3), '0.795');
  assert.equal(plus1.blur.toFixed(1), '1.8');
  assert.equal(plus1.opacity, 1);
  assert.equal(plus1.z, 952);

  const minus1 = computeRingPose(-1, 0, W, H, false, fs, true);
  assert.equal((minus1.x / W).toFixed(3), '0.205');

  const plus2 = computeRingPose(2, 0, W, H, false, fs, true);
  assert.equal(plus2.scale.toFixed(3), '0.842');
  assert.equal((plus2.x / W).toFixed(3), '0.952');
  assert.equal(plus2.blur.toFixed(1), '3.8');
  assert.equal(plus2.z, 842);

  const plus3 = computeRingPose(3, 0, W, H, false, fs, true);
  assert.equal(plus3.scale.toFixed(3), '0.727');
  assert.equal((plus3.x / W).toFixed(3), '0.951');
  assert.equal(plus3.blur.toFixed(1), '5.8');
  assert.equal(plus3.z, 727);

  const plus4 = computeRingPose(4, 0, W, H, false, fs, true);
  assert.equal(plus4.scale.toFixed(3), '0.640');
  assert.equal((plus4.x / W).toFixed(3), '0.843');
  assert.equal(plus4.blur.toFixed(1), '6.5');
  assert.equal(plus4.opacity.toFixed(3), '0.167');
  assert.equal(plus4.z, 640);
});

test('ring spring converges cleanly to target without overshoot', () => {
  let cur = -1.15;
  let vel = 0;
  let settled = false;
  for (let frame = 0; frame < 180; frame++) {
    const res = stepRingSpring(cur, vel, 0, 1 / 60);
    cur = res.cur;
    vel = res.vel;
    settled = res.settled;
    assert.ok(cur <= 0.001, `Critically damped spring should not overshoot: ${cur}`);
    if (settled) break;
  }
  assert.equal(settled, true);
  assert.equal(cur, 0);
  assert.equal(vel, 0);
});

test('classic phone mode slots and exit trip math', () => {
  const W = 390;
  const pose0 = computeClassicPose({ x: 0, onTrip: false, from: 0 }, 0, W, CLASSIC_PHONE, false);
  assert.equal((pose0.x / W).toFixed(2), '0.30');
  assert.equal(pose0.scale, 1);

  const pose1 = computeClassicPose({ x: 1, onTrip: false, from: 1 }, 1, W, CLASSIC_PHONE, true);
  assert.equal((pose1.x / W).toFixed(2), '0.62');
  assert.equal(pose1.bottom, 44);
  assert.equal(pose1.scale.toFixed(2), '0.76');
  assert.equal(pose1.opacity.toFixed(2), '0.87');
  assert.equal(pose1.blur.toFixed(1), '0.9');

  const body = { x: 0, g: 0, v: 0, lastGoal: 0, onTrip: false, from: 0 };
  stepClassicBody(body, 11, 1 / 60, false);
  assert.equal(body.onTrip, true);
  assert.equal(body.from, 0);
});

test('shortestDelta wraps around 6-look ring in shortest direction', () => {
  assert.equal(shortestDelta(0, 1, 6), 1);
  assert.equal(shortestDelta(0, 5, 6), -1);
  assert.equal(shortestDelta(5, 0, 6), 1);
  assert.equal(shortestDelta(2, 5, 6), 3);
  assert.equal(shortestDelta(2, 0, 6), -2);
});

test('frame dimensions match desktop and mobile rules', () => {
  const desktop = computeFrameDimensions({
    innerHeight: 900,
    headerHeight: 88,
    mheightVh: 109,
    isMobile: false,
    stageW: 1060,
    stageH: 700,
    style: 'ring',
  });
  assert.equal(desktop.frameH, 812);
  assert.equal(desktop.fs, 1.08);
  assert.equal(desktop.modelH, Math.round((700 - 34 - 18) / 1.08));
  assert.equal(desktop.hx, 530);
  assert.equal(desktop.hy, 34);
  assert.equal(desktop.axPct, 50);

  const mobile = computeFrameDimensions({
    innerHeight: 844,
    headerHeight: 68,
    mheightVh: 109,
    isMobile: true,
    stageW: 390,
    stageH: 500,
    style: 'ring',
  });
  assert.equal(Math.round(mobile.frameH), Math.round(844 * 1.09));
  assert.equal(mobile.fs, 1);
  assert.equal(mobile.modelH, 500 - 24 - 18);
  assert.equal(mobile.hx, 0.3 * 390);
  assert.equal(mobile.hy, 22);
});

test('findBottomOpaqueRow detects transparent padding under shoes', () => {
  const width = 4;
  const height = 10;
  const data = new Uint8ClampedArray(width * height * 4);
  // Put opaque pixel at row 7 (rows 8 and 9 are transparent padding)
  data[(7 * width + 2) * 4 + 3] = 200;
  const offset = findBottomOpaqueRow(data, width, height, 40);
  assert.equal(offset.toFixed(1), '0.2');
});

test('catalog validation, bag add, subtotal, and shortlist text', () => {
  const variantMap = validateCatalog(CATALOG);
  assert.equal(CATALOG.looks.length, 6);
  assert.equal(CATALOG.items.length, 8);
  assert.equal(variantMap.size, 41); // 3 shoes * 7 + 5 apparel * 4

  const cleaned = sanitizeBagEntries([
    { id: 57015167090993, quantity: 1 },
    { id: 999999999, quantity: 0 },
    { id: 'bad', quantity: 2 },
  ]);
  assert.deepEqual(cleaned, [{ id: 57015167090993, quantity: 1 }]);

  const added = addItemsToBagEntries(
    cleaned,
    [
      { id: 56835911582001, quantity: 1 },
      { id: 56835806396721, quantity: 1 },
    ],
    variantMap
  );
  assert.equal(added.length, 3);
  assert.equal(computeBagSubtotal(added, variantMap), 547);

  assert.throws(
    () => addItemsToBagEntries([], [{ id: 12345, quantity: 1 }], variantMap),
    /Please choose an available size/
  );

  const text = formatShortlistText(added, variantMap);
  assert.ok(text.includes('RUNWAY — STYLING SHORTLIST'));
  assert.ok(text.includes('Air Jordan 12 Retro · Size 42 · Quantity 1'));
  assert.ok(text.includes('https://nike-makknzjs.myshopify.com/products/tatum-5-orbit-copy'));
});

test('computeHorizontalRevealTarget respects dynamic scroll-padding and clamps bounds', () => {
  // <= 374px screen with 16px scroll-padding: card 0 already aligned should not scroll
  assert.deepEqual(
    computeHorizontalRevealTarget({
      currentScrollLeft: 0,
      scrollWidth: 796,
      clientWidth: 320,
      cardLeft: 16,
      listLeft: 0,
      scrollPaddingLeft: 16,
    }),
    { left: 0, shouldScroll: false }
  );

  // <= 374px screen: card 1 scrolls cleanly to 260 (not 256)
  assert.deepEqual(
    computeHorizontalRevealTarget({
      currentScrollLeft: 0,
      scrollWidth: 796,
      clientWidth: 320,
      cardLeft: 276,
      listLeft: 0,
      scrollPaddingLeft: 16,
    }),
    { left: 260, shouldScroll: true }
  );

  // 390px screen: last card already at maxScroll should not attempt over-scroll
  assert.deepEqual(
    computeHorizontalRevealTarget({
      currentScrollLeft: 540,
      scrollWidth: 930,
      clientWidth: 390,
      cardLeft: 84,
      listLeft: 0,
      scrollPaddingLeft: 20,
    }),
    { left: 540, shouldScroll: false }
  );

  // 390px screen: last card revealed from start clamps cleanly to maxScroll (540)
  assert.deepEqual(
    computeHorizontalRevealTarget({
      currentScrollLeft: 0,
      scrollWidth: 930,
      clientWidth: 390,
      cardLeft: 624,
      listLeft: 0,
      scrollPaddingLeft: 20,
    }),
    { left: 540, shouldScroll: true }
  );
});

test('updateBagEntryQuantity increments, caps at 20, decrements, and removes at zero', () => {
  const start = [
    { id: 57015167090993, quantity: 1 },
    { id: 56835911582001, quantity: 19 },
  ];
  const inc = updateBagEntryQuantity(start, 57015167090993, 1);
  assert.deepEqual(inc, [
    { id: 57015167090993, quantity: 2 },
    { id: 56835911582001, quantity: 19 },
  ]);

  const capped = updateBagEntryQuantity(inc, 56835911582001, 5);
  assert.equal(capped[1].quantity, 20);

  const removed = updateBagEntryQuantity(capped, 57015167090993, -2);
  assert.deepEqual(removed, [{ id: 56835911582001, quantity: 20 }]);
});

test('mergeBagEntries combines remote and local bags idempotently without inflating duplicates', () => {
  const remote = [
    { id: 57015167090993, quantity: 2 },
    { id: 56835911582001, quantity: 1 },
  ];
  const local = [
    { id: 57015167090993, quantity: 1 },
    { id: 56835806396721, quantity: 3 },
  ];
  assert.deepEqual(mergeBagEntries(local, remote), [
    { id: 57015167090993, quantity: 2 },
    { id: 56835911582001, quantity: 1 },
    { id: 56835806396721, quantity: 3 },
  ]);
});

test('normalizeProfileFields and normalizeBagItemPayload enforce strict bounds and reject invalid IDs', () => {
  const profile = normalizeProfileFields({
    uid: 'user_abc-123',
    email: 'runner@example.com',
    displayName: '   ',
    photoURL: 'https://lh3.googleusercontent.com/avatar.png',
  });
  assert.deepEqual(profile, {
    uid: 'user_abc-123',
    email: 'runner@example.com',
    displayName: 'runner',
    photoURL: 'https://lh3.googleusercontent.com/avatar.png',
  });

  const noHttpPhoto = normalizeProfileFields({
    uid: 'user_abc-123',
    email: 'runner@example.com',
    displayName: 'Alex',
    photoURL: 'http://insecure.example.com/a.png',
  });
  assert.equal('photoURL' in noHttpPhoto, false);

  assert.throws(
    () => normalizeProfileFields({ uid: '../bad', email: 'a@b.com', displayName: 'A' }),
    /Invalid account identifier/
  );

  assert.deepEqual(
    normalizeBagItemPayload({ userId: 'user_abc-123', variantId: 57015167090993, quantity: 99 }),
    { userId: 'user_abc-123', variantId: 57015167090993, quantity: 20 }
  );

  assert.throws(
    () => normalizeBagItemPayload({ userId: 'user_abc-123', variantId: 0, quantity: 1 }),
    /Invalid product variant identifier/
  );
});

