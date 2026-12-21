# Connecting another system to Apli.ai

For SPPU's ERP, student information system or any other system that needs to read from or write to Apli.ai. The complete list of endpoints, with who may call each, is in [REFERENCE.md](REFERENCE.md) and, for tools, [openapi.json](openapi.json). Both are generated from the code with `npm run docs:api`, so they match the running version.

## 1. The basics

- **Base address:** `https://<your Apli.ai address>/api`. Every path below starts there.
- **Format:** JSON in and out (`Content-Type: application/json`), except file uploads (`multipart/form-data`, field `file`) and downloads (`.xlsx`).
- **Times** are ISO 8601 in UTC, for example `2027-01-15T09:30:00.000Z`.
- **Scope:** every call sees only the signing-in account's own university (and, for a college login, its own college). There is no way to read another institution's data.

## 2. Signing in

Apli.ai uses a signed, HTTP-only session cookie (`campus.sid`). A system signs in once with an account made for it, keeps the cookie, and sends it with every call.

1. Ask the platform team (or your university admin) for an account for the system, with only the role it needs: for example a university login with the **Auditor** role for reading reports, or a role that can add students for roster sync. Do not reuse a person's account.
2. Sign in:

```http
POST /api/auth/login
Content-Type: application/json

{ "email": "erp-sync@your-university.example", "password": "…" }
```

The answer is the session (`{ user, tenant, modules }`) and a `Set-Cookie: campus.sid=…` header. Send that cookie on every later call:

```http
GET /api/mis/readiness
Cookie: campus.sid=…
```

3. Sessions end after a period without use, or at `POST /api/auth/logout`. On a `401`, sign in again and repeat the call once.

**Two-factor sign-in.** If the account has two-factor on, `POST /api/auth/login` answers `{ "twoFactor": true }` instead, and `POST /api/auth/login/code` with `{ "code": "123456" }` completes it. Leave two-factor off for a system account, keep its password in your secrets store, and restrict who can sign in with it.

**Limits.** Ten failed sign-ins in 15 minutes from one address are refused for a while. Public lookups are limited to about 60 a minute.

## 3. Errors

Every error has the same shape and a matching HTTP status:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Enter a valid email address.", "details": { } } }
```

| Status | Means |
|---|---|
| 400 | The request is not valid; `message` says what to fix, `details` lists the fields |
| 401 | Not signed in, or the session has ended |
| 403 | Signed in, but the account's role does not allow it (`message` names the permission) |
| 404 | Not found, or not in this institution |
| 409 | Conflicts with what is there (for example a duplicate) |
| 429 | Too many requests; wait and retry |

## 4. What an ERP usually needs

### Read: colleges, batches and students

| Call | Returns |
|---|---|
| `GET /api/admin/colleges` | The university's colleges and departments |
| `GET /api/admin/colleges/:id/batches` | A college's batches |
| `GET /api/admin/batches/:id` | One batch, with its students |
| `GET /api/admin/students?q=&page=1&pageSize=100` | Students, 100 to a page, searchable by name or email |
| `GET /api/admin/students/:id` | One student: education, verification, applications, work |

### Write: add students from the ERP

```http
POST /api/admin/colleges/:collegeId/students?dryRun=1
Content-Type: application/json

{ "students": [
  { "fullName": "Demo Student", "email": "student@demo-college.example", "phone": "+91 90000 00000",
    "batch": "B.Sc. 2027", "course": "B.Sc.", "graduationYear": "2027", "prn": "…", "cgpa": "8.2" }
] }
```

- `fullName`, `email` and `phone` are required; every other column in the template is optional. `GET /api/admin/colleges/:id/students/template` downloads the spreadsheet that shows every column and its allowed values. Values are sent as text.
- Up to 500 rows a call. A batch named in a row that does not exist yet is created.
- **Always send `?dryRun=1` first.** It checks every row and reports what would happen, and changes nothing. Send the same rows without it to add them.
- **Adding students invites them by email**, so do not test against a live institution with real addresses.
- A spreadsheet or CSV can be sent instead, as `multipart/form-data` with the field `file`.

### Read: outcomes and reports

| Call | Returns |
|---|---|
| `GET /api/reports/tenant?year=2026` | Placement report in NIRF/NAAC terms: pool, placed, median pay, recruiters, internships |
| `GET /api/reports/tenant.xlsx?year=2026` | The same, as a spreadsheet |
| `GET /api/mis/readiness?collegeId=&batchId=` | Measured readiness by college, department and batch (counts and averages) |
| `GET /api/mis/readiness.xlsx` | The same, as a spreadsheet |
| `GET /api/mis/targets` | The outcome targets and where the university stands |
| `GET /api/admin/offers?page=1&pageSize=100` | Offers made to the university's students |

### Check a certificate (no sign-in)

```http
GET /api/proof/certificates/:code
```

Answers `{ "certificate": { … } }` for a real certificate (who, what, when, issued by), or `{ "certificate": null }`. Anyone may call this, so an ERP or an employer can check a certificate code a student gives them.

## 5. Not available yet

- **Keys for systems.** Today a system signs in like a person, with a session. If SPPU's systems need long-lived API keys or OAuth client credentials instead, that is a small addition to plan before go-live.
- **Calls from Apli.ai to SPPU (webhooks).** Apli.ai does not yet notify other systems when something changes; read on a schedule instead, for example nightly.
- **SPPU Student Profile System single sign-on, ABC and DigiLocker.** These wait on SPPU's and the national systems' own APIs.

## 6. Keeping these documents current

Run `npm run docs:api` in `server/` after changing routes. It rewrites REFERENCE.md and openapi.json from the code. This guide is written by hand: update it when an endpoint it names changes.
