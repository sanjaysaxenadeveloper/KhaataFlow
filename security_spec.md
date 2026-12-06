# KhaataFlow Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: All unspecified paths under `/databases/{database}/documents` are denied for read and write.
2. **Strict Ownership & Verified Email**: Only an authenticated user with `request.auth.token.email_verified == true` and `request.auth.uid == userId` may read, create, update, or delete `/users/{userId}` or `/users/{userId}/private/info`.
3. **PII Isolation (Split Collection)**: Email and phone numbers are stored exclusively in `/users/{userId}/private/info`, never in `/users/{userId}`. Neither document allows blanket `isSignedIn()` reads or collection `list` scraping.
4. **Master Gate**: Accessing `/users/{userId}/private/{docId}` requires `docId == 'info'` and verifying the parent `/users/{userId}` exists (or `existsAfter` during atomic signup batch creation) and belongs to `request.auth.uid`.
5. **Anti-Update-Gap & Strict Keys**: Both `create` and `update` execute `isValidUserShopProfile(incoming())` / `isValidUserPrivateInfo(incoming())` enforcing required/allowed keys (`hasAll` + `hasOnly`), string `.size()` bounds, regex patterns, immutable `ownerId` and `createdAt`, and server timestamps (`request.time`).
6. **No Self-Assigned Roles**: No `role` or `isAdmin` field is accepted on user documents; unknown keys are rejected.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read**: `GET /users/uid_alice` with `auth = null`.
2. **Cross-User Profile Read**: `GET /users/uid_alice` signed in as `uid_bob`.
3. **Cross-User PII Read**: `GET /users/uid_alice/private/info` signed in as `uid_bob`.
4. **Unverified Email Write**: `CREATE /users/uid_alice` with `email_verified = false`.
5. **Identity Spoofing on Create**: `CREATE /users/uid_alice` with `{ ownerId: "uid_bob", ... }` while signed in as `uid_alice`.
6. **Shadow / Ghost Field Injection (Privilege Escalation)**: `CREATE /users/uid_alice` including extra key `isAdmin: true` or `role: "admin"`.
7. **Resource Poisoning (Oversized String)**: `CREATE /users/uid_alice` with `shopName` of 500 characters (`> 80`).
8. **Invalid GST State Code**: `CREATE /users/uid_alice` with `stateCode: "MH"` (fails `^[0-9]{2}$`).
9. **Client-Spoofed Timestamp**: `CREATE /users/uid_alice` with `createdAt` set to a client-chosen past timestamp instead of `request.time`.
10. **Immutable Field Tampering on Update**: `UPDATE /users/uid_alice` changing `createdAt` or `ownerId`.
11. **Value Poisoning on Update**: `UPDATE /users/uid_alice` setting `shopName: 12345` or `language: "fr"`.
12. **Orphaned Private Info / Wrong Doc ID**: `CREATE /users/uid_alice/private/other` or creating `/users/uid_alice/private/info` without parent `/users/uid_alice` existing in the batch.
