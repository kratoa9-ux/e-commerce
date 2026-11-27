import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  collection,
  query,
  where,
  getDoc,
  getDocs,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  normalizeProfileFields,
  normalizeBagItemPayload,
  sanitizeBagEntries,
} from './runway-math.js';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  const serialized = JSON.stringify(errInfo);
  console.error('Firestore Error: ', serialized);
  throw new Error(serialized);
}

export function getFriendlyFirebaseMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes('Quota exceeded')) {
    return 'Cloud storage limit reached today. Changes stay saved on this device.';
  }
  if (raw.includes('Missing or insufficient permissions')) {
    return 'Sign in with a verified Google account to sync your bag.';
  }
  if (raw.includes('offline') || raw.includes('unavailable')) {
    return 'Currently offline. Could not reach cloud styling bag.';
  }
  return fallback;
}

export function subscribeToAuth(callback: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle(): Promise<User | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error: unknown) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return null;
    }
    throw error;
  }
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function ensureUserProfile(user: User): Promise<void> {
  const profilePath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const fields: { uid: string; email: string; displayName: string; photoURL?: string } =
    normalizeProfileFields({
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
    });

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(userRef, {
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, profilePath);
    }
    return;
  }

  const updatePayload: Record<string, unknown> = {
    email: fields.email,
    displayName: fields.displayName,
    updatedAt: serverTimestamp(),
  };
  if (fields.photoURL) {
    updatePayload.photoURL = fields.photoURL;
  }

  try {
    await updateDoc(userRef, updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, profilePath);
  }
}

export interface BagEntry {
  id: number;
  quantity: number;
}

export function subscribeToBagItems(
  uid: string,
  onItems: (entries: BagEntry[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const bagPath = `users/${uid}/bagItems`;
  const q = query(collection(db, 'users', uid, 'bagItems'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const rawEntries: BagEntry[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (
          typeof data?.variantId === 'number' &&
          Number.isSafeInteger(data.variantId) &&
          typeof data?.quantity === 'number' &&
          Number.isSafeInteger(data.quantity)
        ) {
          rawEntries.push({ id: data.variantId, quantity: data.quantity });
        }
      });
      onItems(sanitizeBagEntries(rawEntries));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, bagPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function syncGuestBagToFirestore(
  uid: string,
  guestEntries: BagEntry[]
): Promise<BagEntry[]> {
  const bagPath = `users/${uid}/bagItems`;
  const q = query(collection(db, 'users', uid, 'bagItems'), where('userId', '==', uid));
  let snapshot;
  try {
    snapshot = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, bagPath);
  }

  const existingById = new Map<number, number>();
  snapshot.forEach((docSnap) => {
    const data = docSnap.data();
    if (Number.isSafeInteger(data?.variantId) && Number.isSafeInteger(data?.quantity)) {
      existingById.set(data.variantId, data.quantity);
    }
  });

  const cleanGuest = sanitizeBagEntries(guestEntries);
  if (cleanGuest.length > 0) {
    const batch = writeBatch(db);
    let writes = 0;

    for (const entry of cleanGuest) {
      const existingQty = existingById.get(entry.id);
      const itemRef = doc(db, 'users', uid, 'bagItems', String(entry.id));
      if (existingQty === undefined) {
        if (existingById.size + writes >= 50) break;
        const payload = normalizeBagItemPayload({
          userId: uid,
          variantId: entry.id,
          quantity: entry.quantity,
        });
        batch.set(itemRef, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        existingById.set(entry.id, payload.quantity);
        writes++;
      } else if (entry.quantity > existingQty) {
        const nextQty = Math.min(20, entry.quantity);
        batch.update(itemRef, {
          quantity: nextQty,
          updatedAt: serverTimestamp(),
        });
        existingById.set(entry.id, nextQty);
        writes++;
      }
    }

    if (writes > 0) {
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, bagPath);
      }
    }
  }

  return sanitizeBagEntries(
    Array.from(existingById.entries()).map(([id, quantity]) => ({ id, quantity }))
  );
}

export async function saveBagEntriesToFirestore(
  uid: string,
  prevEntries: BagEntry[],
  nextEntries: BagEntry[]
): Promise<void> {
  const bagPath = `users/${uid}/bagItems`;
  const prevMap = new Map(prevEntries.map((e) => [e.id, e.quantity]));
  const nextMap = new Map(nextEntries.map((e) => [e.id, e.quantity]));
  const batch = writeBatch(db);
  let hasChanges = false;

  for (const [id, quantity] of nextMap) {
    const prevQty = prevMap.get(id);
    const itemRef = doc(db, 'users', uid, 'bagItems', String(id));
    if (prevQty === undefined) {
      const payload = normalizeBagItemPayload({ userId: uid, variantId: id, quantity });
      batch.set(itemRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      hasChanges = true;
    } else if (prevQty !== quantity) {
      const payload = normalizeBagItemPayload({ userId: uid, variantId: id, quantity });
      batch.update(itemRef, {
        quantity: payload.quantity,
        updatedAt: serverTimestamp(),
      });
      hasChanges = true;
    }
  }

  for (const [id] of prevMap) {
    if (!nextMap.has(id)) {
      const itemRef = doc(db, 'users', uid, 'bagItems', String(id));
      batch.delete(itemRef);
      hasChanges = true;
    }
  }

  if (!hasChanges) return;

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, bagPath);
  }
}

export async function deleteSingleBagItem(uid: string, variantId: number): Promise<void> {
  const itemPath = `users/${uid}/bagItems/${variantId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'bagItems', String(variantId)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, itemPath);
  }
}
