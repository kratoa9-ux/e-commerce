import { CATALOG, validateCatalog } from './catalog.js';
import {
  sanitizeBagEntries,
  addItemsToBagEntries,
  updateBagEntryQuantity,
  computeBagSubtotal,
  formatUsd,
  formatShortlistText,
} from './runway-math.js';
import {
  subscribeToAuth,
  signInWithGoogle,
  signOutUser,
  ensureUserProfile,
  subscribeToBagItems,
  syncGuestBagToFirestore,
  saveBagEntriesToFirestore,
  getFriendlyFirebaseMessage,
} from './firebase.ts';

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

    this.authBtn = null;
    this.bagAuthBtn = null;
    this.bagAccountLabel = null;
    this.bagAccountError = null;
    this.bagNoteEl = null;

    this.user = null;
    this.cloudReady = false;
    this.authBusy = false;
    this.authError = '';
    this.unsubscribeBag = null;
    this.unsubscribeAuth = null;
    this.syncEpoch = 0;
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

    this.authBtn = document.getElementById('auth-btn');
    this.bagAuthBtn = document.getElementById('bag-auth-action');
    this.bagAccountLabel = document.getElementById('bag-account-label');
    this.bagAccountError = document.getElementById('bag-account-error');
    this.bagNoteEl = document.getElementById('bag-note');

    this.load();
    this.updateCounts();
    this.renderAuthUi();
    this.bindEvents();
    this.emitChange();
    this.initAuthSync();
  }

  initAuthSync() {
    this.unsubscribeAuth = subscribeToAuth((user) => {
      void this.handleAuthChange(user);
    });
  }

  async handleAuthChange(user) {
    const epoch = ++this.syncEpoch;
    this.unsubscribeBag?.();
    this.unsubscribeBag = null;
    this.cloudReady = false;
    this.authError = '';

    if (!user) {
      this.user = null;
      this.authBusy = false;
      this.load();
      this.updateCounts();
      this.renderAuthUi();
      if (this.dialog?.open) {
        this.render();
      }
      this.emitChange();
      return;
    }

    const guestSnapshot = this.entries.map((e) => ({ ...e }));
    this.user = user;
    this.authBusy = true;
    this.renderAuthUi();

    try {
      await ensureUserProfile(user);
      if (epoch !== this.syncEpoch) return;

      const merged = await syncGuestBagToFirestore(user.uid, guestSnapshot);
      if (epoch !== this.syncEpoch) return;

      this.clearLocalGuestStorage();
      this.cloudReady = true;
      this.entries = merged.filter((entry) => this.variantMap.has(entry.id));
      this.updateCounts();
      if (this.dialog?.open) {
        this.render();
      }
      this.emitChange();

      this.unsubscribeBag = subscribeToBagItems(
        user.uid,
        (remoteEntries) => {
          if (epoch !== this.syncEpoch) return;
          this.entries = remoteEntries.filter((entry) => this.variantMap.has(entry.id));
          this.updateCounts();
          if (this.dialog?.open) {
            this.render();
          }
          this.emitChange();
        },
        (err) => {
          if (epoch !== this.syncEpoch) return;
          this.authError = getFriendlyFirebaseMessage(
            err,
            'Could not sync your styling bag.'
          );
          this.renderAuthUi();
          this.showToast(this.authError);
        }
      );
    } catch (err) {
      if (epoch !== this.syncEpoch) return;
      this.cloudReady = false;
      this.authError = getFriendlyFirebaseMessage(
        err,
        'Could not connect to your cloud styling bag.'
      );
      this.showToast(this.authError);
    } finally {
      if (epoch === this.syncEpoch) {
        this.authBusy = false;
        this.renderAuthUi();
      }
    }
  }

  renderAuthUi() {
    if (this.authBtn) {
      this.authBtn.disabled = this.authBusy;
      if (this.user) {
        const rawName = this.user.displayName || this.user.email || 'Account';
        const shortName = rawName.trim().split(/\s+/)[0] || 'Account';
        this.authBtn.textContent = shortName;
        this.authBtn.classList.add('is-signed-in');
        this.authBtn.setAttribute(
          'aria-label',
          `Signed in as ${this.user.email || shortName} — open styling bag`
        );
      } else {
        this.authBtn.textContent = this.authBusy ? 'Signing in…' : 'Sign in';
        this.authBtn.classList.remove('is-signed-in');
        this.authBtn.setAttribute('aria-label', 'Sign in with Google');
      }
    }

    if (this.bagAuthBtn) {
      this.bagAuthBtn.disabled = this.authBusy;
      this.bagAuthBtn.textContent = this.user
        ? 'Sign out'
        : this.authBusy
          ? 'Signing in…'
          : 'Sign in with Google';
    }

    if (this.bagAccountLabel) {
      if (this.user) {
        const who = this.user.displayName
          ? `${this.user.displayName}${this.user.email ? ` (${this.user.email})` : ''}`
          : this.user.email || 'Google account';
        this.bagAccountLabel.textContent = `Signed in as ${who}`;
      } else {
        this.bagAccountLabel.textContent =
          'Sign in with Google to save your styling bag across devices.';
      }
    }

    if (this.bagAccountError) {
      if (this.authError) {
        this.bagAccountError.textContent = this.authError;
        this.bagAccountError.hidden = false;
      } else {
        this.bagAccountError.textContent = '';
        this.bagAccountError.hidden = true;
      }
    }

    if (this.bagNoteEl) {
      this.bagNoteEl.textContent = this.user
        ? 'Synced to your Google account. No payment or order is collected here. Open a piece on the original demo to continue.'
        : 'A local outfit shortlist. No payment or order is collected here. Open a piece on the original demo to continue.';
    }
  }

  async handleSignIn() {
    if (this.authBusy) return;
    this.authError = '';
    this.authBusy = true;
    this.renderAuthUi();
    try {
      const signedInUser = await signInWithGoogle();
      if (!signedInUser) {
        this.authBusy = false;
        this.renderAuthUi();
        return;
      }
      this.showToast(`Signed in as ${signedInUser.displayName || signedInUser.email || 'user'}`);
    } catch (err) {
      this.authBusy = false;
      this.authError = getFriendlyFirebaseMessage(
        err,
        'Could not sign in with Google. Please try again.'
      );
      this.renderAuthUi();
      this.showToast(this.authError);
    }
  }

  async handleSignOut() {
    if (this.authBusy || !this.user) return;
    this.authError = '';
    this.authBusy = true;
    this.renderAuthUi();
    try {
      await signOutUser();
      this.showToast('Signed out');
    } catch (err) {
      this.authBusy = false;
      this.authError = getFriendlyFirebaseMessage(err, 'Could not sign out.');
      this.renderAuthUi();
      this.showToast(this.authError);
    }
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
    if (this.user && this.cloudReady) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries));
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  clearLocalGuestStorage() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  async persistCloudEntries(prevEntries, nextEntries) {
    if (!this.user || !this.cloudReady) return;
    try {
      await saveBagEntriesToFirestore(this.user.uid, prevEntries, nextEntries);
    } catch (err) {
      this.authError = getFriendlyFirebaseMessage(err, 'Could not sync bag changes.');
      this.entries = prevEntries;
      this.updateCounts();
      if (this.dialog?.open) {
        this.render();
      }
      this.renderAuthUi();
      this.emitChange();
      this.showToast(this.authError);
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
    const prevEntries = this.entries.map((e) => ({ ...e }));
    const nextEntries = addItemsToBagEntries(this.entries, items, this.variantMap);
    this.entries = nextEntries;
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
    void this.persistCloudEntries(prevEntries, nextEntries);
    return this.entries;
  }

  setQuantity(variantId, delta) {
    const prevEntries = this.entries.map((e) => ({ ...e }));
    const nextEntries = updateBagEntryQuantity(this.entries, variantId, delta);
    this.entries = nextEntries;
    this.save();
    this.updateCounts();
    this.render();
    this.emitChange();
    void this.persistCloudEntries(prevEntries, nextEntries);
  }

  remove(variantId) {
    const prevEntries = this.entries.map((e) => ({ ...e }));
    const nextEntries = this.entries.filter((entry) => entry.id !== variantId);
    this.entries = nextEntries;
    this.save();
    this.updateCounts();
    this.render();
    this.emitChange();
    void this.persistCloudEntries(prevEntries, nextEntries);
  }

  clear() {
    if (this.entries.length === 0) return;
    const prevEntries = this.entries.map((e) => ({ ...e }));
    const nextEntries = [];
    this.entries = nextEntries;
    this.save();
    this.updateCounts();
    this.render();
    this.emitChange();
    this.showToast('Styling bag cleared');
    void this.persistCloudEntries(prevEntries, nextEntries);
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
    this.renderAuthUi();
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
    this.authBtn?.addEventListener('click', () => {
      if (this.user) {
        this.open();
      } else {
        void this.handleSignIn();
      }
    });
    this.bagAuthBtn?.addEventListener('click', () => {
      if (this.user) {
        void this.handleSignOut();
      } else {
        void this.handleSignIn();
      }
    });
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
