import { stylingBag } from './bag.js';
import {
  BODY_COUNT,
  LOOK_COUNT,
  CLASSIC_DESKTOP,
  CLASSIC_PHONE,
  clamp,
  wrapMod,
  wrapN,
  shortestDelta,
  computeFrameDimensions,
  computeRingPose,
  stepRingSpring,
  computeClassicPose,
  stepClassicBody,
  findBottomOpaqueRow,
  computeHorizontalRevealTarget,
} from './runway-math.js';

const SHEET_TOKENS = [
  '--rw-panel',
  '--rw-text',
  '--rw-muted',
  '--rw-line',
  '--rw-accent',
  '--rw-on-accent',
  '--rw-btn-bg',
  '--rw-btn-fg',
  '--rw-btn-radius',
  '--rw-pill-radius',
  '--rw-bar-r',
  '--rw-thumb-radius',
  '--rw-pt-size',
  '--rw-price',
  '--rw-opt',
  '--rw-ease',
  '--rw-ease-sheet',
  '--rw-ease-spring',
];

export class RunwaySection extends HTMLElement {
  connectedCallback() {
    if (this._initialized) return;
    this._initialized = true;

    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    this.useBlur = this.dataset.blur !== 'false';
    this.desktopStyle = this.dataset.style || 'ring';
    this.mobileStyle = this.dataset.mstyle || 'classic';
    this.mheightVh = Number(this.dataset.mheightVh || '109');
    this.autoplayEnabled = this.dataset.autoplay === 'true';
    this.speedMs = Number(this.dataset.speed || '5000');
    this.msgChoose = this.dataset.msgChoose || 'Pick a size for: [items]';
    this.msgError = this.dataset.msgError || 'Couldn’t add to bag. Please try again.';
    this.msgSoldout = this.dataset.msgSoldout || 'Sold out';

    this.stickyEl = this.querySelector('.rw__sticky');
    this.stage = this.querySelector('[data-rw-stage]');
    this.actorsEl = this.querySelector('[data-rw-actors]');
    this.heroesEl = this.querySelector('[data-rw-heroes]');
    this.liveEl = this.querySelector('[data-rw-live]');
    this.piecesEl = this.querySelector('[data-rw-pieces]');
    this.mCountEl = this.querySelector('[data-rw-mcount]');
    this.autoBtn = this.querySelector('[data-rw-auto]');
    this.cursorEl = this.querySelector('[data-rw-cursor]');
    this.panelEl = this.querySelector('.rw__panel');
    this.lbEl = this.querySelector('[data-rw-lb]');
    this.lbStage = this.querySelector('[data-rw-lb-stage]');
    this.lbKicker = this.querySelector('[data-rw-lb-kicker]');
    this.lbName = this.querySelector('[data-rw-lb-name]');
    this.lbClose = this.querySelector('[data-rw-zoom-close]');

    this.heroes = Array.from(this.querySelectorAll('[data-rw-hero]'));
    this.ticks = Array.from(this.querySelectorAll('[data-rw-tick]'));
    this.panels = Array.from(this.querySelectorAll('[data-rw-panel]'));

    this.index = 0;
    this.target = 0;
    this.cur = 0;
    this.vel = 0;
    this.still = false;
    this.visible = true;
    this.playing = false;
    this.engaged = false;
    this.panelHover = false;
    this.zoomed = false;
    this.dragging = false;
    this.suppressClickUntil = 0;
    this.raf = 0;
    this.lastTime = 0;
    this.autoTimer = 0;
    this.wheelAcc = 0;
    this.wheelLockUntil = 0;
    this.lbCloseTimer = 0;
    this.lbModel = null;
    this.sheetHost = null;
    this.openSheetCard = null;
    this.lastReturnFocus = null;

    this.latchedWidth = window.innerWidth;
    this.latchedHeight = window.innerHeight;
    this.isMobile = window.innerWidth <= 749;
    this.stageW = 0;
    this.stageH = 0;
    this.fs = 1.08;
    this.unit = 300;

    this.classList.add('rw--js');

    this.setupBodies();
    this.setupImages();
    this.setupPickers();
    this.syncBagState(stylingBag.entries);
    this.setupCursor();
    this.detectAllFeet();
    this.measure();

    const startOffset = this.reducedMotion ? 0 : 1.15;
    if (this.currentMode() === 'ring') {
      this.cur = -startOffset;
      this.target = 0;
      this.vel = 0;
    } else {
      for (let a = 0; a < this.bodies.length; a++) {
        const b = this.bodies[a];
        const goal = wrapN(a - 0, BODY_COUNT);
        b.x = goal + startOffset;
        b.g = goal + startOffset;
        b.v = 0;
        b.lastGoal = goal;
      }
    }

    this.setIndex(0, true);
    if (this.reducedMotion) {
      this.setStill(true);
    } else {
      this.setStill(false);
    }
    this.renderAll();

    this.bindEvents();
    this.setupObservers();

    if (!this.reducedMotion) {
      this.kick();
    }

    const inEditor = Boolean(window.Shopify && window.Shopify.designMode);
    if (inEditor) {
      this.classList.add('rw--design');
    }
    if (this.autoplayEnabled && !this.reducedMotion && !inEditor) {
      this.play(true);
    }
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.cursorRaf);
    cancelAnimationFrame(this.measureRaf);
    clearTimeout(this.autoTimer);
    clearTimeout(this.resizeTimer);
    clearTimeout(this.lbCloseTimer);

    this.resizeObs?.disconnect();
    this.visObs?.disconnect();
    this.revealObs?.disconnect();

    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('runway:bag-change', this._onBagChange);
    document.removeEventListener('visibilitychange', this._onVisChange);

    this.dockAllPickers();
    this.sheetHost?.remove();
    this.sheetHost = null;
  }

  currentMode() {
    return this.isMobile ? this.mobileStyle : this.desktopStyle;
  }

  setupBodies() {
    const originals = Array.from(this.actorsEl.querySelectorAll('[data-rw-model]'));
    for (let i = 0; i < originals.length; i++) {
      const clone = originals[i].cloneNode(true);
      clone.setAttribute('data-rw-clone', '');
      clone.setAttribute('data-index', String(i));
      const img = clone.querySelector('img');
      if (img) {
        img.setAttribute('loading', 'lazy');
      }
      this.actorsEl.appendChild(clone);
    }

    const allEls = Array.from(this.actorsEl.querySelectorAll('[data-rw-model]'));
    this.bodies = allEls.map((el) => ({
      el,
      lookIndex: Number(el.dataset.index || '0'),
      hit: el.querySelector('.rw__hit'),
      art: el.querySelector('.rw__art'),
      figure: el.querySelector('.rw__figure'),
      img: el.querySelector('img'),
      w: 0,
      x: 0,
      g: 0,
      v: 0,
      lastGoal: 0,
      onTrip: false,
      from: 0,
      lastBlur: '',
    }));
  }

  setupImages() {
    const imgs = this.querySelectorAll('[data-model-image]');
    imgs.forEach((img) => {
      this.revealImage(img);
    });
  }

  revealImage(img) {
    if (!img) return;
    const markDecoded = () => {
      img.classList.add('is-decoded');
    };
    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        img.decode().then(markDecoded, markDecoded);
      } else {
        markDecoded();
      }
      return;
    }
    img.addEventListener(
      'load',
      () => {
        if (typeof img.decode === 'function') {
          img.decode().then(markDecoded, markDecoded);
        } else {
          markDecoded();
        }
      },
      { once: true }
    );
    if (typeof img.decode === 'function') {
      img.decode().then(markDecoded, () => {
        if (img.naturalWidth > 0) markDecoded();
      });
    }
  }

  detectAllFeet() {
    this.heroes.forEach((hero, lookIndex) => {
      const url = hero.dataset.probe;
      if (!url) return;
      const probe = new Image();
      probe.crossOrigin = 'anonymous';
      probe.onload = () => {
        try {
          const w = 48;
          const h = Math.max(1, Math.round((probe.naturalHeight / probe.naturalWidth) * w));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(probe, 0, 0, w, h);
          const data = ctx.getImageData(0, 0, w, h).data;
          const foot = findBottomOpaqueRow(data, w, h, 40);
          const val = foot.toFixed(4);
          hero.style.setProperty('--rw-foot', val);
          for (const body of this.bodies) {
            if (body.lookIndex === lookIndex) {
              body.el.style.setProperty('--rw-foot', val);
            }
          }
        } catch {
          // Silently keep offset 0 on tainted canvas
        }
      };
      probe.src = url;
    });
  }

  setupPickers() {
    const cards = this.querySelectorAll('[data-rw-card]');
    cards.forEach((card) => {
      const addBtn = card.querySelector('[data-rw-add]');
      if (addBtn && !addBtn.dataset.addLabel) {
        addBtn.dataset.addLabel = addBtn.getAttribute('aria-label') || '';
      }
      const variantIds = new Set();
      if (card.dataset.variantId) {
        const directId = Number(card.dataset.variantId);
        if (Number.isSafeInteger(directId)) variantIds.add(directId);
      }
      const picker = card.querySelector('[data-rw-picker]');
      if (!picker) {
        card._variantIds = variantIds;
        return;
      }
      const script = picker.querySelector('[data-rw-variants]');
      if (!script) {
        card._variantIds = variantIds;
        return;
      }
      try {
        card._variants = JSON.parse(script.textContent || '[]');
      } catch {
        card._variants = [];
      }
      for (const v of card._variants) {
        if (Number.isSafeInteger(v?.id)) variantIds.add(v.id);
      }
      card._variantIds = variantIds;
      this.updatePicker(card, false);
    });
  }

  updatePicker(card, markTouched) {
    const picker = card.querySelector('[data-rw-picker]');
    const variants = card._variants || [];
    if (!picker || variants.length === 0) return;

    const fieldsets = Array.from(picker.querySelectorAll('.rw__opt'));
    const selectedOptions = fieldsets.map((fs) => {
      const checked = fs.querySelector('input[type="radio"]:checked');
      return checked ? checked.value : '';
    });

    fieldsets.forEach((fs, optIdx) => {
      const pills = Array.from(fs.querySelectorAll('.rw__pill'));
      pills.forEach((pill) => {
        const input = pill.querySelector('input');
        if (!input) return;
        const val = input.value;
        const available = variants.some((v) => {
          if (!v.a || v.o[optIdx] !== val) return false;
          return selectedOptions.every((sel, j) => j === optIdx || !sel || v.o[j] === sel);
        });
        pill.classList.toggle('is-unavailable', !available);
      });
    });

    const match = variants.find((v) =>
      selectedOptions.every((sel, idx) => v.o[idx] === sel)
    );
    const confirmBtn = picker.querySelector('[data-rw-confirm]');
    const confirmLabel = picker.querySelector('[data-rw-confirm-label]');

    if (match && match.a) {
      card.dataset.selected = String(match.id);
      if (confirmBtn) confirmBtn.disabled = false;
      if (confirmLabel) confirmLabel.textContent = confirmLabel.dataset.add || 'Add to bag';
    } else {
      delete card.dataset.selected;
      if (confirmBtn) confirmBtn.disabled = true;
      if (confirmLabel) confirmLabel.textContent = this.msgSoldout;
    }

    if (markTouched) {
      card.dataset.touched = '1';
    }
  }

  setupCursor() {
    if (!this.canHover) {
      this.cursorEl?.remove();
      this.cursorEl = null;
      return;
    }
    this.classList.add('rw--cursor');
    this.cursorX = 0;
    this.cursorY = 0;
    this.cursorTX = 0;
    this.cursorTY = 0;
    this.cursorRaf = 0;

    this.stage?.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || !this.cursorEl) return;
      const rect = this.stage.getBoundingClientRect();
      this.cursorTX = e.clientX - rect.left;
      this.cursorTY = e.clientY - rect.top;

      if (!this.cursorEl.classList.contains('is-on')) {
        this.cursorX = this.cursorTX;
        this.cursorY = this.cursorTY;
        this.cursorEl.style.transform = `translate3d(${this.cursorX}px, ${this.cursorY}px, 0)`;
        this.cursorEl.classList.add('is-on');
      }

      const target = e.target instanceof Element ? e.target : null;
      const overView = Boolean(target?.closest('.rw__zoom')) && !this.dragging;
      const overLink = Boolean(target?.closest('.rw__pin, .rw__hit')) && !this.dragging;

      this.cursorEl.classList.toggle('is-view', overView);
      this.cursorEl.classList.toggle('is-link', overLink);

      this.kickCursor();
    });

    this.stage?.addEventListener('pointerleave', () => {
      this.cursorEl?.classList.remove('is-on', 'is-view', 'is-link');
    });
  }

  kickCursor() {
    if (this.cursorRaf || !this.cursorEl) return;
    const tick = () => {
      const factor = this.reducedMotion ? 1 : 0.18;
      this.cursorX += (this.cursorTX - this.cursorX) * factor;
      this.cursorY += (this.cursorTY - this.cursorY) * factor;
      this.cursorEl.style.transform = `translate3d(${this.cursorX}px, ${this.cursorY}px, 0)`;

      const dx = Math.abs(this.cursorTX - this.cursorX);
      const dy = Math.abs(this.cursorTY - this.cursorY);
      if (dx < 0.2 && dy < 0.2) {
        this.cursorX = this.cursorTX;
        this.cursorY = this.cursorTY;
        this.cursorEl.style.transform = `translate3d(${this.cursorX}px, ${this.cursorY}px, 0)`;
        this.cursorRaf = 0;
        return;
      }
      this.cursorRaf = requestAnimationFrame(tick);
    };
    this.cursorRaf = requestAnimationFrame(tick);
  }

  measure() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const wasMobile = this.isMobile;
    this.isMobile = w <= 749;

    if (this.isMobile) {
      if (w !== this.latchedWidth || Math.abs(h - this.latchedHeight) >= 160) {
        this.latchedWidth = w;
        this.latchedHeight = h;
      }
    } else {
      this.latchedWidth = w;
      this.latchedHeight = h;
    }

    if (wasMobile && !this.isMobile) {
      this.dockAllPickers();
    }

    let headerHeight = 0;
    document
      .querySelectorAll(
        '.shopify-section-group-header-group, #shopify-section-header, #shopify-section-announcement-bar'
      )
      .forEach((el) => {
        if (!el.contains(this) && el instanceof HTMLElement) {
          const style = getComputedStyle(el);
          if (style.display !== 'none' && style.visibility !== 'hidden') {
            headerHeight += el.getBoundingClientRect().height;
          }
        }
      });

    const preFrameH = this.isMobile
      ? (this.latchedHeight * clamp(this.mheightVh, 50, 120)) / 100
      : Math.max(380, h - headerHeight);
    const frameHVal = `${Math.round(preFrameH)}px`;
    if (this.stickyEl && this._lastFrameH !== frameHVal) {
      this._lastFrameH = frameHVal;
      this.stickyEl.style.setProperty('--rw-frame-h', frameHVal);
    }

    const stageRect = this.stage.getBoundingClientRect();
    this.stageW = stageRect.width;
    this.stageH = stageRect.height;

    const dims = computeFrameDimensions({
      innerHeight: this.isMobile ? this.latchedHeight : h,
      headerHeight,
      mheightVh: this.mheightVh,
      isMobile: this.isMobile,
      stageW: this.stageW,
      stageH: this.stageH,
      style: this.currentMode(),
    });

    this.fs = dims.fs;
    const modelHVal = `${dims.modelH}px`;
    if (this._lastModelH !== modelHVal) {
      this._lastModelH = modelHVal;
      this.stage.style.setProperty('--rw-model-h', modelHVal);
    }
    this.stage.style.setProperty('--rw-fs', String(dims.fs));
    this.stage.style.setProperty('--rw-hx', `${dims.hx}px`);
    this.stage.style.setProperty('--rw-hy', `${dims.hy}px`);
    this.style.setProperty('--rw-ax', `${dims.axPct.toFixed(2)}%`);

    if (this.currentMode() === 'ring') {
      this.unit = Math.max(this.isMobile ? 90 : 120, 0.3 * this.stageW);
    } else {
      this.unit = Math.max(90, this.stageW * 0.32 * 1.6);
    }

    for (const body of this.bodies) {
      body.w = body.el.offsetWidth || Math.round(dims.modelH * 0.5625);
    }

    if (this.zoomed && this.lbModel) {
      const lbRect = this.lbStage.getBoundingClientRect();
      const lbH = Math.max(160, Math.min(lbRect.height, lbRect.width / 0.5625));
      this.lbModel.style.setProperty('--rw-model-h', `${lbH}px`);
      const lbImg = this.lbModel.querySelector('img');
      if (lbImg) {
        lbImg.sizes = `${Math.round(lbH * 0.5625)}px`;
      }
    }
  }

  setStill(isStill) {
    if (this.still === isStill) return;
    this.still = isStill;
    this.classList.toggle('rw--still', isStill);
  }

  put(s, x, bottom, scale, opacity, blur, z) {
    let op = opacity;
    const halfW = (s.w * scale) / 2;
    if (x + halfW < -4 || x - halfW > this.stageW + 4) {
      op = 0;
    }

    s.el.style.transform = `translate3d(${x}px, ${-bottom}px, 0) translateX(-50%) scale(${scale})`;
    s.el.style.opacity = op.toFixed(3);
    s.el.style.zIndex = String(z);
    s.el.style.visibility = op < 0.01 ? 'hidden' : '';
    s.el.style.pointerEvents = op < 0.5 ? 'none' : '';

    const b = this.useBlur ? Math.round(blur * 10) / 10 : 0;
    const filterVal = b > 0.05 ? `blur(${b}px)` : '';
    if (s.lastBlur !== filterVal) {
      s.lastBlur = filterVal;
      s.el.style.filter = filterVal;
    }
  }

  renderAll() {
    if (this.stageW <= 0 || this.stageH <= 0) return;

    const mode = this.currentMode();
    if (mode === 'ring') {
      for (let a = 0; a < this.bodies.length; a++) {
        const pose = computeRingPose(
          a,
          this.cur,
          this.stageW,
          this.stageH,
          this.isMobile,
          this.fs,
          this.still
        );
        this.put(
          this.bodies[a],
          pose.x,
          pose.bottom,
          pose.scale,
          pose.opacity,
          pose.blur,
          pose.z
        );
      }
    } else {
      const cfg = this.isMobile ? CLASSIC_PHONE : CLASSIC_DESKTOP;
      for (let a = 0; a < this.bodies.length; a++) {
        const goal = wrapN(a - this.target, BODY_COUNT);
        const pose = computeClassicPose(this.bodies[a], goal, this.stageW, cfg, this.still);
        this.put(
          this.bodies[a],
          pose.x,
          pose.bottom,
          pose.scale,
          pose.opacity,
          pose.blur,
          pose.z
        );
      }
    }
  }

  kick() {
    if (this.raf || !this.visible || document.hidden) return;
    this.lastTime = 0;
    const loop = (now) => {
      if (!this.visible || document.hidden) {
        this.raf = 0;
        return;
      }

      const dt = this.lastTime ? Math.min(0.034, (now - this.lastTime) / 1000) : 1 / 60;
      this.lastTime = now;

      let settled = true;
      if (this.currentMode() === 'ring') {
        if (this.reducedMotion) {
          this.cur = this.target;
          this.vel = 0;
        } else {
          const res = stepRingSpring(this.cur, this.vel, this.target, dt);
          this.cur = res.cur;
          this.vel = res.vel;
          settled = res.settled;
        }
      } else {
        for (let a = 0; a < this.bodies.length; a++) {
          const body = this.bodies[a];
          const goal = wrapN(a - this.target, BODY_COUNT);
          if (this.reducedMotion) {
            body.x = goal;
            body.g = goal;
            body.v = 0;
            body.onTrip = false;
            body.lastGoal = goal;
          } else {
            const bodySettled = stepClassicBody(body, goal, dt, this.dragging);
            if (!bodySettled) settled = false;
          }
        }
      }

      if (this.dragging || !settled) {
        this.setStill(false);
        this.renderAll();
        this.raf = requestAnimationFrame(loop);
      } else {
        this.setStill(true);
        this.renderAll();
        this.raf = 0;
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  setIndex(i, silent = false, opts = {}) {
    const prevIndex = this.index;
    const idx = wrapMod(i, LOOK_COUNT);
    const lookChanged = prevIndex !== idx;
    this.index = idx;
    this.kick();

    const mode = this.currentMode();
    for (let a = 0; a < this.bodies.length; a++) {
      const body = this.bodies[a];
      let accessible = false;
      if (mode === 'ring') {
        let k = wrapMod(a - idx, BODY_COUNT);
        if (k > BODY_COUNT / 2) k -= BODY_COUNT;
        accessible = k !== 0 && Math.abs(k) <= 2;
      } else {
        const k = wrapN(a - idx, BODY_COUNT);
        accessible = k !== 0 && k <= 3;
      }
      if (accessible) {
        body.el.removeAttribute('aria-hidden');
        if (body.hit) body.hit.tabIndex = 0;
      } else {
        body.el.setAttribute('aria-hidden', 'true');
        if (body.hit) body.hit.tabIndex = -1;
      }
    }

    if (this.mCountEl) {
      this.mCountEl.textContent = `${String(idx + 1).padStart(2, '0')} / ${String(LOOK_COUNT).padStart(2, '0')}`;
    }

    if (silent) {
      this.style.setProperty('--rw-progress', ((idx + 1) / LOOK_COUNT).toFixed(3));
      return;
    }

    if (this.zoomed && !opts.keepZoom) this.closeZoom();
    if (this.isMobile) this.dockAllPickers();

    this.style.setProperty('--rw-progress', ((idx + 1) / LOOK_COUNT).toFixed(3));

    this.heroes.forEach((hero, j) => {
      const wasOn = hero.classList.contains('is-on');
      const isNow = j === idx;
      hero.classList.toggle('is-on', isNow);
      hero.classList.toggle('was', wasOn && !isNow);
      hero.setAttribute('aria-hidden', isNow ? 'false' : 'true');
      const zoomBtn = hero.querySelector('[data-rw-zoom]');
      if (zoomBtn) zoomBtn.tabIndex = isNow ? 0 : -1;
    });

    if (!this.reducedMotion) {
      this.stage.classList.remove('is-sweep');
      void this.stage.offsetWidth;
      this.stage.classList.add('is-sweep');
    }

    const activeHero = this.heroes[idx];
    if (this.liveEl && activeHero) {
      this.liveEl.textContent = activeHero.dataset.label || '';
    }

    this.ticks.forEach((tick, j) => {
      tick.setAttribute('aria-current', j === idx ? 'true' : 'false');
      tick.classList.toggle('is-past', j < idx);
    });

    this.panels.forEach((panel, j) => {
      panel.hidden = j !== idx;
      panel.classList.remove('is-in');
    });
    const activePanel = this.panels[idx];
    if (activePanel) {
      void activePanel.offsetWidth;
      activePanel.classList.add('is-in');
      if (lookChanged) {
        const itemsEl = activePanel.querySelector('.rw__items');
        if (itemsEl && (itemsEl.scrollLeft !== 0 || itemsEl.scrollTop !== 0)) {
          itemsEl.scrollTo({ left: 0, top: 0, behavior: 'auto' });
        }
      }
      const tpl = activePanel.querySelector('[data-rw-pieces-text]');
      if (tpl && this.piecesEl) {
        this.piecesEl.textContent = tpl.content.textContent || tpl.textContent || '';
        this.piecesEl.classList.remove('is-swap');
        void this.piecesEl.offsetWidth;
        this.piecesEl.classList.add('is-swap');
      }
    }

    this.clearHot();
    this.restartAutoplayBar();
  }

  moveTo(T, opts = {}) {
    this.target = T;
    this.setStill(false);
    this.setIndex(wrapMod(Math.round(T), LOOK_COUNT), false, opts);
  }

  next() {
    this.moveTo(Math.round(this.target) + 1);
  }

  prev() {
    this.moveTo(Math.round(this.target) - 1);
  }

  go(i) {
    const d = shortestDelta(this.index, i, LOOK_COUNT);
    this.moveTo(Math.round(this.target) + d);
  }

  stepZoom(delta) {
    if (!this.zoomed) return;
    const nextT = Math.round(this.target) + delta;
    this.moveTo(nextT, { keepZoom: true });
    this.cur = nextT;
    this.vel = 0;
    this.renderZoomContent(this.index, false);
    this.triggerHaptic(8);
  }

  play(on) {
    this.playing = Boolean(on);
    this.classList.toggle('is-playing', this.playing);
    if (this.autoBtn) {
      this.autoBtn.classList.toggle('is-playing', this.playing);
      this.autoBtn.setAttribute('aria-pressed', this.playing ? 'true' : 'false');
    }
    if (this.playing) {
      this.restartAutoplayBar();
    } else {
      clearTimeout(this.autoTimer);
      this.ticks.forEach((t) => t.classList.remove('is-run'));
    }
  }

  restartAutoplayBar() {
    clearTimeout(this.autoTimer);
    this.ticks.forEach((t) => t.classList.remove('is-run'));
    if (!this.playing) return;

    const currentTick = this.ticks[this.index];
    if (currentTick) {
      void currentTick.offsetWidth;
      currentTick.classList.add('is-run');
    }

    this.autoTimer = setTimeout(() => {
      if (
        this.playing &&
        this.visible &&
        !this.dragging &&
        !document.hidden &&
        !this.panelHover &&
        !this.zoomed &&
        !this.engaged
      ) {
        this.next();
      } else if (this.playing) {
        this.restartAutoplayBar();
      }
    }, this.speedMs);
  }

  engage() {
    if (this.engaged) return;
    this.engaged = true;
    this.play(false);
  }

  clearHot() {
    this.querySelectorAll('.is-hot').forEach((el) => el.classList.remove('is-hot'));
  }

  hot(n, scroll = false) {
    this.clearHot();
    const nStr = String(n);
    const activePanel = this.panels[this.index];
    const card = activePanel?.querySelector(`[data-rw-card="${nStr}"]`);
    if (card) {
      card.classList.add('is-hot');
      if (scroll) {
        this.revealCard(card);
      }
    }

    const pinScope = this.zoomed && this.lbModel ? this.lbModel : this.heroes[this.index];
    const pin = pinScope?.querySelector(`[data-rw-pin="${nStr}"]`);
    if (pin) {
      pin.classList.add('is-hot');
    }
  }

  revealCard(card) {
    const list = card.closest('.rw__items');
    if (!list) return;
    const behavior = this.reducedMotion ? 'auto' : 'smooth';

    if (list.scrollWidth > list.clientWidth + 2) {
      const cardRect = card.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const cs = getComputedStyle(list);
      const scrollPaddingLeft = parseFloat(cs.scrollPaddingLeft);
      const paddingLeft = parseFloat(cs.paddingLeft);
      const inset = Number.isFinite(scrollPaddingLeft)
        ? scrollPaddingLeft
        : Number.isFinite(paddingLeft)
          ? paddingLeft
          : 20;
      const target = computeHorizontalRevealTarget({
        currentScrollLeft: list.scrollLeft,
        scrollWidth: list.scrollWidth,
        clientWidth: list.clientWidth,
        cardLeft: cardRect.left,
        listLeft: listRect.left,
        scrollPaddingLeft: inset,
      });
      if (target.shouldScroll) {
        list.scrollTo({ left: target.left, behavior });
      }
    } else if (list.scrollHeight > list.clientHeight + 2) {
      const cardRect = card.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      if (cardRect.top < listRect.top + 8 || cardRect.bottom > listRect.bottom - 8) {
        card.scrollIntoView({ behavior, block: 'nearest' });
      }
    } else {
      const rect = card.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight - 140) {
        window.scrollBy({
          top: rect.top - 0.3 * window.innerHeight,
          behavior,
        });
      }
    }
  }

  renderZoomContent(lookIndex, animateFlip = false) {
    if (!this.lbEl || !this.lbStage) return false;
    const hero = this.heroes[lookIndex];
    if (!hero) return false;

    this.lbStage.textContent = '';
    const wrapper = document.createElement('div');
    wrapper.className = 'rw__lb-model';

    const morph = hero.querySelector('.rw__morph');
    if (!morph) return false;

    const shadow = morph.querySelector('.rw__shadow')?.cloneNode(true);
    const figure = morph.querySelector('.rw__figure')?.cloneNode(true);
    if (!figure) return false;

    figure.querySelector('.rw__zoom')?.remove();
    figure.querySelectorAll('[data-rw-pin]').forEach((pin) => {
      pin.tabIndex = 0;
    });
    const img = figure.querySelector('img');
    if (img) {
      img.setAttribute('loading', 'eager');
      img.classList.add('is-decoded');
    }

    const foot = hero.style.getPropertyValue('--rw-foot');
    if (foot) {
      wrapper.style.setProperty('--rw-foot', foot);
    }

    if (shadow) wrapper.appendChild(shadow);
    wrapper.appendChild(figure);
    this.lbStage.appendChild(wrapper);
    this.lbModel = wrapper;

    const stageRect = this.lbStage.getBoundingClientRect();
    const h = Math.max(160, Math.min(stageRect.height, stageRect.width / 0.5625));
    wrapper.style.setProperty('--rw-model-h', `${h}px`);
    if (img) {
      img.sizes = `${Math.round(h * 0.5625)}px`;
    }

    if (this.lbKicker) {
      const word = this.lbEl.dataset.word || 'Look';
      this.lbKicker.textContent = `${word} ${String(lookIndex + 1).padStart(2, '0')}`;
    }
    if (this.lbName) {
      this.lbName.textContent = hero.dataset.name || '';
    }

    if (animateFlip && !this.reducedMotion) {
      const heroFig = hero.querySelector('.rw__figure');
      const a = heroFig?.getBoundingClientRect();
      const b = figure.getBoundingClientRect();
      if (a && b && a.height > 0 && b.height > 0) {
        wrapper.style.transition = 'none';
        wrapper.style.transformOrigin = '0 100%';
        wrapper.style.transform = `translate3d(${a.left - b.left}px, ${a.bottom - b.bottom}px, 0) scale(${a.height / b.height})`;
        void wrapper.offsetWidth;
        wrapper.style.transition = '';
        wrapper.style.transform = '';
      }
    }
    return true;
  }

  openZoom() {
    if (this.zoomed || !this.lbEl || !this.lbStage) return;
    this.engage();
    this.clearHot();
    clearTimeout(this.lbCloseTimer);

    if (!this.renderZoomContent(this.index, false)) return;
    const heroFig = this.heroes[this.index]?.querySelector('.rw__figure');
    const lbFig = this.lbModel?.querySelector('.rw__figure');
    const a = heroFig?.getBoundingClientRect();
    const b = lbFig?.getBoundingClientRect();

    this.zoomed = true;
    this.classList.add('rw--zoom');
    this.lbEl.setAttribute('aria-hidden', 'false');

    if (!this.reducedMotion && this.lbModel && a && b && a.height > 0 && b.height > 0) {
      this.lbModel.style.transition = 'none';
      this.lbModel.style.transformOrigin = '0 100%';
      this.lbModel.style.transform = `translate3d(${a.left - b.left}px, ${a.bottom - b.bottom}px, 0) scale(${a.height / b.height})`;
      void this.lbModel.offsetWidth;
      this.lbModel.style.transition = '';
      this.lbModel.style.transform = '';
    }

    this.lbClose?.focus({ preventScroll: true });
  }

  closeZoom() {
    if (!this.zoomed || !this.lbEl) return;
    this.clearHot();

    const heroFig = this.heroes[this.index]?.querySelector('.rw__figure');
    const lbFig = this.lbModel?.querySelector('.rw__figure');
    if (!this.reducedMotion && this.lbModel && heroFig && lbFig) {
      const a = heroFig.getBoundingClientRect();
      const b = lbFig.getBoundingClientRect();
      if (a.height > 0 && b.height > 0) {
        this.lbModel.style.transformOrigin = '0 100%';
        this.lbModel.style.transform = `translate3d(${a.left - b.left}px, ${a.bottom - b.bottom}px, 0) scale(${a.height / b.height})`;
      }
    }

    this.zoomed = false;
    this.classList.remove('rw--zoom');
    this.lbEl.setAttribute('aria-hidden', 'true');

    if (this.lbEl.contains(document.activeElement)) {
      this.stage?.focus({ preventScroll: true });
    }

    clearTimeout(this.lbCloseTimer);
    this.lbCloseTimer = setTimeout(
      () => {
        if (!this.zoomed && this.lbStage) {
          this.lbStage.textContent = '';
          this.lbModel = null;
        }
      },
      this.reducedMotion ? 0 : 950
    );
  }

  ensureSheetHost() {
    if (this.sheetHost) return this.sheetHost;
    const host = document.createElement('div');
    host.className = 'rw-sheet-host';

    const cs = getComputedStyle(this);
    for (const token of SHEET_TOKENS) {
      const val = cs.getPropertyValue(token);
      if (val) host.style.setProperty(token, val);
    }
    host.style.fontFamily = cs.fontFamily;
    host.style.color = cs.color;

    const scrim = document.createElement('button');
    scrim.type = 'button';
    scrim.className = 'rw__pick-scrim';
    scrim.setAttribute('data-rw-pick-close', '');
    scrim.tabIndex = -1;
    scrim.setAttribute('aria-hidden', 'true');
    host.appendChild(scrim);

    host.addEventListener('click', (e) => this.handleClick(e));
    host.addEventListener('change', (e) => {
      this.engage();
      const target = e.target;
      if (target instanceof HTMLInputElement && target.matches('[data-rw-option]')) {
        const card = this.openSheetCard;
        if (card) this.updatePicker(card, true);
      }
    });
    host.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeSheet(true);
      }
    });

    // Swipe-down-to-dismiss mobile size sheet
    let sheetDrag = null;
    host.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      const picker = target?.closest('.rw__picker');
      if (!picker || !this.openSheetCard || picker.scrollTop > 0) return;
      if (target.closest('button, input, label')) return;
      sheetDrag = {
        id: e.pointerId,
        picker,
        startY: e.clientY,
        lastY: e.clientY,
        startTime: performance.now(),
        active: false,
      };
    });

    host.addEventListener('pointermove', (e) => {
      if (!sheetDrag || e.pointerId !== sheetDrag.id) return;
      const dy = e.clientY - sheetDrag.startY;
      if (!sheetDrag.active) {
        if (dy > 8 && sheetDrag.picker.scrollTop <= 0) {
          sheetDrag.active = true;
          sheetDrag.picker.style.transition = 'none';
        } else {
          return;
        }
      }
      const dragY = Math.max(0, dy);
      sheetDrag.lastY = e.clientY;
      sheetDrag.picker.style.transform = `translate3d(0, ${dragY}px, 0)`;
      const fade = clamp(1 - dragY / 280, 0.15, 1);
      scrim.style.opacity = String(fade);
    });

    const endSheetDrag = (e) => {
      if (!sheetDrag || e.pointerId !== sheetDrag.id) return;
      const { picker, active, startY, lastY, startTime } = sheetDrag;
      sheetDrag = null;
      if (!active) return;

      const dy = Math.max(0, lastY - startY);
      const dt = Math.max(1, performance.now() - startTime);
      const vy = dy / dt;
      picker.style.transition = '';
      picker.style.transform = '';
      scrim.style.opacity = '';
      if (dy > 68 || vy > 0.45) {
        this.triggerHaptic(8);
        this.closeSheet(true);
      }
    };
    host.addEventListener('pointerup', endSheetDrag);
    host.addEventListener('pointercancel', endSheetDrag);

    document.body.appendChild(host);
    this.sheetHost = host;
    return host;
  }

  openPicker(card) {
    const picker = card.querySelector('[data-rw-picker]') || card._picker;
    if (!picker) return;
    card._picker = picker;

    if (this.isMobile) {
      if (this.openSheetCard && this.openSheetCard !== card) {
        this.dockPicker(this.openSheetCard);
      }
      const host = this.ensureSheetHost();
      this.lastReturnFocus = card.querySelector('[data-rw-add]');
      this.openSheetCard = card;
      picker.hidden = false;
      picker.style.transform = '';
      picker.style.transition = '';
      host.appendChild(picker);
      void host.offsetWidth;
      host.classList.add('is-open');
      this.classList.add('rw--picking');
    } else {
      picker.hidden = false;
      this.revealCard(card);
    }

    card.classList.add('is-picking');
    const addBtn = card.querySelector('[data-rw-add]');
    addBtn?.setAttribute('aria-expanded', 'true');

    const checked = picker.querySelector('input[type="radio"]:checked');
    checked?.focus({ preventScroll: true });
  }

  dockPicker(card) {
    const picker = card._picker || card.querySelector('[data-rw-picker]');
    if (!picker) return;
    picker.style.transform = '';
    picker.style.transition = '';
    if (picker.parentElement !== card) {
      card.appendChild(picker);
    }
    picker.hidden = true;
    card.classList.remove('is-picking');
    const addBtn = card.querySelector('[data-rw-add]');
    if (addBtn && !card.classList.contains('is-added')) {
      addBtn.setAttribute('aria-expanded', 'false');
    }
    if (this.openSheetCard === card) {
      this.openSheetCard = null;
      this.sheetHost?.classList.remove('is-open');
      const scrim = this.sheetHost?.querySelector('.rw__pick-scrim');
      if (scrim instanceof HTMLElement) scrim.style.opacity = '';
      this.classList.remove('rw--picking');
    }
  }

  closeSheet(restoreFocus = false) {
    if (!this.openSheetCard) return;
    const btn = this.openSheetCard.querySelector('[data-rw-add]');
    this.dockPicker(this.openSheetCard);
    if (restoreFocus && btn) {
      btn.focus({ preventScroll: true });
    }
  }

  dockAllPickers() {
    this.querySelectorAll('[data-rw-card]').forEach((card) => {
      if (card.classList.contains('is-picking') || card._picker?.parentElement !== card) {
        this.dockPicker(card);
      }
    });
  }

  togglePicker(card) {
    if (card.classList.contains('is-added') || card.classList.contains('is-loading')) return;
    if (card.classList.contains('is-picking')) {
      this.dockPicker(card);
    } else {
      this.openPicker(card);
    }
  }

  setPanelMsg(panel, text) {
    const msg = panel?.querySelector('[data-rw-msg]');
    if (msg) {
      msg.textContent = text;
    }
  }

  checkComplete(panel) {
    if (!panel) return;
    const cards = Array.from(panel.querySelectorAll('[data-rw-card]'));
    if (cards.length < 2) return;
    const allAdded = cards.every((c) => c.classList.contains('is-added'));
    panel.classList.toggle('is-complete', allAdded);
    if (allAdded) {
      this.setPanelMsg(panel, '');
    }
  }

  syncBagState(entries) {
    const savedIds = new Set((entries || []).map((e) => e.id));
    this.querySelectorAll('[data-rw-card]').forEach((card) => {
      const variantIds = card._variantIds;
      if (!variantIds) return;
      const inBag = Array.from(variantIds).some((id) => savedIds.has(id));
      const wasAdded = card.classList.contains('is-added');
      if (inBag && !wasAdded) {
        card.classList.remove('is-loading');
        card.classList.add('is-added');
        const addBtn = card.querySelector('[data-rw-add]');
        if (addBtn) {
          addBtn.setAttribute('aria-label', addBtn.dataset.addedLabel || addBtn.getAttribute('aria-label') || '');
          addBtn.removeAttribute('aria-expanded');
        }
      } else if (!inBag && wasAdded) {
        card.classList.remove('is-added', 'is-loading');
        const addBtn = card.querySelector('[data-rw-add]');
        if (addBtn) {
          if (addBtn.dataset.addLabel) {
            addBtn.setAttribute('aria-label', addBtn.dataset.addLabel);
          }
          addBtn.setAttribute('aria-expanded', card.classList.contains('is-picking') ? 'true' : 'false');
        }
      }
    });
    this.panels.forEach((panel) => this.checkComplete(panel));
  }

  triggerHaptic(ms = 10, isTouchPointer = false) {
    if (!(this.isMobile || isTouchPointer) || this.reducedMotion) return;
    if (typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore vibration failure
    }
  }

  markCardAdded(card) {
    card.classList.remove('is-loading');
    card.classList.add('is-added');
    this.dockPicker(card);
    const addBtn = card.querySelector('[data-rw-add]');
    if (addBtn) {
      const addedLabel = addBtn.dataset.addedLabel || addBtn.getAttribute('aria-label') || '';
      addBtn.setAttribute('aria-label', addedLabel);
      addBtn.removeAttribute('aria-expanded');
    }
    this.triggerHaptic(12);
  }

  addSingleCard(card) {
    if (card.classList.contains('is-added') || card.classList.contains('is-loading')) return;
    const panel = card.closest('[data-rw-panel]');
    this.setPanelMsg(panel, '');

    card.dataset.touched = '1';
    const variantId = Number(card.dataset.selected || card.dataset.variantId || '');
    if (!Number.isSafeInteger(variantId)) {
      this.setPanelMsg(panel, this.msgError);
      return;
    }

    card.classList.add('is-loading');
    try {
      stylingBag.add([{ id: variantId, quantity: 1 }]);
      this.markCardAdded(card);
      this.checkComplete(panel);
    } catch (err) {
      card.classList.remove('is-loading');
      this.setPanelMsg(panel, err instanceof Error ? err.message : this.msgError);
    }
  }

  addFullLook(panel) {
    if (!panel || panel.classList.contains('is-complete')) return;
    const cta = panel.querySelector('[data-rw-all]');
    if (!cta || cta.classList.contains('is-loading')) return;

    this.setPanelMsg(panel, '');

    const cards = Array.from(panel.querySelectorAll('[data-rw-card]')).filter((card) => {
      if (card.classList.contains('is-added')) return false;
      const confirmBtn = (card._picker || card).querySelector('[data-rw-confirm]');
      const soldOut = Boolean(confirmBtn?.disabled) && !card.dataset.selected;
      return !soldOut;
    });

    const ready = [];
    const pending = [];

    for (const card of cards) {
      const directId = card.dataset.variantId;
      const selectedId = card.dataset.selected;
      if (directId || (card.dataset.touched === '1' && selectedId)) {
        ready.push({ card, id: Number(directId || selectedId) });
      } else {
        pending.push(card);
      }
    }

    if (ready.length > 0) {
      cta.classList.add('is-loading');
      ready.forEach(({ card }) => card.classList.add('is-loading'));
      try {
        stylingBag.add(ready.map(({ id }) => ({ id, quantity: 1 })));
        ready.forEach(({ card }) => this.markCardAdded(card));
        cta.classList.remove('is-loading');
        this.checkComplete(panel);
      } catch (err) {
        cta.classList.remove('is-loading');
        ready.forEach(({ card }) => card.classList.remove('is-loading'));
        this.setPanelMsg(panel, err instanceof Error ? err.message : this.msgError);
        return;
      }
    }

    if (pending.length > 0) {
      if (this.isMobile) {
        this.openPicker(pending[0]);
      } else {
        pending.forEach((c) => this.openPicker(c));
        this.revealCard(pending[0]);
      }
      const names = pending.map((c) => c.dataset.title || '').filter(Boolean);
      this.setPanelMsg(panel, this.msgChoose.replace('[items]', names.join(', ')));
    }
  }

  handleClick(e) {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    // 1. pick-close
    if (target.closest('[data-rw-pick-close]')) {
      this.closeSheet(true);
      return;
    }

    // 2. popup look prev / next / close
    if (target.closest('[data-rw-lb-prev]')) {
      this.stepZoom(-1);
      return;
    }

    if (target.closest('[data-rw-lb-next]')) {
      this.stepZoom(1);
      return;
    }

    if (target.closest('[data-rw-zoom-close]')) {
      this.closeZoom();
      return;
    }

    // 3. click on popup backdrop or stage beside model
    if (this.zoomed && (target === this.lbEl || target === this.lbStage)) {
      this.closeZoom();
      return;
    }

    // 4. zoom trigger
    if (target.closest('[data-rw-zoom]')) {
      this.openZoom();
      return;
    }

    // 5. next
    if (target.closest('[data-rw-next]')) {
      this.next();
      return;
    }

    // 6. prev
    if (target.closest('[data-rw-prev]')) {
      this.prev();
      return;
    }

    // 7. tick
    const tickBtn = target.closest('[data-rw-tick]');
    if (tickBtn) {
      const idx = Number(tickBtn.dataset.rwTick);
      if (!Number.isNaN(idx)) this.go(idx);
      return;
    }

    // 8. autoplay toggle
    if (target.closest('[data-rw-auto]')) {
      if (!this.playing) {
        this.engaged = false;
      }
      this.play(!this.playing);
      return;
    }

    // 9. pin
    const pinBtn = target.closest('[data-rw-pin]');
    if (pinBtn) {
      this.engage();
      const n = Number(pinBtn.dataset.rwPin);
      if (!Number.isNaN(n)) this.hot(n, true);
      return;
    }

    // 10. queue body [data-rw-go]
    const goBtn = target.closest('[data-rw-go]');
    if (goBtn) {
      const bodyEl = goBtn.closest('[data-rw-model]');
      const bodyIdx = this.bodies.findIndex((b) => b.el === bodyEl);
      if (bodyIdx >= 0) {
        let k;
        if (this.currentMode() === 'ring') {
          k = wrapMod(bodyIdx - this.index, BODY_COUNT);
          if (k > BODY_COUNT / 2) k -= BODY_COUNT;
        } else {
          k = wrapN(bodyIdx - this.index, BODY_COUNT);
        }
        if (k === 0) {
          this.openZoom();
        } else if (Math.abs(k) < 6) {
          this.moveTo(Math.round(this.target) + k);
        }
      }
      return;
    }

    // 11. size confirm
    const confirmBtn = target.closest('[data-rw-confirm]');
    if (confirmBtn) {
      const card = confirmBtn.closest('[data-rw-card]') || this.openSheetCard;
      if (card) this.addSingleCard(card);
      return;
    }

    // 12. plus button
    const addBtn = target.closest('[data-rw-add]');
    if (addBtn) {
      const card = addBtn.closest('[data-rw-card]');
      if (card) this.togglePicker(card);
      return;
    }

    // 13. add full look
    const allBtn = target.closest('[data-rw-all]');
    if (allBtn) {
      const panel = allBtn.closest('[data-rw-panel]');
      this.addFullLook(panel);
    }
  }

  bindEvents() {
    this.addEventListener(
      'click',
      (e) => {
        if (performance.now() < this.suppressClickUntil) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );

    this.addEventListener('click', (e) => this.handleClick(e));

    this.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.openSheetCard) {
          e.preventDefault();
          this.closeSheet(true);
        } else if (this.zoomed) {
          e.preventDefault();
          this.closeZoom();
        }
      } else if (this.zoomed && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        this.stepZoom(e.key === 'ArrowRight' ? 1 : -1);
      }
    });

    // Touch horizontal swipe to switch looks inside lightbox
    let lbSwipe = null;
    this.lbStage?.addEventListener('pointerdown', (e) => {
      if (!this.zoomed || e.pointerType === 'mouse') return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('[data-rw-pin]')) return;
      lbSwipe = { id: e.pointerId, startX: e.clientX, startY: e.clientY };
    });
    this.lbStage?.addEventListener('pointerup', (e) => {
      if (!lbSwipe || e.pointerId !== lbSwipe.id) return;
      const dx = e.clientX - lbSwipe.startX;
      const dy = e.clientY - lbSwipe.startY;
      lbSwipe = null;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        this.stepZoom(dx < 0 ? 1 : -1);
      }
    });
    this.lbStage?.addEventListener('pointercancel', () => {
      lbSwipe = null;
    });

    this.stage?.addEventListener('keydown', (e) => {
      if (this.zoomed) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.prev();
      }
    });

    // Horizontal trackpad wheel
    this.stage?.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
        e.preventDefault();
        const now = performance.now();
        if (now < this.wheelLockUntil) return;
        this.wheelAcc += e.deltaX;
        if (Math.abs(this.wheelAcc) > 45) {
          if (this.wheelAcc > 0) {
            this.next();
          } else {
            this.prev();
          }
          this.wheelAcc = 0;
          this.wheelLockUntil = now + 520;
        }
      },
      { passive: false }
    );

    // Pointer drag / swipe
    let dragState = null;

    this.stage?.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.zoomed) return;
      dragState = {
        id: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        t: this.target,
        lastHapticStep: Math.round(this.target),
        active: false,
        abandoned: false,
        samples: [{ x: e.clientX, time: performance.now() }],
      };
    });

    this.stage?.addEventListener('pointermove', (e) => {
      if (!dragState || e.pointerId !== dragState.id || dragState.abandoned) return;
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        this.finishDrag(dragState);
        dragState = null;
        return;
      }

      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;

      if (!dragState.active) {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
          dragState.abandoned = true;
          return;
        }
        if (Math.abs(dx) > 8 && Math.abs(dx) > 1.2 * Math.abs(dy)) {
          dragState.active = true;
          this.dragging = true;
          this.classList.add('is-dragging');
          try {
            this.stage.setPointerCapture(e.pointerId);
          } catch {
            // Ignore capture failure
          }
        } else {
          return;
        }
      }

      dragState.lastX = e.clientX;
      dragState.samples.push({ x: e.clientX, time: performance.now() });
      if (dragState.samples.length > 6) {
        dragState.samples.shift();
      }

      this.target = dragState.t - dx / this.unit;
      const step = Math.round(this.target);
      if (step !== dragState.lastHapticStep) {
        dragState.lastHapticStep = step;
        this.triggerHaptic(8, dragState.pointerType === 'touch');
      }
      this.setStill(false);
      this.kick();
    });

    const onPointerEnd = (e) => {
      if (!dragState || e.pointerId !== dragState.id) return;
      const state = dragState;
      dragState = null;
      this.finishDrag(state);
    };

    this.stage?.addEventListener('pointerup', onPointerEnd);
    this.stage?.addEventListener('pointercancel', onPointerEnd);

    // Panel hover & engage
    this.panelEl?.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') {
        this.panelHover = true;
      }
    });

    this.panelEl?.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') {
        this.panelHover = false;
        this.restartAutoplayBar();
      }
    });

    this.panelEl?.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('button, a, input, select, label')) {
        this.engage();
      }
    });

    this.panelEl?.addEventListener('change', (e) => {
      this.engage();
      const target = e.target;
      if (target instanceof HTMLInputElement && target.matches('[data-rw-option]')) {
        const card = target.closest('[data-rw-card]');
        if (card) this.updatePicker(card, true);
      }
    });

    this.panelEl?.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const target = e.target instanceof Element ? e.target : null;
      const card = target?.closest('[data-rw-card]');
      if (card) {
        const n = Number(card.dataset.rwCard);
        if (!Number.isNaN(n)) this.hot(n, false);
      }
    });

    this.panelEl?.addEventListener('pointerout', (e) => {
      if (e.pointerType !== 'mouse') return;
      const target = e.target instanceof Element ? e.target : null;
      const card = target?.closest('[data-rw-card]');
      if (card) {
        const related = e.relatedTarget instanceof Node ? e.relatedTarget : null;
        if (!related || !card.contains(related)) {
          this.clearHot();
        }
      }
    });

    this._onResize = () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        this.measure();
        this.renderAll();
      }, 120);
    };
    window.addEventListener('resize', this._onResize);

    this._onBagChange = (e) => {
      const entries = e instanceof CustomEvent ? e.detail?.entries : stylingBag.entries;
      this.syncBagState(entries);
    };
    window.addEventListener('runway:bag-change', this._onBagChange);

    this._onVisChange = () => {
      if (!document.hidden) {
        this.kick();
        this.restartAutoplayBar();
      }
    };
    document.addEventListener('visibilitychange', this._onVisChange);
  }

  finishDrag(state) {
    if (!state.active) return;

    this.dragging = false;
    this.classList.remove('is-dragging');
    this.suppressClickUntil = performance.now() + 60;
    try {
      if (this.stage.hasPointerCapture(state.id)) {
        this.stage.releasePointerCapture(state.id);
      }
    } catch {
      // Ignore
    }

    const first = state.samples[0];
    const last = state.samples[state.samples.length - 1];
    const dt = Math.max(1, last.time - first.time);
    const vx = (last.x - first.x) / dt;
    const dx = last.x - state.startX;
    const sign = -1;
    const from = Math.round(state.t);

    if (this.isMobile) {
      if (Math.abs(dx) > 30 || Math.abs(vx) > 0.3) {
        const nextTarget = from + sign * (dx > 0 ? 1 : -1);
        this.moveTo(nextTarget);
        if (nextTarget !== state.lastHapticStep) {
          this.triggerHaptic(10, state.pointerType === 'touch');
        }
      } else {
        this.moveTo(from);
      }
      return;
    }

    let i = Math.round(this.target + (sign * vx * 160) / this.unit);
    if (i === from && Math.abs(vx) > 0.3) {
      i += sign * (vx > 0 ? 1 : -1);
    }
    i = clamp(i, from - 2, from + 2);
    this.moveTo(i);
    if (state.pointerType === 'touch' && i !== from && i !== state.lastHapticStep) {
      this.triggerHaptic(10, true);
    }
  }

  setupObservers() {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => {
        cancelAnimationFrame(this.measureRaf);
        this.measureRaf = requestAnimationFrame(() => {
          this.measureRaf = 0;
          this.measure();
          this.renderAll();
        });
      });
      this.resizeObs.observe(this.stage);
    }

    if (typeof IntersectionObserver !== 'undefined') {
      this.visObs = new IntersectionObserver(
        (entries) => {
          this.visible = Boolean(entries[0]?.isIntersecting);
          if (this.visible) {
            this.kick();
          }
        },
        { threshold: 0 }
      );
      this.visObs.observe(this);

      if (this.reducedMotion) {
        this.classList.add('is-revealed');
      } else {
        const triggerReveal = () => {
          if (this.classList.contains('is-revealed')) return;
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              this.classList.add('is-revealed');
            });
          });
        };
        const rect = this.getBoundingClientRect();
        if (rect.height > 0 && rect.top < window.innerHeight * 0.78 && rect.bottom > 0) {
          triggerReveal();
        } else {
          this.revealObs = new IntersectionObserver(
            (entries, obs) => {
              if (entries[0]?.isIntersecting) {
                obs.disconnect();
                triggerReveal();
              }
            },
            { threshold: 0, rootMargin: '0px 0px -22% 0px' }
          );
          this.revealObs.observe(this);
        }
      }
    } else {
      this.classList.add('is-revealed');
    }
  }
}
