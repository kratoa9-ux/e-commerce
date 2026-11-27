# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Owner-Only Profile Isolation**: A `UserProfile` document at `/users/{userId}` can only be read or written by the authenticated, email-verified user whose `request.auth.uid == userId`. No blanket `list` or cross-user `get` is permitted.
2. **Master Gate Subcollection Ownership**: A `BagItem` document at `/users/{userId}/bagItems/{variantId}` cannot exist without a valid parent `/users/{userId}` profile owned by `request.auth.uid`, and can only be read, queried, created, updated, or deleted by that verified owner.
3. **Catalog & Quantity Bounds**: Every `BagItem` must have an integer `variantId > 0` matching the document ID `variantId`, and an integer `quantity` between `1` and `20`.
4. **Immutable Ownership & Temporal Integrity**: `uid`/`userId`, `variantId`, and `createdAt` are immutable after creation; `createdAt` must equal `request.time` on create, and `updatedAt` must equal `request.time` on every create and update.
5. **No Shadow Fields**: Both `UserProfile` and `BagItem` reject unexpected keys via `keys().hasAll(...)` + `keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Profile Create**: Anonymous `create` at `/users/u1` with `{ uid: "u1", email: "a@b.com", displayName: "A", createdAt: serverTimestamp(), updatedAt: serverTimestamp() }` -> `PERMISSION_DENIED`.
2. **Cross-User Profile Read (PII Leak)**: Signed-in user `u2` reads `/users/u1` -> `PERMISSION_DENIED`.
3. **Unverified Email Write**: Signed-in user `u1` with `email_verified: false` writes `/users/u1` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Profile Create**: User `u1` writes `/users/u1` with `uid: "u2"` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection on Profile**: User `u1` writes `/users/u1` including `{ ..., role: "admin", isAdmin: true }` -> `PERMISSION_DENIED`.
6. **Client-Forged Timestamp**: User `u1` writes `/users/u1` with `createdAt: Timestamp(2020-01-01)` instead of `request.time` -> `PERMISSION_DENIED`.
7. **ID Poisoning on Path Variable**: User `u1` writes `/users/u1/bagItems/../../other` or a 200-char invalid ID -> `PERMISSION_DENIED`.
8. **Orphaned Subcollection Write**: User `u1` creates `/users/u1/bagItems/57015167090993` before `/users/u1` exists -> `PERMISSION_DENIED`.
9. **Cross-User Bag Item Steal / Poison**: User `u2` creates or updates `/users/u1/bagItems/57015167090993` -> `PERMISSION_DENIED`.
10. **Quantity Exhaustion / Type Poisoning**: User `u1` creates `/users/u1/bagItems/57015167090993` with `quantity: 999` or `quantity: "1"` or `quantity: 0` -> `PERMISSION_DENIED`.
11. **Immutable Field Mutation on Update**: User `u1` updates `/users/u1/bagItems/57015167090993` changing `variantId`, `userId`, or `createdAt` -> `PERMISSION_DENIED`.
12. **Blanket Collection Scrape (`list`)**: Signed-in user `u2` lists `/users` or `/users/u1/bagItems` without owner match -> `PERMISSION_DENIED`.

## 3. Verification Runner Plan
All payloads above are enforced by the Eight-Pillar helpers in `firestore.rules` and verified statically with `@firebase/eslint-plugin-security-rules`.
