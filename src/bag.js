import { CATALOG, validateCatalog } from './catalog.js';
import {
  sanitizeBagEntries,
  addItemsToBagEntries,
  updateBagEntryQuantity,
  computeBagSubtotal,
  formatUsd,
  formatShortlistText,
} from './runway-math.js';

const STORAGE_KEY = 'runway-styling-bag-v3';
const ALLOWED_HOST = 'nike-makknzjs.myshopify.com';

class StylingBag {
  constructor() {
    this.variantMap = null;
    this.entries = [];
    this.toastTimer = null;
    this.dialog = null;
    this.itemsContainer = null;
    this.totalEl = null;
    this.exportBtn = null;
    this.copyBtn = null;
    this.clearBtn = null;
    this.statusEl = null;
  }

  init() {
    try {
      this.variantMap = validateCatalog(CATALOG);
    } catch (err) {
      throw err instanceof Error ? err : new Error('The product list could not load.');
    }

    this.dialog = document.getElementById('bag-dialog');
    this.itemsContainer = document.getElementById('bag-items');
    this.totalEl = document.getElementById('bag-total');
    this.exportBtn = document.getElementById('export-bag');
    this.copyBtn = document.getElementById('copy-bag');
    this.clearBtn = document.getElementById('clear-bag');
    this.statusEl = document.getElementById('bag-status');

    this.load();
    this.updateCounts();
    this.bindEvents();
    this.emitChange();
  }

  emitChange() {
    window.dispatchEvent(
      new CustomEvent('runway:bag-change', {
        detail: { entries: this.entries.map((e) => ({ ...e })) },
      })
    );
  }

  load() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        this.entries = [];
        return;
      }
      const parsed = JSON.parse(raw);
      this.entries = sanitizeBagEntries(parsed).filter((entry) =>
        this.variantMap.has(entry.id)
      );
    } catch {
      this.entries = [];
    }
  }

  save() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries));
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  updateCounts() {
    const count = this.entries.reduce((sum, entry) => sum + entry.quantity, 0);
    document.querySelectorAll('[data-cart-count]').forEach((el) => {
      el.textContent = String(count);
    });
    const openBtn = document.getElementById('open-bag');
    openBtn?.classList.toggle('has-items', count > 0);
  }

  showToast(message) {
    if (!this.statusEl) return;
    clearTimeout(this.toastTimer);
    this.statusEl.textContent = message;
    this.statusEl.classList.add('is-on');
    this.toastTimer = setTimeout(() => {
      this.statusEl.classList.remove('is-on');
    }, 2500);
  }

  add(items) {
    if (!this.variantMap) {
      throw new Error('The product list is unavailable.');
    }
    this.entries = addItemsToBagEntries(this.entries, items, this.variantMap);
    this.save();
    this.updateCounts();
    if (this.dialog?.open) {
      this.render();
    }
    this.emitChange();
    this.showToast(
      items.length > 1
        ? 'Look saved to your styling bag'
        : 'Piece saved to your styling bag'
    );
    return this.entries;
  }

  setQuantity(variantId, delta) {
    this.entries = updateBagEntryQuantity(this.entries, variantId, delta);
    this.save();
    this.updateCounts();
    this.render();
    this.emitChange();
  }

  remove(variantId) {
    this.entries = this.entries.filter((entry) => entry.id !== variantId);
    this.save();
    this.updateCounts();
    this.render();
    this.emitChange();
  }

  clear() {
    if (this.entries.length === 0) return;
    this.entries = [];
    this.save();
    this.updateCounts();
    this.render();
    this.emitChange();
    this.showToast('Styling bag cleared');
  }

  render() {
    if (!this.itemsContainer || !this.totalEl || !this.exportBtn) return;

    this.itemsContainer.textContent = '';

    if (this.entries.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'bag-note';
      empty.textContent =
        'Your styling bag is empty. Choose a size beside a piece to save it.';
      this.itemsContainer.appendChild(empty);
      this.totalEl.textContent = '';
      this.exportBtn.disabled = true;
      if (this.copyBtn) this.copyBtn.disabled = true;
      if (this.clearBtn) this.clearBtn.hidden = true;
      return;
    }

    for (const entry of this.entries) {
      const match = this.variantMap.get(entry.id);
      if (!match) continue;
      const { item, variant } = match;

      let parsedUrl;
      try {
        parsedUrl = new URL(item.url);
      } catch {
        throw new Error('The product list is unavailable.');
      }
      if (parsedUrl.hostname !== ALLOWED_HOST) {
        throw new Error('The product list is unavailable.');
      }

      const row = document.createElement('div');
      row.className = 'bag-row';

      const img = document.createElement('img');
      img.src = item.image;
      img.alt = item.name;
      img.width = 60;
      img.height = 80;
      img.loading = 'lazy';
      img.decoding = 'async';

      const details = document.createElement('div');

      const title = document.createElement('h3');
      title.textContent = item.name;

      const meta = document.createElement('p');
      const size = variant.o[0] || '';
      const linePrice = formatUsd(item.price * entry.quantity);
      meta.textContent = `Size ${size} · ${linePrice}`;

      const qtyBar = document.createElement('div');
      qtyBar.className = 'bag-qty';

      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'bag-qty-btn';
      decBtn.setAttribute('aria-label', `Decrease quantity of ${item.name}`);
      decBtn.textContent = '−';
      decBtn.addEventListener('click', () => {
        this.setQuantity(entry.id, -1);
      });

      const qtyVal = document.createElement('span');
      qtyVal.className = 'bag-qty-val';
      qtyVal.textContent = String(entry.quantity);

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'bag-qty-btn';
      incBtn.setAttribute('aria-label', `Increase quantity of ${item.name}`);
      incBtn.disabled = entry.quantity >= 20;
      incBtn.textContent = '+';
      incBtn.addEventListener('click', () => {
        this.setQuantity(entry.id, 1);
      });

      qtyBar.append(decBtn, qtyVal, incBtn);

      const link = document.createElement('a');
      link.href = parsedUrl.toString();
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'View original piece ↗';

      details.append(title, meta, qtyBar, link);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'bag-remove';
      removeBtn.setAttribute('aria-label', `Remove ${item.name}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => {
        this.remove(entry.id);
      });

      row.append(img, details, removeBtn);
      this.itemsContainer.appendChild(row);
    }

    const subtotal = computeBagSubtotal(this.entries, this.variantMap);
    this.totalEl.textContent = `Reference subtotal ${formatUsd(subtotal)}`;
    this.exportBtn.disabled = false;
    if (this.copyBtn) this.copyBtn.disabled = false;
    if (this.clearBtn) this.clearBtn.hidden = false;
  }

  open() {
    if (!this.dialog) return;
    this.render();
    if (!this.dialog.open) {
      this.dialog.showModal();
    }
  }

  close() {
    if (this.dialog?.open) {
      this.dialog.close();
    }
  }

  async copyShortlist() {
    if (this.entries.length === 0 || !this.variantMap) return;
    const text = formatShortlistText(this.entries, this.variantMap);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.showToast('Shortlist copied to clipboard');
        return;
      }
    } catch {
      // Fallback below
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      this.showToast('Shortlist copied to clipboard');
    } catch {
      this.showToast('Could not copy shortlist');
    } finally {
      ta.remove();
    }
  }

  exportShortlist() {
    if (this.entries.length === 0 || !this.variantMap) return;
    const text = formatShortlistText(this.entries, this.variantMap);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'runway-outfit-shortlist.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  bindEvents() {
    const openBtn = document.getElementById('open-bag');
    const closeBtn = document.getElementById('close-bag');

    openBtn?.addEventListener('click', () => this.open());
    closeBtn?.addEventListener('click', () => this.close());
    this.exportBtn?.addEventListener('click', () => this.exportShortlist());
    this.copyBtn?.addEventListener('click', () => {
      void this.copyShortlist();
    });
    this.clearBtn?.addEventListener('click', () => this.clear());

    this.dialog?.addEventListener('click', (e) => {
      if (e.target !== this.dialog) return;
      const rect = this.dialog.getBoundingClientRect();
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!inside) {
        this.close();
      }
    });
  }
}

export const stylingBag = new StylingBag();
