# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Granular RBAC & Super Admin Control**:
   - Super Admins (`hridoy.az789@gmail.com` and `bunonghar17@gmail.com` with `email_verified == true`) always retain full access and cannot be suspended, downgraded, or deleted by any other user.
   - Workspace team users are stored in `/team_users/{emailId}` (keyed by normalized lowercase email). Only active users (`status == 'Active'`) with verified emails (`email_verified == true`) can access collections corresponding to their explicit boolean flags in `permissions` (or `role == 'admin'`).
   - Non-privileged users can read ONLY their own `/team_users/{emailId}` record and update only `['uid', 'lastLoginAt']` — they cannot escalate `role`, `status`, or `permissions`.
2. **Immutable Financial & Audit History**: Documents in `spending_history` and `activity_logs` cannot be updated or deleted once created (`allow update, delete: if false`).
3. **Scoped Token-Gated Client Snapshots**: `shared_snapshots/{shareToken}` forbids `list` queries for non-team users, and restricts `get` to tokens >= 24 characters where `isActive == true` and `(expiresAt == null || expiresAt > request.time)`. Snapshot payloads never contain client PII (email, phone, notes) or internal admin-only `outstandingBalance`.
4. **Input Validation & Bounds**: All IDs match `^[a-zA-Z0-9_-]+$` (`size <= 128`) or `isValidEmailId` for `team_users`, all string fields have strict `size()` limits, `permissions` maps enforce exact 9-key boolean schema, and updates enforce `affectedKeys().hasOnly(...)` + `isValid[Entity]`.

5. **Timestamped Dollar Purchase Ledger & Client Selling Rates**: Only users with `manageAdAccounts` or `manageCampaigns` can create, update, or delete `/dollar_purchases/{purchaseId}` entries, enforcing positive `usdAmount`, positive `buyingRateBdt`, and `^[0-9]{4}-[0-9]{2}$` `monthKey`. Client selling rates (`sellingRateBdt`) are non-negative numbers and `mergedPageIds` arrays are bounded to max 20 items.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated `list` on `/team_users` or `/ad_accounts` -> DENIED.
2. Unauthenticated `list` on `/shared_snapshots` -> DENIED.
3. Unauthenticated `get` on `/shared_snapshots/{shortToken}` (< 24 chars) -> DENIED.
4. Unauthenticated `get` on `/shared_snapshots/{revokedToken}` where `isActive == false` -> DENIED.
5. Unauthenticated `get` on `/shared_snapshots/{expiredToken}` where `expiresAt < request.time` -> DENIED.
6. Standard team user attempting to self-escalate `permissions.manageUsers: true` or `role: 'admin'` on `/team_users/{ownEmail}` -> DENIED (`affectedKeys().hasOnly(['uid', 'lastLoginAt'])`).
7. Non-verified-email token (`email_verified: false`) attempting any read/write -> DENIED.
8. Suspended team user (`status == 'Suspended'`) attempting to read/write `/ad_accounts` or `/campaigns` -> DENIED.
9. Viewer user (`manageAdAccounts: false`) attempting to update spending limits on `/ad_accounts/{id}` -> DENIED.
10. Delegated `manageUsers` admin attempting to delete or suspend Super Admins (`hridoy.az789@gmail.com`, `bunonghar17@gmail.com`) -> DENIED.
11. Admin shadow write on `/team_users/{emailId}` with extra unknown permission key `permissions.superRoot: true` -> DENIED (`isValidPermissionsMap`).
12. Admin attempting `delete` or `update` on `/spending_history/{id}` or `/activity_logs/{id}` -> DENIED.
13. Viewer user attempting to create or mutate `/dollar_purchases/{id}` or write zero/negative `usdAmount` or `buyingRateBdt` -> DENIED.
14. User attempting to inject > 20 items into `mergedPageIds` on `/clients/{id}` or `/shared_links/{id}` -> DENIED.
