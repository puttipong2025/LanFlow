# Delegate rubber approval within assigned branches

Accepted 2026-11-30. Rubber approval is a separately enabled capability on an active Admin account, limited to its assigned active branches. Granting all system-manager capabilities or enabling approval for every Admin would give broader authority than the delegated work requires. Super Admin and System Manager retain their existing approval scope; Super Admin and System Manager can grant or revoke the standalone capability on an ordinary active Admin.

Approval reads, counts, direct decisions, queue admission and background execution enforce the same capability and branch boundary. The worker rechecks current permissions after admission, so revocation pauses accepted work. The existing approval calculation, self-approval behavior, snapshots, locking and replay contracts remain in effect. Rubber price and policy settings retain their existing authorization.

An Admin with system-manager access is displayed as **System Manager** without introducing another stored role. **Super Admin** remains the role label. A Super Admin may change only its own account display name through a name-only operation with an atomic audit entry; Admin and System Manager cannot use this operation. Renaming does not change credentials, role or branch assignments.

Implementation: `src/lib/permissions.ts`, `src/components/admin/PermissionStateControls.tsx`, `src/components/admin/SuperAdminNameForm.tsx`, and migration `20261130010000_scoped_rubber_approvers_and_self_name.sql`. This extends [ADR 0049](0049-restrict-elevated-account-capabilities-to-admin.md) with another Admin-only capability.
