# Security Specification: Hamkor Multi-Center Platform

## Data Invariants
1. **Strict Center Isolation**: Every center-scoped record (`teachers`, `groups`, `students`, `attendance`, `grades`, `journal_entries`, `tests`, `test_answer_keys`, `test_submissions`, `auditLog`) carries a valid `centerId` matching an existing `/centers/{centerId}` document. Users in Center A can never read or mutate Center B documents.
2. **Server-Enforced RBAC**: Roles (`super_admin`, `admin`, `teacher`, `student`) live exclusively in `/users/{uid}`. Users can never elevate their own `role`, reassign their `centerId`, or activate/deactivate themselves. Only `super_admin` can create, update, archive, or delete `/centers/{centerId}`.
3. **Bootstrapped & TOTP-Verified Super Admin**: The runtime super admin fallback requires `request.auth.token.email_verified == true`. Super admin actions are restricted to `/super` and TOTP MFA on Firebase Auth.
4. **PII Isolation**: Student and teacher emails and phone numbers are never readable by other students or teachers from unrelated groups.
5. **Protected Test Answer Keys**: `/test_answer_keys/{testId}` is **never** readable (`get` or `list`) by students at any time—before OR after test submission. Grading and wrong-question feedback calculation execute strictly on the server via Cloud Functions (`submitAndGradeTest`, `gradeWrittenSubmission`).
6. **Server-Graded Single-Attempt Submissions**: Direct client `create` on `/test_submissions` by students is denied; submissions are written server-side after scoring against `test_answer_keys`, enforcing `${studentUid}_${testId}` single attempt.
7. **Immutable Audit Trail & Server-Only Lockouts**: `/auditLog/{logId}` is append-only (`update` and `delete` denied for all clients) and `/login_lockouts/{emailHash}` denies all client reads and writes.
8. **Soft Delete & Schema Integrity**: Every write passes `isValid[Entity]()` checking required fields, `hasOnly()` key allowlists, string length bounds, ID regexes, archival fields (`archived`, `deletedAt`, `deletedBy`), and `request.time` timestamp integrity.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Privilege Escalation**: Student updates `/users/{studentUid}` with `{ "role": "admin" }`.
2. **Cross-Center Read**: Admin of Center A calls `get` or `list` on `/students` where `centerId == "center_b"`.
3. **Answer Key Leak (Even After Submission)**: Student calls `get` on `/test_answer_keys/{testId}` even if `/test_submissions/{uid}_{testId}` already exists.
4. **Answer Key List Scraping**: Student queries `list` on `/test_answer_keys`.
5. **Client Submission Forgery**: Student attempts direct client `create` on `/test_submissions/{uid}_{testId}` with forged `totalScore: 100`.
6. **Student Score Tampering**: Student attempts `update` on `/test_submissions/{uid}_{testId}` to change `totalScore` to `100`.
7. **Shadow Ghost Field Injection**: Teacher creates a test with `{ ..., "isVerified": true, "secretBypass": 1 }`.
8. **Teacher Cross-Group Access**: Teacher A attempts to archive or write `/attendance` or `/grades` belonging to Teacher B (`teacherId != request.auth.uid`).
9. **Center Mutation by Non-Super-Admin**: Center Admin attempts `update` or `delete` on `/centers/{centerId}` to archive or change active status.
10. **Email Spoofing**: Unverified user (`email_verified: false`) claims super admin email to create a center.
11. **Admin Role Escalation**: Center Admin attempts to create a `super_admin` or `admin` user in `/users/{uid}`.
12. **Audit Log & Lockout Tampering**: User attempts `update`/`delete` on `/auditLog/{logId}` or `read`/`write` on `/login_lockouts/{emailHash}`.
