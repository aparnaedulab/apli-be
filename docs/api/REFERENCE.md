# Apli.ai API reference

Generated from the code by `npm run docs:api`. 873 endpoints in 39 areas.
For how another system signs in and which endpoints matter to it, read [INTEGRATION.md](INTEGRATION.md).

Who: **Anyone** needs no sign-in; otherwise the account must be signed in, of the role shown, and its role must hold the permission shown. Every request is also limited to the account's own institution, college or company. A few permissions are checked inside the handler rather than on the route, so a route showing only a role may still need a permission.

## Areas

[admin](#admin) · [after-offer](#after-offer) · [audit](#audit) · [auth](#auth) · [campus](#campus) · [candidate](#candidate) · [catalogue](#catalogue) · [community](#community) · [company-access](#company-access) · [company-app](#company-app) · [company](#company) · [consent](#consent) · [feed](#feed) · [files](#files) · [grievances](#grievances) · [growth](#growth) · [health](#health) · [help](#help) · [helpdesk](#helpdesk) · [insights](#insights) · [internships](#internships) · [locale](#locale) · [mail](#mail) · [mis](#mis) · [mock-interviews](#mock-interviews) · [network](#network) · [notices](#notices) · [notifications](#notifications) · [opportunities](#opportunities) · [ops](#ops) · [platform](#platform) · [practice](#practice) · [proof](#proof) · [public](#public) · [reports](#reports) · [showcase](#showcase) · [student-app](#student-app) · [tracker](#tracker) · [trust](#trust)

## admin

| Method | Path | Who |
|---|---|---|
| GET | `/api/admin/access` | ADMIN · needs login:manage |
| PATCH | `/api/admin/access/:scope/:membershipId` | ADMIN · needs login:manage |
| POST | `/api/admin/access/bulk` | ADMIN |
| GET | `/api/admin/access/bulk/template` | ADMIN · needs login:manage |
| POST | `/api/admin/access/invites` | ADMIN |
| DELETE | `/api/admin/access/invites/:id` | ADMIN |
| GET | `/api/admin/audit` | ADMIN · needs audit:read |
| GET | `/api/admin/batches` | ADMIN · needs batch:read |
| POST | `/api/admin/batches` | ADMIN · needs batch:write |
| GET | `/api/admin/batches/:id` | ADMIN · needs batch:read |
| POST | `/api/admin/batches/:id/students` | ADMIN · needs student:write |
| GET | `/api/admin/batches/:id/students/template` | ADMIN · needs student:write |
| GET | `/api/admin/college-types` | ADMIN · needs college:read |
| POST | `/api/admin/college-types` | ADMIN · needs settings:write |
| DELETE | `/api/admin/college-types/:id` | ADMIN · needs settings:write |
| PATCH | `/api/admin/college-types/:id` | ADMIN · needs settings:write |
| GET | `/api/admin/colleges` | ADMIN · needs college:read |
| POST | `/api/admin/colleges` | ADMIN · needs college:write |
| GET | `/api/admin/colleges/:id` | ADMIN · needs college:read |
| PATCH | `/api/admin/colleges/:id` | ADMIN · needs college:write |
| GET | `/api/admin/colleges/:id/batches` | ADMIN · needs batch:read |
| POST | `/api/admin/colleges/:id/batches` | ADMIN · needs batch:write |
| POST | `/api/admin/colleges/:id/batches/:batchId/students` | ADMIN · needs student:write |
| POST | `/api/admin/colleges/:id/invites` | ADMIN · needs login:manage |
| DELETE | `/api/admin/colleges/:id/invites/:inviteId` | ADMIN · needs login:manage |
| POST | `/api/admin/colleges/:id/students` | ADMIN · needs student:write |
| GET | `/api/admin/colleges/:id/students/template` | ADMIN · needs student:write |
| PATCH | `/api/admin/colleges/:id/verify` | ADMIN · needs college:write |
| POST | `/api/admin/colleges/bulk` | ADMIN · needs college:write |
| POST | `/api/admin/colleges/bulk/file` | ADMIN · needs college:write |
| GET | `/api/admin/colleges/bulk/template` | ADMIN · needs college:write |
| GET | `/api/admin/companies` | ADMIN · needs company:read |
| POST | `/api/admin/companies` | ADMIN · needs company:write |
| GET | `/api/admin/companies/:id` | ADMIN · needs company:read |
| PATCH | `/api/admin/companies/:id` | ADMIN · needs company:write |
| POST | `/api/admin/companies/:id/decision` | ADMIN · needs company:verify |
| POST | `/api/admin/companies/:id/invites` | ADMIN · needs login:manage |
| DELETE | `/api/admin/companies/:id/invites/:inviteId` | ADMIN · needs login:manage |
| POST | `/api/admin/companies/:id/registration-change` | ADMIN · needs company:verify |
| DELETE | `/api/admin/companies/registration-rules` | ADMIN · needs settings:write |
| GET | `/api/admin/companies/registration-rules` | ADMIN · needs company:read |
| PUT | `/api/admin/companies/registration-rules` | ADMIN · needs settings:write |
| GET | `/api/admin/courses` | ADMIN · needs college:read |
| POST | `/api/admin/courses` | ADMIN · needs settings:write |
| DELETE | `/api/admin/courses/:id` | ADMIN · needs settings:write |
| PATCH | `/api/admin/courses/:id` | ADMIN · needs settings:write |
| POST | `/api/admin/courses/:id/branches` | ADMIN · needs settings:write |
| PATCH | `/api/admin/courses/branches/:id` | ADMIN · needs settings:write |
| GET | `/api/admin/dashboard` | ADMIN · needs report:read |
| GET | `/api/admin/departments` | ADMIN · needs college:read |
| POST | `/api/admin/departments/:id/enter` | ADMIN · needs college:read |
| DELETE | `/api/admin/email/events` | ADMIN · needs settings:write |
| GET | `/api/admin/email/events` | ADMIN · needs settings:write |
| PUT | `/api/admin/email/events` | ADMIN · needs settings:write |
| GET | `/api/admin/industries` | ADMIN · needs company:read |
| POST | `/api/admin/industries` | ADMIN · needs settings:write |
| DELETE | `/api/admin/industries/:id` | ADMIN · needs settings:write |
| PATCH | `/api/admin/industries/:id` | ADMIN · needs settings:write |
| POST | `/api/admin/industries/resolve` | ADMIN · needs settings:write |
| GET | `/api/admin/institution-rules` | ADMIN · needs college:read |
| PUT | `/api/admin/institution-rules` | ADMIN · needs settings:write |
| GET | `/api/admin/interview-questions` | ADMIN · needs college:read |
| PUT | `/api/admin/interview-questions` | ADMIN · needs college:write |
| GET | `/api/admin/interviews` | ADMIN · needs student:read |
| GET | `/api/admin/invites` | ADMIN · needs login:manage |
| DELETE | `/api/admin/invites/:id` | ADMIN · needs login:manage |
| GET | `/api/admin/learn` | ADMIN · needs mocktest:write |
| POST | `/api/admin/learn` | ADMIN · needs mocktest:write |
| DELETE | `/api/admin/learn/:id` | ADMIN · needs mocktest:write |
| GET | `/api/admin/learn/:id` | ADMIN · needs mocktest:write |
| PUT | `/api/admin/learn/:id` | ADMIN · needs mocktest:write |
| POST | `/api/admin/learn/:id/activate` | ADMIN · needs mocktest:publish |
| POST | `/api/admin/learn/:id/deactivate` | ADMIN · needs mocktest:publish |
| POST | `/api/admin/learn/:id/lessons` | ADMIN · needs mocktest:write |
| DELETE | `/api/admin/learn/:id/lessons/:lessonId` | ADMIN · needs mocktest:write |
| PUT | `/api/admin/learn/:id/lessons/:lessonId` | ADMIN · needs mocktest:write |
| POST | `/api/admin/learn/:id/lessons/:lessonId/move` | ADMIN · needs mocktest:write |
| POST | `/api/admin/learn/:id/lessons/:lessonId/questions` | ADMIN · needs mocktest:write |
| DELETE | `/api/admin/learn/:id/lessons/:lessonId/questions/:questionId` | ADMIN · needs mocktest:write |
| PUT | `/api/admin/learn/:id/lessons/:lessonId/questions/:questionId` | ADMIN · needs mocktest:write |
| POST | `/api/admin/learn/:id/submit` | ADMIN · needs mocktest:write |
| POST | `/api/admin/learn/:id/withdraw` | ADMIN · needs mocktest:write |
| GET | `/api/admin/learn/options` | ADMIN · needs mocktest:write |
| GET | `/api/admin/live-sessions` | ADMIN · needs student:read |
| POST | `/api/admin/live-sessions` | ADMIN · needs student:write |
| GET | `/api/admin/live-sessions/:id/call` | ADMIN · needs student:read |
| POST | `/api/admin/live-sessions/:id/cancel` | ADMIN · needs student:write |
| POST | `/api/admin/live-sessions/:id/join` | ADMIN · needs student:write |
| POST | `/api/admin/live-sessions/visits/:visitId` | ADMIN |
| GET | `/api/admin/mail-out` | ADMIN · needs mail:send |
| POST | `/api/admin/mail-out` | ADMIN · needs mail:send |
| GET | `/api/admin/mail-out/:id` | ADMIN · needs mail:send |
| POST | `/api/admin/mail-out/preview` | ADMIN · needs mail:send |
| GET | `/api/admin/mapping` | ADMIN · needs college:read |
| GET | `/api/admin/mapping/colleges/:id/programs` | ADMIN · needs college:read |
| PUT | `/api/admin/mapping/colleges/:id/programs` | ADMIN · needs college:write |
| GET | `/api/admin/mapping/colleges/:id/students` | ADMIN · needs student:read |
| GET | `/api/admin/mapping/offered` | ADMIN · needs college:read |
| PUT | `/api/admin/mapping/offered` | ADMIN · needs college:write |
| POST | `/api/admin/mapping/programs/:id/students` | ADMIN · needs student:write |
| POST | `/api/admin/mapping/students` | ADMIN · needs student:write |
| GET | `/api/admin/mapping/students/template` | ADMIN · needs student:write |
| GET | `/api/admin/mapping/summary` | ADMIN · needs college:read |
| POST | `/api/admin/mapping/unmap` | ADMIN · needs student:write |
| GET | `/api/admin/mapping/unplaced` | ADMIN · needs student:read |
| GET | `/api/admin/meta` | ADMIN |
| GET | `/api/admin/mock-tests` | ADMIN · needs mocktest:write |
| POST | `/api/admin/mock-tests` | ADMIN · needs mocktest:write |
| DELETE | `/api/admin/mock-tests/:id` | ADMIN · needs mocktest:write |
| GET | `/api/admin/mock-tests/:id` | ADMIN · needs mocktest:write |
| PUT | `/api/admin/mock-tests/:id` | ADMIN · needs mocktest:write |
| POST | `/api/admin/mock-tests/:id/activate` | ADMIN · needs mocktest:publish |
| POST | `/api/admin/mock-tests/:id/deactivate` | ADMIN · needs mocktest:publish |
| POST | `/api/admin/mock-tests/:id/questions` | ADMIN · needs mocktest:write |
| DELETE | `/api/admin/mock-tests/:id/questions/:questionId` | ADMIN · needs mocktest:write |
| PUT | `/api/admin/mock-tests/:id/questions/:questionId` | ADMIN · needs mocktest:write |
| POST | `/api/admin/mock-tests/:id/questions/from-bank` | ADMIN · needs mocktest:write |
| GET | `/api/admin/mock-tests/:id/report` | ADMIN · needs mocktest:write |
| POST | `/api/admin/mock-tests/:id/submit` | ADMIN · needs mocktest:write |
| POST | `/api/admin/mock-tests/:id/withdraw` | ADMIN · needs mocktest:write |
| GET | `/api/admin/mock-tests/options` | ADMIN · needs mocktest:write |
| GET | `/api/admin/offers` | ADMIN · needs student:read |
| GET | `/api/admin/overview` | ADMIN · needs report:read |
| GET | `/api/admin/reference` | ADMIN · needs college:read |
| DELETE | `/api/admin/reference/:id` | ADMIN · needs settings:write |
| PATCH | `/api/admin/reference/:id` | ADMIN · needs settings:write |
| POST | `/api/admin/reference/:kind` | ADMIN · needs settings:write |
| GET | `/api/admin/roles` | Any signed-in account · needs role:manage |
| POST | `/api/admin/roles` | Any signed-in account · needs role:manage |
| DELETE | `/api/admin/roles/:id` | Any signed-in account · needs role:manage |
| PATCH | `/api/admin/roles/:id` | Any signed-in account · needs role:manage |
| GET | `/api/admin/roles/assignable` | Any signed-in account |
| GET | `/api/admin/simulations` | ADMIN · needs student:read |
| GET | `/api/admin/skills` | ADMIN · needs college:read |
| POST | `/api/admin/skills` | ADMIN · needs settings:write |
| DELETE | `/api/admin/skills/:id` | ADMIN · needs settings:write |
| PATCH | `/api/admin/skills/:id` | ADMIN · needs settings:write |
| GET | `/api/admin/stats` | ADMIN · needs report:read |
| GET | `/api/admin/student-intake` | ADMIN · needs college:read |
| PUT | `/api/admin/student-intake` | ADMIN · needs college:write |
| GET | `/api/admin/students` | ADMIN · needs student:read |
| GET | `/api/admin/students/:id` | ADMIN · needs student:read |
| GET | `/api/admin/users` | ADMIN · needs login:manage |
| PATCH | `/api/admin/users/:id` | ADMIN · needs account:suspend |
| GET | `/api/admin/work` | ADMIN · needs student:read |

## after-offer

| Method | Path | Who |
|---|---|---|
| GET | `/api/after-offer/college/companies` | CAMPUS · needs application:read |
| GET | `/api/after-offer/college/offers` | CAMPUS · needs application:read |
| POST | `/api/after-offer/college/offers/:id/note` | CAMPUS · needs application:advance |
| GET | `/api/after-offer/college/reliability` | CAMPUS · needs student:read |
| GET | `/api/after-offer/company/applications/:id` | COMPANY · needs application:read |
| POST | `/api/after-offer/company/applications/:id/joining` | COMPANY · needs offer:make |
| POST | `/api/after-offer/company/applications/:id/reliability` | COMPANY · needs application:advance |
| GET | `/api/after-offer/student/offers` | CANDIDATE |
| POST | `/api/after-offer/student/offers/:id` | CANDIDATE |
| GET | `/api/after-offer/student/ratings` | CANDIDATE |
| POST | `/api/after-offer/student/ratings/:id` | CANDIDATE |

## audit

| Method | Path | Who |
|---|---|---|
| GET | `/api/audit` | ADMIN · needs audit:read |
| GET | `/api/audit/export` | ADMIN · needs audit:read |

## auth

| Method | Path | Who |
|---|---|---|
| POST | `/api/auth/acting/leave` | Any signed-in account |
| GET | `/api/auth/invite/:token` | Anyone |
| POST | `/api/auth/invite/:token/accept` | Anyone |
| GET | `/api/auth/join/:code` | Anyone |
| POST | `/api/auth/join/:code/accept` | Anyone |
| POST | `/api/auth/login` | Anyone |
| POST | `/api/auth/login/code` | Anyone |
| POST | `/api/auth/logout` | Anyone |
| GET | `/api/auth/me` | Any signed-in account |
| POST | `/api/auth/register/company` | Anyone |
| GET | `/api/auth/register/options` | Anyone |
| GET | `/api/auth/two-factor` | Any signed-in account |
| POST | `/api/auth/two-factor/disable` | Any signed-in account |
| POST | `/api/auth/two-factor/enable` | Any signed-in account |
| POST | `/api/auth/two-factor/setup` | Any signed-in account |

## campus

| Method | Path | Who |
|---|---|---|
| GET | `/api/campus/batches` | CAMPUS · needs batch:read |
| POST | `/api/campus/batches` | CAMPUS · needs batch:write |
| GET | `/api/campus/batches/:id` | CAMPUS · needs student:read |
| POST | `/api/campus/batches/:id/freeze` | CAMPUS · needs student:verify |
| POST | `/api/campus/batches/:id/invites` | CAMPUS · needs student:invite |
| DELETE | `/api/campus/batches/:id/join-code` | CAMPUS · needs student:invite |
| POST | `/api/campus/batches/:id/join-code` | CAMPUS · needs student:invite |
| DELETE | `/api/campus/batches/:id/members/:membershipId` | CAMPUS · needs student:remove |
| POST | `/api/campus/batches/:id/students` | CAMPUS · needs student:write |
| GET | `/api/campus/batches/:id/students/template` | CAMPUS · needs student:write |
| POST | `/api/campus/batches/:id/unfreeze` | CAMPUS · needs student:verify |
| GET | `/api/campus/counselling` | CAMPUS · needs student:read |
| PATCH | `/api/campus/counselling/:id` | CAMPUS · needs student:write |
| GET | `/api/campus/drives` | CAMPUS · needs drive:read |
| POST | `/api/campus/drives` | CAMPUS · needs drive:write |
| POST | `/api/campus/drives/:id/close` | CAMPUS · needs drive:write |
| GET | `/api/campus/drives/:id/company-jobs` | CAMPUS · needs drive:read |
| GET | `/api/campus/drives/:id/eligibility` | CAMPUS · needs drive:read |
| POST | `/api/campus/drives/:id/invite` | CAMPUS · needs drive:write |
| POST | `/api/campus/drives/:id/jobs` | CAMPUS · needs drive:write |
| DELETE | `/api/campus/drives/:id/jobs/:jobId` | CAMPUS · needs drive:write |
| POST | `/api/campus/drives/:id/open` | CAMPUS · needs drive:write |
| GET | `/api/campus/drives/:id/registrations` | CAMPUS · needs student:read |
| POST | `/api/campus/drives/:id/schedule` | CAMPUS · needs drive:write |
| POST | `/api/campus/drives/:id/withdraw` | CAMPUS · needs drive:write |
| GET | `/api/campus/drives/companies` | CAMPUS · needs drive:read |
| DELETE | `/api/campus/invites/:inviteId` | CAMPUS · needs student:invite |
| GET | `/api/campus/live-sessions` | CAMPUS · needs drive:read |
| POST | `/api/campus/live-sessions` | CAMPUS · needs drive:write |
| GET | `/api/campus/live-sessions/:id/call` | CAMPUS · needs drive:read |
| POST | `/api/campus/live-sessions/:id/cancel` | CAMPUS · needs drive:write |
| POST | `/api/campus/live-sessions/:id/join` | CAMPUS · needs drive:write |
| POST | `/api/campus/live-sessions/visits/:visitId` | CAMPUS |
| GET | `/api/campus/mapping` | CAMPUS · needs batch:read |
| PUT | `/api/campus/mapping/programs` | CAMPUS · needs batch:write |
| POST | `/api/campus/mapping/programs/:id/students` | CAMPUS · needs student:write |
| GET | `/api/campus/mapping/students` | CAMPUS · needs student:read |
| POST | `/api/campus/mapping/unmap` | CAMPUS · needs student:write |
| GET | `/api/campus/overview` | CAMPUS |
| GET | `/api/campus/placements` | CAMPUS · needs drive:read |
| POST | `/api/campus/placements` | CAMPUS · needs drive:write |
| DELETE | `/api/campus/placements/:id` | CAMPUS · needs drive:write |
| GET | `/api/campus/placements/:id` | CAMPUS · needs drive:read |
| PATCH | `/api/campus/placements/:id` | CAMPUS · needs drive:write |
| PUT | `/api/campus/placements/:id/batches` | CAMPUS · needs drive:write |
| GET | `/api/campus/placements/:id/summary` | CAMPUS · needs drive:read |
| GET | `/api/campus/portal` | CAMPUS |
| PUT | `/api/campus/portal` | CAMPUS · needs team:manage |
| POST | `/api/campus/portal/logo` | CAMPUS · needs team:manage |
| GET | `/api/campus/postings` | CAMPUS · needs posting:read |
| GET | `/api/campus/postings/:id` | CAMPUS · needs posting:read |
| POST | `/api/campus/postings/:id/accept` | CAMPUS · needs posting:decide |
| POST | `/api/campus/postings/:id/decline` | CAMPUS · needs posting:decide |
| GET | `/api/campus/programmes` | CAMPUS · needs student:write |
| POST | `/api/campus/programmes/:id/aliases` | CAMPUS · needs student:write |
| GET | `/api/campus/ready` | CAMPUS · needs student:read |
| GET | `/api/campus/ready/companies/:id` | CAMPUS · needs student:read |
| GET | `/api/campus/ready/departments` | CAMPUS · needs student:read |
| GET | `/api/campus/ready/drives/:id` | CAMPUS · needs student:read |
| GET | `/api/campus/ready/engagement` | CAMPUS · needs student:read |
| POST | `/api/campus/students` | CAMPUS · needs student:write |
| GET | `/api/campus/students/:candidateId` | CAMPUS · needs student:read |
| GET | `/api/campus/students/template` | CAMPUS · needs student:write |
| GET | `/api/campus/team` | CAMPUS |
| DELETE | `/api/campus/team/:memberId` | CAMPUS · needs team:manage |
| PATCH | `/api/campus/team/:memberId` | CAMPUS · needs team:manage |
| POST | `/api/campus/team/invites` | CAMPUS · needs team:manage |
| DELETE | `/api/campus/team/invites/:id` | CAMPUS · needs team:manage |
| GET | `/api/campus/tests/library` | CAMPUS · needs mocktest:write |
| POST | `/api/campus/tests/library` | CAMPUS · needs mocktest:write |
| DELETE | `/api/campus/tests/library/:id` | CAMPUS · needs mocktest:write |
| GET | `/api/campus/tests/library/:id` | CAMPUS · needs mocktest:write |
| PUT | `/api/campus/tests/library/:id` | CAMPUS · needs mocktest:write |
| POST | `/api/campus/tests/library/:id/activate` | CAMPUS · needs mocktest:publish |
| POST | `/api/campus/tests/library/:id/deactivate` | CAMPUS · needs mocktest:publish |
| POST | `/api/campus/tests/library/:id/questions` | CAMPUS · needs mocktest:write |
| DELETE | `/api/campus/tests/library/:id/questions/:questionId` | CAMPUS · needs mocktest:write |
| PUT | `/api/campus/tests/library/:id/questions/:questionId` | CAMPUS · needs mocktest:write |
| POST | `/api/campus/tests/library/:id/questions/from-bank` | CAMPUS · needs mocktest:write |
| GET | `/api/campus/tests/library/:id/report` | CAMPUS · needs mocktest:write |
| POST | `/api/campus/tests/library/:id/submit` | CAMPUS · needs mocktest:write |
| POST | `/api/campus/tests/library/:id/withdraw` | CAMPUS · needs mocktest:write |
| GET | `/api/campus/tests/library/options` | CAMPUS · needs mocktest:write |
| GET | `/api/campus/tests/options` | CAMPUS · needs batch:read |
| GET | `/api/campus/tests/schedules` | CAMPUS · needs batch:read |
| POST | `/api/campus/tests/schedules` | CAMPUS · needs mocktest:write |
| DELETE | `/api/campus/tests/schedules/:id` | CAMPUS · needs mocktest:write |
| GET | `/api/campus/tests/schedules/:id` | CAMPUS · needs student:read |

## candidate

| Method | Path | Who |
|---|---|---|
| GET | `/api/candidate/assessments` | CANDIDATE |
| PUT | `/api/candidate/assessments/:id/answers` | CANDIDATE |
| POST | `/api/candidate/assessments/:id/finish` | CANDIDATE |
| POST | `/api/candidate/assessments/:id/retake` | CANDIDATE |
| POST | `/api/candidate/assessments/:id/start` | CANDIDATE |
| POST | `/api/candidate/assessments/:id/submit` | CANDIDATE |
| GET | `/api/candidate/badges` | CANDIDATE |
| GET | `/api/candidate/calls/invites/:inviteId` | CANDIDATE |
| POST | `/api/candidate/calls/invites/:inviteId/join` | CANDIDATE |
| POST | `/api/candidate/calls/visits/:visitId` | CANDIDATE |
| GET | `/api/candidate/code-pads` | CANDIDATE |
| GET | `/api/candidate/code-pads/:id` | CANDIDATE |
| PUT | `/api/candidate/code-pads/:id` | CANDIDATE |
| GET | `/api/candidate/companies` | CANDIDATE |
| GET | `/api/candidate/companies/:id` | CANDIDATE |
| GET | `/api/candidate/companies/:id/practice/:setId` | CANDIDATE |
| POST | `/api/candidate/companies/:id/practice/:setId/check` | CANDIDATE |
| GET | `/api/candidate/counselling` | CANDIDATE |
| POST | `/api/candidate/counselling` | CANDIDATE |
| DELETE | `/api/candidate/counselling/:id` | CANDIDATE |
| GET | `/api/candidate/drives` | CANDIDATE |
| POST | `/api/candidate/drives/:id/register` | CANDIDATE |
| POST | `/api/candidate/drives/:id/withdraw` | CANDIDATE |
| POST | `/api/candidate/education` | CANDIDATE |
| DELETE | `/api/candidate/education/:id` | CANDIDATE |
| PATCH | `/api/candidate/education/:id` | CANDIDATE |
| POST | `/api/candidate/experience` | CANDIDATE |
| DELETE | `/api/candidate/experience/:id` | CANDIDATE |
| PATCH | `/api/candidate/experience/:id` | CANDIDATE |
| GET | `/api/candidate/interview-invites` | CANDIDATE |
| POST | `/api/candidate/interview-invites/:id/answers/:questionId` | CANDIDATE |
| POST | `/api/candidate/interview-invites/:id/respond` | CANDIDATE |
| DELETE | `/api/candidate/intro-video` | CANDIDATE |
| POST | `/api/candidate/intro-video` | CANDIDATE |
| GET | `/api/candidate/jobs` | CANDIDATE |
| GET | `/api/candidate/jobs/:id` | CANDIDATE |
| POST | `/api/candidate/jobs/:id/apply` | CANDIDATE |
| DELETE | `/api/candidate/jobs/:id/save` | CANDIDATE |
| PUT | `/api/candidate/jobs/:id/save` | CANDIDATE |
| GET | `/api/candidate/jobs/mine/applications` | CANDIDATE |
| POST | `/api/candidate/jobs/mine/applications/:id/respond` | CANDIDATE |
| POST | `/api/candidate/jobs/mine/applications/:id/withdraw` | CANDIDATE |
| GET | `/api/candidate/live-sessions` | CANDIDATE |
| GET | `/api/candidate/live-sessions/:id/call` | CANDIDATE |
| POST | `/api/candidate/live-sessions/:id/join` | CANDIDATE |
| DELETE | `/api/candidate/live-sessions/:id/seat` | CANDIDATE |
| PUT | `/api/candidate/live-sessions/:id/seat` | CANDIDATE |
| POST | `/api/candidate/live-sessions/visits/:visitId` | CANDIDATE |
| GET | `/api/candidate/profile` | CANDIDATE |
| PATCH | `/api/candidate/profile` | CANDIDATE |
| GET | `/api/candidate/programs` | CANDIDATE |
| POST | `/api/candidate/projects` | CANDIDATE |
| DELETE | `/api/candidate/projects/:id` | CANDIDATE |
| PATCH | `/api/candidate/projects/:id` | CANDIDATE |
| POST | `/api/candidate/resume` | CANDIDATE |
| POST | `/api/candidate/resume/build` | CANDIDATE |
| POST | `/api/candidate/resume/fit` | CANDIDATE |
| POST | `/api/candidate/resume/preview` | CANDIDATE |
| GET | `/api/candidate/resumes` | CANDIDATE |
| DELETE | `/api/candidate/resumes/:id` | CANDIDATE |
| PATCH | `/api/candidate/resumes/:id` | CANDIDATE |
| PUT | `/api/candidate/skills` | CANDIDATE |
| GET | `/api/candidate/streak` | CANDIDATE |
| PUT | `/api/candidate/streak/goal` | CANDIDATE |

## catalogue

| Method | Path | Who |
|---|---|---|
| GET | `/api/catalogue` | Any signed-in account |
| GET | `/api/catalogue/courses` | Any signed-in account |

## community

| Method | Path | Who |
|---|---|---|
| GET | `/api/community/college/stories` | CAMPUS · needs student:read |
| POST | `/api/community/college/stories/:id/decision` | CAMPUS · needs posting:decide |
| GET | `/api/community/showcase` | CANDIDATE |
| PUT | `/api/community/showcase` | CANDIDATE |
| POST | `/api/community/showcase/invites/:id/respond` | CANDIDATE |
| GET | `/api/community/stories` | CANDIDATE |
| POST | `/api/community/stories` | CANDIDATE |
| DELETE | `/api/community/stories/:id` | CANDIDATE |
| POST | `/api/community/stories/:id/helpful` | CANDIDATE |
| GET | `/api/community/stories/companies` | CANDIDATE |
| GET | `/api/community/stories/mine` | CANDIDATE |
| GET | `/api/community/talent` | COMPANY · needs application:read |
| POST | `/api/community/talent/:candidateId/invite` | COMPANY · needs application:read |
| GET | `/api/community/talent/invites` | COMPANY · needs application:read |

## company-access

| Method | Path | Who |
|---|---|---|
| GET | `/api/company-access/company` | COMPANY · needs posting:target |
| POST | `/api/company-access/company/:tenantId/request` | COMPANY · needs posting:target |
| GET | `/api/company-access/tenant` | ADMIN · needs company:verify |
| POST | `/api/company-access/tenant/:companyId/decision` | ADMIN · needs company:verify |

## company-app

| Method | Path | Who |
|---|---|---|
| GET | `/api/company-app/dashboard` | COMPANY |
| GET | `/api/company-app/offers` | COMPANY |
| POST | `/api/company-app/offers` | COMPANY |
| POST | `/api/company-app/offers/:id/withdraw` | COMPANY |
| GET | `/api/company-app/offers/export.xlsx` | COMPANY |
| POST | `/api/company-app/offers/extend` | COMPANY |
| GET | `/api/company-app/overview` | COMPANY |
| GET | `/api/company-app/reviews` | COMPANY |
| POST | `/api/company-app/reviews/:runId` | COMPANY |
| GET | `/api/company-app/shared` | COMPANY |
| GET | `/api/company-app/signup-review` | COMPANY · needs company:profile |
| PUT | `/api/company-app/signup-review` | COMPANY · needs company:profile |
| GET | `/api/company-app/simulations` | COMPANY |
| POST | `/api/company-app/simulations` | COMPANY |
| DELETE | `/api/company-app/simulations/:id` | COMPANY |
| GET | `/api/company-app/simulations/:id` | COMPANY |
| PUT | `/api/company-app/simulations/:id` | COMPANY |
| GET | `/api/company-app/simulations/:id/analytics` | COMPANY |
| POST | `/api/company-app/simulations/:id/retire` | COMPANY |
| POST | `/api/company-app/simulations/:id/submit` | COMPANY |
| POST | `/api/company-app/simulations/:id/withdraw` | COMPANY |
| GET | `/api/company-app/students` | COMPANY |
| GET | `/api/company-app/students/:id` | COMPANY |
| GET | `/api/company-app/tests` | COMPANY |
| GET | `/api/company-app/today` | COMPANY |
| POST | `/api/company-app/uploads/cover` | COMPANY |
| POST | `/api/company-app/uploads/media` | COMPANY |

## company

| Method | Path | Who |
|---|---|---|
| GET | `/api/company/applications` | COMPANY · needs application:read |
| GET | `/api/company/applications/:id` | COMPANY · needs application:read |
| POST | `/api/company/applications/:id/advance` | COMPANY · needs application:advance |
| POST | `/api/company/applications/:id/hire` | COMPANY · needs offer:make |
| POST | `/api/company/applications/:id/invite` | COMPANY · needs application:advance |
| POST | `/api/company/applications/:id/offer` | COMPANY · needs offer:make |
| POST | `/api/company/applications/:id/reject` | COMPANY · needs application:advance |
| POST | `/api/company/applications/:id/review` | COMPANY · needs application:advance |
| POST | `/api/company/applications/:id/shortlist` | COMPANY · needs application:advance |
| POST | `/api/company/applications/:id/waitlist` | COMPANY · needs application:advance |
| POST | `/api/company/applications/bulk` | COMPANY · needs application:advance |
| GET | `/api/company/applications/export.xlsx` | COMPANY · needs application:read |
| GET | `/api/company/applications/report` | COMPANY · needs application:read |
| GET | `/api/company/applications/report.xlsx` | COMPANY · needs application:read |
| GET | `/api/company/assessments` | COMPANY · needs application:read |
| POST | `/api/company/assessments` | COMPANY · needs application:advance |
| DELETE | `/api/company/assessments/:id` | COMPANY · needs application:advance |
| GET | `/api/company/assessments/:id` | COMPANY · needs application:read |
| PUT | `/api/company/assessments/:id` | COMPANY · needs application:advance |
| POST | `/api/company/assessments/:id/assign` | COMPANY · needs application:advance |
| GET | `/api/company/assessments/:id/assignments` | COMPANY · needs application:read |
| PUT | `/api/company/assessments/:id/practice` | COMPANY · needs application:advance |
| PATCH | `/api/company/assessments/assignments/:id` | COMPANY · needs application:advance |
| GET | `/api/company/assessments/assignments/:id/answers` | COMPANY · needs application:read |
| GET | `/api/company/calls/discussions/:id` | COMPANY |
| GET | `/api/company/calls/discussions/:id/attendance` | COMPANY |
| POST | `/api/company/calls/discussions/:id/join` | COMPANY |
| GET | `/api/company/calls/invites/:inviteId` | COMPANY |
| GET | `/api/company/calls/invites/:inviteId/attendance` | COMPANY |
| POST | `/api/company/calls/invites/:inviteId/join` | COMPANY |
| POST | `/api/company/calls/visits/:visitId` | COMPANY |
| GET | `/api/company/code-pads/:id` | COMPANY |
| PUT | `/api/company/code-pads/:id` | COMPANY |
| POST | `/api/company/code-pads/:id/close` | COMPANY |
| PUT | `/api/company/code-pads/:id/question` | COMPANY |
| GET | `/api/company/code-pads/invites/:inviteId` | COMPANY |
| POST | `/api/company/code-pads/invites/:inviteId` | COMPANY |
| GET | `/api/company/code-pads/questions` | COMPANY |
| POST | `/api/company/code-pads/questions` | COMPANY |
| DELETE | `/api/company/code-pads/questions/:id` | COMPANY |
| GET | `/api/company/drives` | COMPANY |
| GET | `/api/company/drives/:id/eligibility` | COMPANY |
| POST | `/api/company/drives/:id/jobs/:jobId/confirm` | COMPANY |
| POST | `/api/company/drives/:id/respond` | COMPANY |
| GET | `/api/company/drives/:id/students` | COMPANY |
| GET | `/api/company/drives/pending-count` | COMPANY |
| GET | `/api/company/group-discussions` | COMPANY |
| POST | `/api/company/group-discussions` | COMPANY |
| DELETE | `/api/company/group-discussions/:id` | COMPANY |
| GET | `/api/company/group-discussions/:id` | COMPANY |
| PUT | `/api/company/group-discussions/:id` | COMPANY |
| PUT | `/api/company/group-discussions/:id/marks` | COMPANY |
| POST | `/api/company/group-discussions/:id/results` | COMPANY |
| GET | `/api/company/interview-invites` | COMPANY |
| POST | `/api/company/interview-invites` | COMPANY |
| GET | `/api/company/interview-invites/:id` | COMPANY |
| POST | `/api/company/interview-invites/:id/feedback` | COMPANY |
| PUT | `/api/company/interview-invites/:id/schedule` | COMPANY |
| POST | `/api/company/interview-invites/:id/withdraw` | COMPANY |
| GET | `/api/company/interview-processes` | COMPANY |
| POST | `/api/company/interview-processes` | COMPANY |
| DELETE | `/api/company/interview-processes/:id` | COMPANY |
| GET | `/api/company/interview-processes/:id` | COMPANY |
| PATCH | `/api/company/interview-processes/:id` | COMPANY |
| POST | `/api/company/interview-processes/:id/duplicate` | COMPANY |
| PUT | `/api/company/interview-processes/:id/rounds` | COMPANY |
| GET | `/api/company/interview-processes/packs` | COMPANY |
| GET | `/api/company/interview-processes/simulations` | COMPANY |
| GET | `/api/company/jobs` | COMPANY · needs job:read |
| POST | `/api/company/jobs` | COMPANY · needs job:write |
| DELETE | `/api/company/jobs/:id` | COMPANY · needs job:write |
| GET | `/api/company/jobs/:id` | COMPANY · needs job:read |
| PATCH | `/api/company/jobs/:id` | COMPANY · needs job:write |
| POST | `/api/company/jobs/:id/close` | COMPANY · needs job:publish |
| POST | `/api/company/jobs/:id/copy` | COMPANY · needs job:write |
| PUT | `/api/company/jobs/:id/deadline` | COMPANY · needs job:publish |
| POST | `/api/company/jobs/:id/declare-no-fee` | COMPANY · needs job:write |
| POST | `/api/company/jobs/:id/publish` | COMPANY · needs job:publish |
| GET | `/api/company/jobs/:id/pulse` | COMPANY · needs job:read |
| GET | `/api/company/jobs/:id/reach` | COMPANY · needs job:read |
| PUT | `/api/company/jobs/:id/rounds` | COMPANY · needs job:write |
| GET | `/api/company/jobs/:id/targets` | COMPANY · needs job:read |
| PUT | `/api/company/jobs/:id/targets` | COMPANY · needs posting:target |
| PUT | `/api/company/jobs/:id/team` | COMPANY · needs job:write |
| GET | `/api/company/jobs/meta` | COMPANY · needs job:read |
| POST | `/api/company/jobs/options` | COMPANY · needs job:write |
| GET | `/api/company/live-sessions` | COMPANY |
| POST | `/api/company/live-sessions` | COMPANY |
| GET | `/api/company/live-sessions/:id/call` | COMPANY |
| POST | `/api/company/live-sessions/:id/cancel` | COMPANY |
| POST | `/api/company/live-sessions/:id/join` | COMPANY |
| POST | `/api/company/live-sessions/visits/:visitId` | COMPANY |
| GET | `/api/company/overview` | COMPANY |
| GET | `/api/company/posts` | COMPANY |
| POST | `/api/company/posts` | COMPANY · needs company:profile |
| DELETE | `/api/company/posts/:id` | COMPANY · needs company:profile |
| PATCH | `/api/company/posts/:id` | COMPANY · needs company:profile |
| POST | `/api/company/posts/:id/pin` | COMPANY · needs company:profile |
| POST | `/api/company/posts/media` | COMPANY · needs company:profile |
| PATCH | `/api/company/profile` | COMPANY · needs company:profile |
| DELETE | `/api/company/registration-change` | COMPANY · needs company:profile |
| POST | `/api/company/registration-change` | COMPANY · needs company:profile |
| GET | `/api/company/team` | COMPANY |
| DELETE | `/api/company/team/:memberId` | COMPANY · needs team:manage |
| PATCH | `/api/company/team/:memberId` | COMPANY · needs team:manage |
| POST | `/api/company/team/invites` | COMPANY · needs team:manage |
| DELETE | `/api/company/team/invites/:id` | COMPANY · needs team:manage |
| POST | `/api/company/uploads/:kind` | COMPANY · needs company:profile |

## consent

| Method | Path | Who |
|---|---|---|
| GET | `/api/consent` | CANDIDATE |
| PUT | `/api/consent` | CANDIDATE |
| PUT | `/api/consent/bulk` | CANDIDATE |
| GET | `/api/consent/college` | CAMPUS · needs student:read |

## feed

| Method | Path | Who |
|---|---|---|
| GET | `/api/feed` | CANDIDATE or CAMPUS |
| POST | `/api/feed` | CANDIDATE or CAMPUS |
| DELETE | `/api/feed/:id` | CANDIDATE or CAMPUS |
| POST | `/api/feed/:id/comments` | CANDIDATE or CAMPUS |
| DELETE | `/api/feed/:id/like` | CANDIDATE or CAMPUS |
| POST | `/api/feed/:id/like` | CANDIDATE or CAMPUS |
| DELETE | `/api/feed/comments/:id` | CANDIDATE or CAMPUS |
| POST | `/api/feed/media` | CANDIDATE or CAMPUS |

## files

| Method | Path | Who |
|---|---|---|
| GET | `/api/files/:name` | Anyone |

## grievances

| Method | Path | Who |
|---|---|---|
| GET | `/api/grievances/college` | CAMPUS · needs grievance:handle |
| GET | `/api/grievances/college/:id` | CAMPUS · needs grievance:handle |
| POST | `/api/grievances/college/:id/:action` | CAMPUS · needs grievance:handle |
| GET | `/api/grievances/mine` | CANDIDATE or COMPANY or CAMPUS |
| POST | `/api/grievances/mine` | CANDIDATE or COMPANY or CAMPUS |
| GET | `/api/grievances/mine/:id` | CANDIDATE or COMPANY or CAMPUS |
| POST | `/api/grievances/mine/:id/:action` | CANDIDATE or COMPANY or CAMPUS |
| GET | `/api/grievances/mine/colleges` | COMPANY |
| GET | `/api/grievances/mine/students` | COMPANY |
| GET | `/api/grievances/platform` | Platform team · ADMIN |
| GET | `/api/grievances/platform/:id` | Platform team · ADMIN |
| POST | `/api/grievances/platform/:id/:action` | Platform team · ADMIN |
| GET | `/api/grievances/rules` | Any signed-in account |
| GET | `/api/grievances/university` | ADMIN · needs grievance:handle |
| GET | `/api/grievances/university/:id` | ADMIN · needs grievance:handle |
| POST | `/api/grievances/university/:id/:action` | ADMIN · needs grievance:handle |
| GET | `/api/grievances/university/rules` | ADMIN · needs grievance:handle |
| PUT | `/api/grievances/university/rules` | ADMIN · needs grievance:handle |

## growth

| Method | Path | Who |
|---|---|---|
| GET | `/api/growth/gd/sessions` | CANDIDATE |
| POST | `/api/growth/gd/sessions` | CANDIDATE |
| GET | `/api/growth/gd/sessions/:id` | CANDIDATE |
| POST | `/api/growth/gd/sessions/:id/finish` | CANDIDATE |
| POST | `/api/growth/gd/sessions/:id/pass` | CANDIDATE |
| POST | `/api/growth/gd/sessions/:id/turns` | CANDIDATE |
| GET | `/api/growth/gd/topics` | CANDIDATE |
| GET | `/api/growth/soft-skills` | CANDIDATE |
| POST | `/api/growth/soft-skills/email` | CANDIDATE |
| POST | `/api/growth/soft-skills/pitch` | CANDIDATE |
| POST | `/api/growth/soft-skills/speaking` | CANDIDATE |
| GET | `/api/growth/wellbeing` | CANDIDATE |
| POST | `/api/growth/wellbeing/ladder` | CANDIDATE |
| POST | `/api/growth/wellbeing/mood` | CANDIDATE |
| POST | `/api/growth/wellbeing/wins` | CANDIDATE |
| DELETE | `/api/growth/wellbeing/wins/:id` | CANDIDATE |

## health

| Method | Path | Who |
|---|---|---|
| GET | `/api/health` | Anyone |

## help

| Method | Path | Who |
|---|---|---|
| POST | `/api/help/ask` | Any signed-in account |
| GET | `/api/help/faq` | Any signed-in account |

## helpdesk

| Method | Path | Who |
|---|---|---|
| GET | `/api/helpdesk` | Any signed-in account |
| POST | `/api/helpdesk` | Any signed-in account |
| GET | `/api/helpdesk/:id` | Any signed-in account |
| POST | `/api/helpdesk/:id/messages` | Any signed-in account |
| POST | `/api/helpdesk/:id/resolve` | Any signed-in account |

## insights

| Method | Path | Who |
|---|---|---|
| GET | `/api/insights/skills/college` | CAMPUS · needs report:read |
| GET | `/api/insights/skills/tenant` | ADMIN · needs report:read |
| GET | `/api/insights/whatsapp/college` | CAMPUS · needs report:read |

## internships

| Method | Path | Who |
|---|---|---|
| GET | `/api/internships/college` | CAMPUS · needs student:read |
| GET | `/api/internships/college/:id` | CAMPUS · needs student:read |
| POST | `/api/internships/college/:id/abc` | CAMPUS · needs student:verify |
| POST | `/api/internships/college/:id/complete` | CAMPUS · needs student:verify |
| PUT | `/api/internships/college/:id/credits` | CAMPUS · needs student:verify |
| POST | `/api/internships/college/:id/decision` | CAMPUS · needs student:verify |
| PUT | `/api/internships/college/:id/faculty-mentor` | CAMPUS · needs student:verify |
| POST | `/api/internships/college/:id/letter` | CAMPUS · needs student:verify |
| GET | `/api/internships/college/:id/letter.pdf` | CAMPUS · needs student:read |
| POST | `/api/internships/college/:id/logs/:logId/review` | CAMPUS · needs student:verify |
| POST | `/api/internships/college/:id/mentor-link` | CAMPUS · needs student:verify |
| POST | `/api/internships/college/:id/milestones` | CAMPUS · needs student:verify |
| DELETE | `/api/internships/college/:id/milestones/:milestoneId` | CAMPUS · needs student:verify |
| PUT | `/api/internships/college/faculty-mentor` | CAMPUS · needs student:verify |
| GET | `/api/internships/college/mentors` | CAMPUS · needs student:read |
| GET | `/api/internships/mentor` | CAMPUS · needs internship:mentor |
| GET | `/api/internships/mentor/:id` | CAMPUS · needs internship:mentor |
| POST | `/api/internships/mentor/:id/evaluations` | CAMPUS · needs internship:mentor |
| POST | `/api/internships/mentor/:id/logs/:logId/review` | CAMPUS · needs internship:mentor |
| POST | `/api/internships/mentor/:id/milestones` | CAMPUS · needs internship:mentor |
| DELETE | `/api/internships/mentor/:id/milestones/:milestoneId` | CAMPUS · needs internship:mentor |
| POST | `/api/internships/mentor/:id/milestones/:milestoneId/review` | CAMPUS · needs internship:mentor |
| GET | `/api/internships/mine` | CANDIDATE |
| POST | `/api/internships/mine` | CANDIDATE |
| PUT | `/api/internships/mine/:id` | CANDIDATE |
| GET | `/api/internships/mine/:id/letter.pdf` | CANDIDATE |
| POST | `/api/internships/mine/:id/logs` | CANDIDATE |
| PUT | `/api/internships/mine/:id/logs/:logId` | CANDIDATE |
| POST | `/api/internships/mine/:id/milestones/:milestoneId/submit` | CANDIDATE |
| POST | `/api/internships/mine/:id/withdraw` | CANDIDATE |
| POST | `/api/internships/mine/import/:applicationId` | CANDIDATE |
| GET | `/api/internships/review/:token` | Anyone |
| POST | `/api/internships/review/:token` | Anyone |

## locale

| Method | Path | Who |
|---|---|---|
| GET | `/api/locale` | Any signed-in account |
| PUT | `/api/locale` | Any signed-in account |

## mail

| Method | Path | Who |
|---|---|---|
| POST | `/api/mail/send` | Platform team · ADMIN |
| GET | `/api/mail/status` | Platform team · ADMIN |
| POST | `/api/mail/templates/leave-not-approved` | Platform team · ADMIN |
| GET | `/api/mail/templates/leave-not-approved/preview` | Platform team · ADMIN |

## mis

| Method | Path | Who |
|---|---|---|
| GET | `/api/mis/compare` | ADMIN · needs report:read |
| GET | `/api/mis/drives/:id` | ADMIN · needs report:read, student:read |
| GET | `/api/mis/drives/:id/export` | ADMIN · needs report:export, student:read |
| GET | `/api/mis/options` | ADMIN · needs report:read |
| GET | `/api/mis/readiness` | ADMIN · needs report:read |
| GET | `/api/mis/readiness.xlsx` | ADMIN · needs report:export |
| GET | `/api/mis/schedules` | ADMIN · needs report:read |
| POST | `/api/mis/schedules` | ADMIN · needs mocktest:write |
| GET | `/api/mis/schedules.xlsx` | ADMIN · needs report:export |
| DELETE | `/api/mis/schedules/:id` | ADMIN · needs mocktest:write |
| GET | `/api/mis/schedules/:id` | ADMIN · needs report:read, student:read |
| DELETE | `/api/mis/targets` | ADMIN · needs college:write |
| GET | `/api/mis/targets` | ADMIN · needs report:read |
| PUT | `/api/mis/targets` | ADMIN · needs college:write |

## mock-interviews

| Method | Path | Who |
|---|---|---|
| GET | `/api/mock-interviews/options` | CANDIDATE |
| GET | `/api/mock-interviews/sessions` | CANDIDATE |
| POST | `/api/mock-interviews/sessions` | CANDIDATE |
| GET | `/api/mock-interviews/sessions/:id` | CANDIDATE |
| POST | `/api/mock-interviews/sessions/:id/answers` | CANDIDATE |

## network

| Method | Path | Who |
|---|---|---|
| GET | `/api/network/alumni/me` | CANDIDATE |
| PUT | `/api/network/alumni/me` | CANDIDATE |
| GET | `/api/network/alumni/mentors` | CANDIDATE |
| GET | `/api/network/alumni/questions` | CANDIDATE |
| POST | `/api/network/alumni/questions` | CANDIDATE |
| POST | `/api/network/alumni/questions/:id/answers` | CANDIDATE |
| GET | `/api/network/alumni/referrals` | CANDIDATE |
| POST | `/api/network/alumni/referrals` | CANDIDATE |
| POST | `/api/network/alumni/referrals/:id/respond` | CANDIDATE |
| DELETE | `/api/network/college/answers/:id` | CAMPUS · needs posting:decide |
| GET | `/api/network/college/questions` | CAMPUS · needs student:read |
| POST | `/api/network/college/questions/:id/visibility` | CAMPUS · needs posting:decide |
| GET | `/api/network/company/pools` | COMPANY · needs posting:target |
| POST | `/api/network/company/pools/:id/send` | COMPANY · needs posting:target |
| GET | `/api/network/pools` | CAMPUS · needs drive:read |
| POST | `/api/network/pools` | CAMPUS · needs drive:write |
| POST | `/api/network/pools/:id/decline` | CAMPUS · needs drive:write |
| POST | `/api/network/pools/:id/invites` | CAMPUS · needs drive:write |
| POST | `/api/network/pools/:id/join` | CAMPUS · needs drive:write |

## notices

| Method | Path | Who |
|---|---|---|
| GET | `/api/notices` | Any signed-in account |
| POST | `/api/notices` | ADMIN · needs settings:write |
| DELETE | `/api/notices/:id` | ADMIN · needs settings:write |
| POST | `/api/notices/:id/retract` | ADMIN · needs settings:write |
| GET | `/api/notices/all` | ADMIN · needs report:read |

## notifications

| Method | Path | Who |
|---|---|---|
| GET | `/api/notifications` | Any signed-in account |
| POST | `/api/notifications/read` | Any signed-in account |

## opportunities

| Method | Path | Who |
|---|---|---|
| POST | `/api/opportunities/college/events` | CAMPUS · needs drive:write |
| DELETE | `/api/opportunities/college/events/:id` | CAMPUS · needs drive:write |
| PUT | `/api/opportunities/college/events/:id` | CAMPUS · needs drive:write |
| GET | `/api/opportunities/college/weeks` | CAMPUS · needs drive:read |
| POST | `/api/opportunities/college/weeks/:id/decision` | CAMPUS · needs drive:write |
| POST | `/api/opportunities/college/weeks/:id/done` | CAMPUS · needs drive:write |
| PATCH | `/api/opportunities/college/weeks/:id/events/:eventId` | CAMPUS · needs drive:write |
| POST | `/api/opportunities/college/weeks/:id/events/:eventId/attendance` | CAMPUS · needs drive:write |
| POST | `/api/opportunities/college/weeks/:id/events/:eventId/invite` | CAMPUS · needs drive:write |
| GET | `/api/opportunities/company/micro` | COMPANY · needs job:read |
| POST | `/api/opportunities/company/micro` | COMPANY · needs job:write |
| GET | `/api/opportunities/company/micro/:id` | COMPANY · needs job:read |
| PUT | `/api/opportunities/company/micro/:id` | COMPANY · needs job:write |
| POST | `/api/opportunities/company/micro/:id/status` | COMPANY · needs job:write |
| POST | `/api/opportunities/company/micro/applications/:id/complete` | COMPANY · needs application:advance |
| POST | `/api/opportunities/company/micro/applications/:id/decision` | COMPANY · needs application:advance |
| POST | `/api/opportunities/company/micro/applications/:id/paid` | COMPANY · needs application:advance |
| GET | `/api/opportunities/company/weeks` | COMPANY · needs job:read |
| POST | `/api/opportunities/company/weeks` | COMPANY · needs job:write |
| DELETE | `/api/opportunities/company/weeks/:id` | COMPANY · needs job:write |
| PUT | `/api/opportunities/company/weeks/:id` | COMPANY · needs job:write |
| POST | `/api/opportunities/company/weeks/:id/events/:eventId/invite` | COMPANY · needs job:write |
| GET | `/api/opportunities/micro` | CANDIDATE |
| POST | `/api/opportunities/micro/:id/apply` | CANDIDATE |
| POST | `/api/opportunities/micro/applications/:id/confirm-paid` | CANDIDATE |
| POST | `/api/opportunities/micro/applications/:id/deliver` | CANDIDATE |
| POST | `/api/opportunities/micro/applications/:id/withdraw` | CANDIDATE |
| GET | `/api/opportunities/micro/completed` | CANDIDATE |
| GET | `/api/opportunities/weeks` | CANDIDATE |
| DELETE | `/api/opportunities/weeks/events/:eventId/register` | CANDIDATE |
| POST | `/api/opportunities/weeks/events/:eventId/register` | CANDIDATE |

## ops

| Method | Path | Who |
|---|---|---|
| GET | `/api/ops/at-risk` | CAMPUS · needs student:read |
| POST | `/api/ops/at-risk/:candidateId/nudge` | CAMPUS · needs student:write |
| GET | `/api/ops/crm` | CAMPUS · needs drive:read |
| DELETE | `/api/ops/crm/contacts/:id` | CAMPUS · needs drive:write |
| POST | `/api/ops/crm/employers` | CAMPUS · needs drive:write |
| DELETE | `/api/ops/crm/employers/:id` | CAMPUS · needs drive:write |
| PATCH | `/api/ops/crm/employers/:id` | CAMPUS · needs drive:write |
| POST | `/api/ops/crm/employers/:id/contacts` | CAMPUS · needs drive:write |
| POST | `/api/ops/crm/employers/:id/interactions` | CAMPUS · needs drive:write |
| POST | `/api/ops/crm/interactions/:id/done` | CAMPUS · needs drive:write |
| GET | `/api/ops/drive-day` | CAMPUS · needs drive:write |
| GET | `/api/ops/drive-day/:placementId` | CAMPUS · needs drive:write |
| GET | `/api/ops/drive-day/:placementId/attendance.csv` | CAMPUS · needs drive:write |
| POST | `/api/ops/drive-day/:placementId/check-in` | CAMPUS · needs drive:write |
| DELETE | `/api/ops/drive-day/:placementId/check-in/:candidateId` | CAMPUS · needs drive:write |
| POST | `/api/ops/drive-day/:placementId/rooms` | CAMPUS · needs drive:write |
| DELETE | `/api/ops/drive-day/:placementId/rooms/:roomId` | CAMPUS · needs drive:write |
| GET | `/api/ops/drive-day/:placementId/students` | CAMPUS · needs drive:write |
| GET | `/api/ops/drive-pass` | CANDIDATE |

## platform

| Method | Path | Who |
|---|---|---|
| POST | `/api/platform/act-as` | Platform team · ADMIN · needs college:read |
| GET | `/api/platform/activity/interviews` | Platform team · ADMIN |
| GET | `/api/platform/activity/offers` | Platform team · ADMIN |
| GET | `/api/platform/activity/simulations` | Platform team · ADMIN |
| GET | `/api/platform/activity/stats` | Platform team · ADMIN |
| GET | `/api/platform/activity/students` | Platform team · ADMIN |
| GET | `/api/platform/activity/students/:id` | Platform team · ADMIN |
| GET | `/api/platform/activity/work` | Platform team · ADMIN |
| GET | `/api/platform/baseline-tests` | ADMIN · needs mocktest:write |
| POST | `/api/platform/baseline-tests` | ADMIN · needs mocktest:write |
| DELETE | `/api/platform/baseline-tests/:id` | ADMIN · needs mocktest:write |
| GET | `/api/platform/baseline-tests/:id` | ADMIN · needs mocktest:write |
| PUT | `/api/platform/baseline-tests/:id` | ADMIN · needs mocktest:write |
| POST | `/api/platform/baseline-tests/:id/activate` | ADMIN · needs mocktest:publish |
| POST | `/api/platform/baseline-tests/:id/deactivate` | ADMIN · needs mocktest:publish |
| POST | `/api/platform/baseline-tests/:id/questions` | ADMIN · needs mocktest:write |
| DELETE | `/api/platform/baseline-tests/:id/questions/:questionId` | ADMIN · needs mocktest:write |
| PUT | `/api/platform/baseline-tests/:id/questions/:questionId` | ADMIN · needs mocktest:write |
| POST | `/api/platform/baseline-tests/:id/questions/from-bank` | ADMIN · needs mocktest:write |
| GET | `/api/platform/baseline-tests/:id/report` | ADMIN · needs mocktest:write |
| POST | `/api/platform/baseline-tests/:id/submit` | ADMIN · needs mocktest:write |
| POST | `/api/platform/baseline-tests/:id/withdraw` | ADMIN · needs mocktest:write |
| GET | `/api/platform/baseline-tests/authors` | Platform team · ADMIN · needs account:suspend |
| POST | `/api/platform/baseline-tests/authors` | Platform team · ADMIN · needs account:suspend |
| PATCH | `/api/platform/baseline-tests/authors/:userId` | Platform team · ADMIN · needs account:suspend |
| DELETE | `/api/platform/baseline-tests/authors/invites/:inviteId` | Platform team · ADMIN · needs account:suspend |
| GET | `/api/platform/baseline-tests/options` | ADMIN · needs mocktest:write |
| POST | `/api/platform/branches` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/branches/bulk` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/bulk/branches/template` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/bulk/branches/upload` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/bulk/colleges/template` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/bulk/courses/template` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/bulk/courses/upload` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/bulk/tenants/:id/colleges` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/catalogue` | Platform team · ADMIN · needs college:read |
| POST | `/api/platform/courses` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/courses/:id/branches` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/courses/bulk` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/demo-logins` | Platform team · ADMIN |
| POST | `/api/platform/demo-logins/reset` | Platform team · ADMIN |
| GET | `/api/platform/helpdesk` | Platform team · ADMIN |
| GET | `/api/platform/helpdesk/:id` | Platform team · ADMIN |
| POST | `/api/platform/helpdesk/:id/messages` | Platform team · ADMIN |
| POST | `/api/platform/helpdesk/:id/status` | Platform team · ADMIN |
| POST | `/api/platform/helpdesk/:id/take` | Platform team · ADMIN |
| GET | `/api/platform/home` | Platform team · ADMIN |
| POST | `/api/platform/home/reviews/:id` | Platform team · ADMIN |
| PUT | `/api/platform/home/text` | Platform team · ADMIN |
| GET | `/api/platform/learn` | ADMIN · needs mocktest:write |
| POST | `/api/platform/learn` | ADMIN · needs mocktest:write |
| DELETE | `/api/platform/learn/:id` | ADMIN · needs mocktest:write |
| GET | `/api/platform/learn/:id` | ADMIN · needs mocktest:write |
| PUT | `/api/platform/learn/:id` | ADMIN · needs mocktest:write |
| POST | `/api/platform/learn/:id/activate` | ADMIN · needs mocktest:publish |
| POST | `/api/platform/learn/:id/deactivate` | ADMIN · needs mocktest:publish |
| POST | `/api/platform/learn/:id/lessons` | ADMIN · needs mocktest:write |
| DELETE | `/api/platform/learn/:id/lessons/:lessonId` | ADMIN · needs mocktest:write |
| PUT | `/api/platform/learn/:id/lessons/:lessonId` | ADMIN · needs mocktest:write |
| POST | `/api/platform/learn/:id/lessons/:lessonId/move` | ADMIN · needs mocktest:write |
| POST | `/api/platform/learn/:id/lessons/:lessonId/questions` | ADMIN · needs mocktest:write |
| DELETE | `/api/platform/learn/:id/lessons/:lessonId/questions/:questionId` | ADMIN · needs mocktest:write |
| PUT | `/api/platform/learn/:id/lessons/:lessonId/questions/:questionId` | ADMIN · needs mocktest:write |
| POST | `/api/platform/learn/:id/submit` | ADMIN · needs mocktest:write |
| POST | `/api/platform/learn/:id/withdraw` | ADMIN · needs mocktest:write |
| GET | `/api/platform/learn/options` | ADMIN · needs mocktest:write |
| GET | `/api/platform/listings` | Platform team · ADMIN |
| POST | `/api/platform/listings` | Platform team · ADMIN |
| PATCH | `/api/platform/listings/:id` | Platform team · ADMIN |
| POST | `/api/platform/listings/bulk` | Platform team · ADMIN |
| GET | `/api/platform/partner-requests` | Platform team · ADMIN |
| PATCH | `/api/platform/partner-requests/:id` | Platform team · ADMIN |
| GET | `/api/platform/reviews` | Platform team · ADMIN |
| POST | `/api/platform/reviews/:runId` | Platform team · ADMIN |
| GET | `/api/platform/simulations` | Platform team · ADMIN |
| POST | `/api/platform/simulations/:id` | Platform team · ADMIN |
| GET | `/api/platform/slug` | Platform team · ADMIN · needs college:read |
| GET | `/api/platform/system` | Platform team · ADMIN |
| GET | `/api/platform/tenants` | Platform team · ADMIN · needs college:read |
| POST | `/api/platform/tenants` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/tenants(?:/([^/]+?))/mapping` | Platform team · ADMIN · needs college:read |
| GET | `/api/platform/tenants(?:/([^/]+?))/mapping/colleges/:id/programs` | Platform team · ADMIN · needs college:read |
| PUT | `/api/platform/tenants(?:/([^/]+?))/mapping/colleges/:id/programs` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/tenants(?:/([^/]+?))/mapping/colleges/:id/students` | Platform team · ADMIN · needs student:read |
| POST | `/api/platform/tenants(?:/([^/]+?))/mapping/programs/:id/students` | Platform team · ADMIN · needs student:write |
| GET | `/api/platform/tenants(?:/([^/]+?))/mapping/summary` | Platform team · ADMIN · needs college:read |
| POST | `/api/platform/tenants(?:/([^/]+?))/mapping/unmap` | Platform team · ADMIN · needs student:write |
| GET | `/api/platform/tenants/:id` | Platform team · ADMIN · needs college:read |
| PUT | `/api/platform/tenants/:id/academics` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/tenants/:id/admins` | Platform team · ADMIN · needs login:manage |
| DELETE | `/api/platform/tenants/:id/admins/invites/:inviteId` | Platform team · ADMIN · needs login:manage |
| POST | `/api/platform/tenants/:id/batches` | Platform team · ADMIN · needs batch:write |
| DELETE | `/api/platform/tenants/:id/batches/:batchId` | Platform team · ADMIN · needs batch:write |
| POST | `/api/platform/tenants/:id/batches/from-mapping` | Platform team · ADMIN · needs batch:write |
| POST | `/api/platform/tenants/:id/colleges` | Platform team · ADMIN · needs college:write |
| PUT | `/api/platform/tenants/:id/colleges` | Platform team · ADMIN · needs college:write |
| DELETE | `/api/platform/tenants/:id/colleges/:collegeId` | Platform team · ADMIN · needs college:write |
| PUT | `/api/platform/tenants/:id/colleges/:collegeId` | Platform team · ADMIN · needs college:write |
| PUT | `/api/platform/tenants/:id/features` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/tenants/:id/help` | Platform team · ADMIN · needs college:read |
| PUT | `/api/platform/tenants/:id/help` | Platform team · ADMIN · needs college:write |
| PUT | `/api/platform/tenants/:id/identity` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/tenants/:id/launch` | Platform team · ADMIN · needs settings:write |
| POST | `/api/platform/tenants/:id/status` | Platform team · ADMIN · needs settings:write |
| POST | `/api/platform/tenants/:id/steps/:step/complete` | Platform team · ADMIN · needs college:write |
| GET | `/api/platform/tenants/:id/student-intake` | Platform team · ADMIN · needs college:read |
| PUT | `/api/platform/tenants/:id/student-intake` | Platform team · ADMIN · needs college:write |
| PUT | `/api/platform/tenants/:id/students` | Platform team · ADMIN · needs college:write |
| POST | `/api/platform/uploads/:kind` | Platform team · ADMIN · needs college:write |

## practice

| Method | Path | Who |
|---|---|---|
| GET | `/api/practice/aptitude` | CANDIDATE |
| POST | `/api/practice/aptitude/answer` | CANDIDATE |
| POST | `/api/practice/aptitude/session` | CANDIDATE |
| GET | `/api/practice/college` | CAMPUS · needs student:read |
| DELETE | `/api/practice/plan` | CANDIDATE |
| GET | `/api/practice/plan` | CANDIDATE |
| POST | `/api/practice/plan` | CANDIDATE |
| PUT | `/api/practice/plan/tasks/:key` | CANDIDATE |
| GET | `/api/practice/readiness` | CANDIDATE |
| POST | `/api/practice/readiness` | CANDIDATE |

## proof

| Method | Path | Who |
|---|---|---|
| GET | `/api/proof/certificates/:code` | Anyone |
| GET | `/api/proof/certificates/:code/qr.svg` | Anyone |
| GET | `/api/proof/company/applications/:id/simulations` | COMPANY · needs application:read |
| GET | `/api/proof/company/enrolments` | COMPANY · needs application:read |
| GET | `/api/proof/company/enrolments/:id` | COMPANY · needs application:read |
| POST | `/api/proof/company/enrolments/:id/decision` | COMPANY · needs application:advance |
| GET | `/api/proof/company/passport/:candidateId` | COMPANY · needs application:read |
| GET | `/api/proof/company/simulations` | COMPANY · needs job:read |
| POST | `/api/proof/company/simulations` | COMPANY · needs job:write |
| GET | `/api/proof/company/simulations/:id` | COMPANY · needs job:read |
| PUT | `/api/proof/company/simulations/:id` | COMPANY · needs job:write |
| POST | `/api/proof/company/simulations/:id/status` | COMPANY · needs job:write |
| GET | `/api/proof/passport` | CANDIDATE |
| POST | `/api/proof/rounds/:applicationId/start` | CANDIDATE |
| GET | `/api/proof/rounds/mine` | CANDIDATE |
| GET | `/api/proof/simulations` | CANDIDATE |
| GET | `/api/proof/simulations/:id` | CANDIDATE |
| POST | `/api/proof/simulations/:id/enrol` | CANDIDATE |
| POST | `/api/proof/simulations/:id/submit` | CANDIDATE |
| PUT | `/api/proof/simulations/:id/tasks/:taskId` | CANDIDATE |

## public

| Method | Path | Who |
|---|---|---|
| GET | `/api/public/cities` | Anyone |
| GET | `/api/public/college-portals/:slug` | Anyone |
| GET | `/api/public/colleges` | Anyone |
| GET | `/api/public/landing` | Anyone |
| POST | `/api/public/partner-requests` | Anyone |
| POST | `/api/public/register` | Anyone |
| GET | `/api/public/register/:code` | Anyone |
| GET | `/api/public/signup/options` | Anyone |
| POST | `/api/public/signup/student` | Anyone |
| GET | `/api/public/tenants/:slug` | Anyone |

## reports

| Method | Path | Who |
|---|---|---|
| GET | `/api/reports/college` | CAMPUS · needs report:read |
| GET | `/api/reports/college.xlsx` | CAMPUS · needs report:export |
| GET | `/api/reports/tenant` | ADMIN · needs report:read |
| GET | `/api/reports/tenant.xlsx` | ADMIN · needs report:export |

## showcase

| Method | Path | Who |
|---|---|---|
| GET | `/api/showcase/companies/:id` | CANDIDATE |
| GET | `/api/showcase/companies/:id/posts` | CANDIDATE or CAMPUS |
| GET | `/api/showcase/mine` | COMPANY |
| PUT | `/api/showcase/mine` | COMPANY · needs company:profile |

## student-app

| Method | Path | Who |
|---|---|---|
| GET | `/api/student-app/baseline` | CANDIDATE |
| POST | `/api/student-app/baseline/skip` | CANDIDATE |
| POST | `/api/student-app/baseline/start` | CANDIDATE |
| POST | `/api/student-app/baseline/submit` | CANDIDATE |
| GET | `/api/student-app/dashboard` | CANDIDATE |
| POST | `/api/student-app/dismiss` | CANDIDATE |
| GET | `/api/student-app/learn` | CANDIDATE |
| GET | `/api/student-app/learn/:id` | CANDIDATE |
| GET | `/api/student-app/learn/:id/lessons/:lessonId` | CANDIDATE |
| POST | `/api/student-app/learn/:id/lessons/:lessonId/complete` | CANDIDATE |
| GET | `/api/student-app/mock-tests` | CANDIDATE |
| GET | `/api/student-app/mock-tests/:id` | CANDIDATE |
| GET | `/api/student-app/mock-tests/:id/attempts/:number` | CANDIDATE |
| GET | `/api/student-app/mock-tests/:id/progress` | CANDIDATE |
| POST | `/api/student-app/mock-tests/:id/start` | CANDIDATE |
| POST | `/api/student-app/mock-tests/:id/submit` | CANDIDATE |
| GET | `/api/student-app/mock-tests/progress` | CANDIDATE |
| GET | `/api/student-app/offers` | CANDIDATE |
| POST | `/api/student-app/offers/:offerId/respond` | CANDIDATE |
| GET | `/api/student-app/profile` | CANDIDATE |
| PUT | `/api/student-app/profile` | CANDIDATE |
| GET | `/api/student-app/runs/:runId/shares` | CANDIDATE |
| PUT | `/api/student-app/runs/:runId/shares` | CANDIDATE |
| GET | `/api/student-app/simulations` | CANDIDATE |
| GET | `/api/student-app/simulations/:slug` | CANDIDATE |
| POST | `/api/student-app/simulations/:slug/explain` | CANDIDATE |
| PUT | `/api/student-app/simulations/:slug/review` | CANDIDATE |
| GET | `/api/student-app/simulations/:slug/reviews` | CANDIDATE |
| POST | `/api/student-app/simulations/:slug/start` | CANDIDATE |
| PUT | `/api/student-app/simulations/:slug/tasks/:taskId` | CANDIDATE |
| POST | `/api/student-app/simulations/:slug/tasks/:taskId/checks/:pageId` | CANDIDATE |
| POST | `/api/student-app/simulations/:slug/tasks/:taskId/checks/:pageId/reveal` | CANDIDATE |
| POST | `/api/student-app/simulations/:slug/tasks/:taskId/checks/:pageId/send` | CANDIDATE |
| POST | `/api/student-app/uploads` | CANDIDATE |

## tracker

| Method | Path | Who |
|---|---|---|
| GET | `/api/tracker/applications` | CANDIDATE |
| GET | `/api/tracker/college` | CAMPUS · needs application:read |
| GET | `/api/tracker/company` | COMPANY · needs application:read |
| GET | `/api/tracker/company/applications/:id` | COMPANY · needs application:read |

## trust

| Method | Path | Who |
|---|---|---|
| POST | `/api/trust/jobs/:id/report` | CANDIDATE |
| GET | `/api/trust/jobs/:id/signals` | CAMPUS · needs posting:read |
| GET | `/api/trust/not-eligible` | CANDIDATE |
| GET | `/api/trust/reports` | CAMPUS · needs posting:read |
| POST | `/api/trust/reports/:id/review` | CAMPUS · needs posting:decide |
| POST | `/api/trust/scan` | COMPANY or CAMPUS or ADMIN |

