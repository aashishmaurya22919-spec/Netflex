# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. Global safety net denies every unspecified path (`match /{document=**} { allow read, write: if false; }`).
2. Only a verified bootstrapped administrator (`request.auth.token.email == 'mrbeastrich411@gmail.com' && request.auth.token.email_verified == true`) can write `/server_config/status`, and `updatedBy` must equal `request.auth.uid` while `updatedAt` must equal `request.time`.
3. Public read on `/server_config/status` is limited strictly to `get` on the exact document ID `status`, stores zero PII (no emails, phones, or user lists), and blocks `list` queries and all other IDs.
4. User profiles in `/users/{userId}` enforce strict PII isolation: `get` is limited to the document owner (`request.auth.uid == userId`) or verified admin; `list` is strictly restricted to verified admin (`isAdmin()`); normal users cannot read other users' profiles.
5. On `/users/{userId}` create, `uid` must match `request.auth.uid`, `role` cannot be self-elevated to `'admin'` by a non-admin, and both `createdAt` and `lastSeenAt` must equal `request.time`.
6. On `/users/{userId}` update by an owner, `uid`, `email`, `role`, and `createdAt` are immutable; only `displayName`, `photoURL`, `platform`, and `lastSeenAt` (`== request.time`) can change.
7. Every ID path segment (`configId`, `userId`, `docId`) passes `isValidId(id)` (`<= 128` chars matching `^[a-zA-Z0-9_-]+$`), and every string enforces explicit `.size()` caps synced with `firebase-blueprint.json`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated write to `/server_config/status` (`{ maintenance: true, ... }`) -> `PERMISSION_DENIED`.
2. Non-admin verified user writing `/server_config/status` -> `PERMISSION_DENIED`.
3. Spoofed admin email with `email_verified: false` attempting `/server_config/status` write -> `PERMISSION_DENIED`.
4. Admin writing `/server_config/status` with ghost field (`isOverride: true`) -> `PERMISSION_DENIED`.
5. Admin writing `/server_config/status` with forged `updatedAt` timestamp (`new Date(0)`) -> `PERMISSION_DENIED`.
6. Admin writing `/server_config/status` with oversized `message` (`401` chars > `400`) -> `PERMISSION_DENIED`.
7. Standard user attempting `list` query on `/users` -> `PERMISSION_DENIED`.
8. Standard user A attempting `get` on `/users/userB` (PII read) -> `PERMISSION_DENIED`.
9. Standard user creating `/users/userA` with self-assigned `role: "admin"` -> `PERMISSION_DENIED`.
10. Standard user creating `/users/userA` with `uid: "otherUser"` -> `PERMISSION_DENIED`.
11. Standard user updating `/users/userA` to mutate `role` from `"user"` to `"admin"` or change `createdAt` -> `PERMISSION_DENIED`.
12. Poisoned document ID (`129+` chars or `$invalid$`) on `/users/{userId}` -> `PERMISSION_DENIED`.
