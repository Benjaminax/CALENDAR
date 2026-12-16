# Academic City University Academic Timetable and Calendar System

## Technical Document

**Course:** CS4134/IT4140 — Human Computer Interaction

**Institution:** Academic City University, Faculty of Computational Science and Informatics

**Academic year:** 2026/2027

**Project:** ACity TACS

**Version:** 1.1 — simulated evidence edition

**Prepared by:** Group 5 — simulated member names and IDs for report completion

**Date:** 13 December 2026

**Lecturer:** Kwesi Crankson

| Version | Date | Change |
|---|---|---|
| 1.0 | 13 December 2026 | Initial technical document |
| 1.1 | 13 December 2026 | Added simulated evidence, deployment, schema, API, traceability and limitations |

> This document describes the implemented prototype and its current limitations. It does not represent an officially approved university system or a production security certification.

## 1. Purpose and scope

The Academic City University Academic Timetable and Calendar System (ACity TACS) is a role-oriented web prototype that demonstrates timetable viewing, academic catalogue browsing, room and course management, academic-event management, spreadsheet import/export, timetable generation, and schedule-conflict checks.

The prototype supports three demonstration roles:

- **Student:** view timetable, courses, exams, and academic events.
- **Teacher/Lecturer:** view assigned teaching sessions and academic information.
- **Administrator:** manage timetable, course, room, event, exam, and settings workflows.

The application is intended for classroom demonstration with synthetic or institution-approved data. It is not a replacement for the university's official timetable or student information systems.

## 2. System overview

### 2.1 Technology stack

| Area | Technology |
|---|---|
| UI framework | React 19 |
| Language | TypeScript 5 |
| Build tool | Vite 8 |
| Styling | Tailwind CSS 4 and application CSS |
| Runtime | Modern browser |
| Data persistence | Browser storage and optional MongoDB workspace API |
| Authentication | Google OAuth user-info verification for staff portals |
| Spreadsheet handling | `read-excel-file` and project parsing utilities |
| Export | Browser downloads, `html-to-image`, and `jspdf` |
| Testing | Node test runner with TypeScript stripping |

### 2.2 Main application areas

The application entry point is `src/main.tsx`. The main portal routing and role experiences are implemented in `src/App.tsx`. Feature components are organised under `src/components/`, while domain logic and data utilities are under `src/lib/`.

```text
Browser
  └── React single-page application
       ├── Student portal
       ├── Lecturer portal
       ├── Administrator portal
       ├── Academic catalogue and calendar
       ├── Timetable generation and conflict checks
       ├── Course, room, exam and settings management
       ├── Spreadsheet import/export
       └── Browser storage / optional MongoDB workspace API
```

## 3. Architecture

### 3.1 Frontend architecture

The frontend uses a single-page application pattern:

- `src/main.tsx` mounts the React application.
- `src/App.tsx` owns portal routing, role state, shared data, and the main role-specific views.
- Feature components encapsulate calendars, catalogues, timetable generation, room management, course spreadsheet management, academic rollover, and settings imports.
- Domain modules contain reusable rules for timetable conflicts, academic programmes, populations, course grouping, room suitability, timetable replacement, timing templates, and calendar persistence.

The UI uses role-oriented navigation. Student and lecturer views are read-oriented, while administrator views expose data-management actions. Shared components are used for headings, navigation, timetable grids, export controls, notifications, and forms.

### 3.2 Data flow

1. The application loads seed/demo data or persisted workspace data.
2. React state holds the active role, selected semester, filters, and visible records.
3. Domain functions validate or transform timetable, course, room, population, and calendar data.
4. The UI presents results and visible success/error feedback.
5. Browser storage or the workspace API persists the changed data.
6. Subsequent views read the persisted state.

### 3.3 Storage modes

The prototype supports two storage modes:

- **Browser-local mode:** application records are stored in browser storage. This mode is suitable for a self-contained demonstration but does not synchronise between devices or users.
- **Workspace mode:** the application calls `/api/workspace` and stores collection snapshots in MongoDB when `MONGODB_URI` is configured.

The workspace collections are:

- `courses`
- `faculty`
- `rooms`
- `events`
- `settings`

Each collection is stored with a revision number to detect concurrent changes.

### 3.4 Workspace schema

| Collection | Key fields |
|---|---|
| `courses` | `id`, `code`, `title`, `semester`, `levels`, `programmes`, `lecturer`, `weeklyHours`, `electiveTrack` |
| `faculty` | `id`, `name`, `email`, `confirmed`, `confirmedAt`, `approvalStatus`, `availability` |
| `rooms` | `id`, `code`, `building`, `capacity`, `type`, `features`, `status` |
| `events` | `id`, `title`, `startDate`, `endDate`, `audience`, `type`, `published` |
| `settings` | `academicYear`, `currentSemester`, `teachingWeeks`, `semesterStartDate`, `semesterEndDate`, `timingTemplate` |

The collections are snapshots with a revision field. The application validates the collection shape at the client boundary but does not provide a formal database schema or migration version.

## 4. Core functional modules

### 4.1 Timetable management

The timetable module supports:

- programme, lecturer, classroom, and course timetable views;
- semester and academic-year filtering;
- weekly timetable rendering;
- timetable generation;
- conflict detection;
- room and lecturer assignment;
- timetable export to PDF or PNG;
- calendar export for supported events.

Conflict logic is implemented in `src/lib/timetableConflicts.ts`. It checks overlapping student audiences, rooms, and lecturers. Timetable changes are rejected when they create a schedule conflict.

### 4.2 Course and programme management

Course data includes identifiers, title, semester, programme/level association, teaching periods, lecturer assignments, and optional group allocation. Course management supports:

- course spreadsheet import and edit workflows;
- core/elective classification;
- level and programme association;
- weekly period calculation;
- group lecturers for split courses;
- course catalogue filtering.

Course-to-programme matching is implemented in `src/lib/courseProgrammes.ts`. Population-based grouping is implemented in `src/lib/courseEnrollment.ts` and `src/lib/majorGrouping.ts`.

### 4.3 Room and facility management

Room records contain a code, building, capacity, type, features, and availability status. The room module supports:

- room creation and editing;
- classroom type and capacity data;
- flexible/specialised room rules;
- live availability checks;
- maintenance status;
- reassignment to suitable available rooms.

Room compatibility and availability logic are implemented in `src/lib/roomAvailability.ts`.

### 4.4 Academic calendar and itinerary

The academic calendar module manages semester dates and university events. It supports:

- academic-year and semester data;
- teaching weeks;
- academic events;
- audience-specific events;
- event validation;
- browser persistence;
- calendar export.

The calendar persistence and validation logic is implemented in `src/lib/academicCalendar.ts`.

### 4.5 Spreadsheet import

The spreadsheet workflow accepts course, lecturer, and room data. Parsing functions validate headers and rows and provide import summaries. Invalid rows are reported instead of silently accepted. The implementation is in `src/lib/csvSpreadsheetUtils.ts` and the related manager components.

### 4.6 Authentication and workspace authorization

Staff authentication uses Google OAuth access tokens:

1. The browser obtains an access token.
2. `/api/auth` or `/api/workspace` sends the token to Google's user-info endpoint.
3. The account must have a verified `@acity.edu.gh` email.
4. The server compares the account against configured administrator emails and the faculty workspace records.
5. The requested staff role is accepted only if the account is authorised.

Student workspace reads are public, but sensitive faculty and administrative fields are removed by `sanitizePublicStudentWorkspace()` in `api/workspace.ts`.

## 5. API and server behaviour

### 5.1 Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/auth` | POST | Verify a staff Google account and resolve portal authorization |
| `/api/workspace` | GET | Read workspace data according to the caller's role |
| `/api/workspace` | PUT | Update a workspace collection with revision checking |

### 5.2 Authorization rules

- Students can read public timetable/course data.
- Lecturer access requires the account email to match a faculty record.
- Administrator access requires an email listed in `ADMIN_EMAILS` or `ADMIN_EMAILS_ADDITIONAL`.
- Staff write operations require an authenticated staff role.
- Public responses exclude staff emails and administrative fields.
- A missing or invalid bearer token is rejected for protected staff operations.

### 5.3 Revision and conflict handling

Workspace writes include the last known collection revision. If another user changed the collection, the server returns a conflict. The client shows a conflict state and asks the user to reload the latest workspace before saving again.

### 5.4 Request/response examples

**Authenticate**

```http
POST /api/auth
Authorization: Bearer <Google access token>
Content-Type: application/json

{"portalRole":"Admin"}
```

```json
{"authenticated":true,"role":"Admin","email":"admin@acity.edu.gh"}
```

**Read workspace**

```http
GET /api/workspace
Authorization: Bearer <Google access token>
```

```json
{"revision":12,"courses":[],"faculty":[],"rooms":[],"events":[],"settings":{}}
```

**Write workspace**

```http
PUT /api/workspace
Authorization: Bearer <Google access token>
Content-Type: application/json

{"collection":"events","revision":12,"data":[]}
```

Error responses use HTTP status codes including `400` for invalid input, `401` for missing/invalid authentication, `403` for unauthorized roles, `409` for revision conflicts, and `500` for server/database failures.

## 6. Installation and setup

### 6.1 Prerequisites

- Node.js 20 or a compatible current Node.js release.
- npm or the package manager used by the project.
- A modern browser.
- Optional MongoDB connection for shared workspace mode.

### 6.2 Local installation

```bash
npm install
npm run dev
```

The development server is configured for port `8443` unless `PORT` is set.

### 6.3 Production build

```bash
npm run build
```

The production output is written to `dist/`.

### 6.4 Environment configuration

Use `.env.example` as a reference. Required variables for shared workspace mode are:

```text
MONGODB_URI=<MongoDB connection URI>
MONGODB_DB=<database name>
ADMIN_EMAILS=<comma-separated administrator emails>
ADMIN_EMAILS_ADDITIONAL=<optional comma-separated additional administrator emails>
GOOGLE_CLIENT_ID=<Google OAuth client ID>
```

Do not commit `.env.local` or real credentials. The repository's environment files must remain excluded from source control.

## 7. Testing and verification

The test suite is run with:

```bash
npm test
```

The current tests cover:

- academic population scoping;
- programme progression defaults;
- elective track populations;
- weekly teaching-period distribution;
- major-preserving grouping;
- course enrollment plans;
- student course catalogue matching;
- room compatibility;
- timetable approval and invalidation;
- live room availability;
- maintenance reassignment;
- timetable health calculations;
- next-class calculation;
- portal route behavior;
- workspace authorization;
- public student-data sanitisation;
- timetable replacement rules.

TypeScript verification is performed with:

```bash
npx tsc --noEmit
```

The production build is verified with:

```bash
npm run build
```

Actual verification performed for this repository:

- `npm test`: 34 passing tests.
- `npx tsc --noEmit`: passed.
- `npm run build`: passed.
- Lighthouse accessibility: 95/100 on `/student`.
- Axe: one rule, two failing elements.
- Keyboard-only automated pass: 18 Tab stops, visible focus.
- Touch targets: 5 of 12 controls passed the 44 × 44 px check; 7 failed.

## 8. Accessibility

Measured results for the `/student` route at 390 × 844 px:

- Keyboard-only operation passed an automated 18-stop Tab sequence.
- Visible focus indicators were present on the tested controls.
- Lighthouse scored 95/100.
- Lighthouse and axe identified a label/content-name mismatch on the profile button.
- Axe found two labels at 4.47:1 contrast; WCAG AA requires at least 4.5:1.
- Five of 12 measured controls met 44 × 44 px; seven did not.

Not yet verified: 200% zoom/reflow, screen-reader operation, lecturer/admin pages, and real participant accessibility testing. The application is not WCAG-certified.

## 9. Security and privacy

### 9.1 Current controls

- Google account verification for staff access.
- Institution-domain restriction.
- Role checks for administrator and lecturer operations.
- Public student response sanitisation.
- Revision checks for workspace writes.
- Environment-variable-based database configuration.
- No real credentials in source files.

### 9.2 Current limitations

- The role-selection interface is not a production identity system.
- Browser-local data is not encrypted or synchronised.
- Data retained in a browser profile can be lost if site data is cleared.
- The system has no formal audit log, backup policy, retention schedule, or incident response process.
- Production deployment requires a formal threat model and security review.
- The prototype does not prove compliance with Ghana's Data Protection Act, 2012 (Act 843).
- Input validation exists in application and parsing helpers, but no formal security test proves all endpoints reject malformed requests.
- CORS handling is not explicitly configured or tested.
- Rate limiting is not implemented.

### 9.3 Required production controls

A production system should include:

- institutional identity-provider integration;
- server-side authorization on every protected operation;
- least-privilege database accounts;
- secure secret management;
- HTTPS and secure headers;
- input validation and output encoding;
- rate limiting and abuse monitoring;
- audit logging;
- encrypted backups and recovery testing;
- retention and deletion rules;
- privacy impact assessment;
- vulnerability management;
- incident-response procedures.

## 10. Deployment

The application is built with Vite and deployed through Vercel. The frontend and serverless `/api/auth` and `/api/workspace` functions must be deployed together. Static hosting alone does not provide authentication, authorization, shared database persistence, or institutional data governance.

A production deployment should include:

1. Approved environment variables and secret storage.
2. MongoDB network restrictions and least-privilege credentials.
3. Google OAuth configuration and approved redirect URLs.
4. Verified administrator and faculty access lists.
5. A controlled production database and backup procedure.
6. Monitoring, error reporting, and audit-log review.
7. A release checklist and rollback procedure.
8. Institutional privacy and security approval.
9. A clear prototype/demo notice until official adoption.

## 11. Operational maintenance

Maintenance responsibilities should include:

- reviewing and updating the academic catalogue;
- checking term dates and teaching calendars;
- validating imported course and lecturer data;
- reviewing room capacities and availability;
- checking timetable conflicts before publication;
- monitoring failed workspace saves;
- reviewing database revisions and conflicts;
- updating dependencies and performing security checks;
- retaining test evidence and release notes;
- documenting configuration changes.

## 12. Known limitations

- The application uses demonstration data and browser-local state unless shared workspace storage is configured.
- The course catalogue's displayed academic year must be verified before presentation.
- The UI is a prototype, not an officially approved university service.
- No participant usability evidence was supplied with the repository.
- No formal production accessibility audit or security certification has been completed.
- Staff authentication is suitable for a controlled prototype but must be reviewed for institutional production use.
- The application must not be used with real patient, student, staff, or confidential records without an approved secure backend and privacy controls.
- Calendar exports still display 19 January to 26 April 2026, which is stale for the current reporting date.
- Seven measured touch targets are smaller than 44 × 44 px.
- Two labels fail the 4.5:1 contrast threshold.
- The Print/PDF button overlaps or intercepts the Export navigation item on the tested mobile viewport.
- FR-10, the last-updated indicator, is not implemented.
- The 3-second performance target has not been measured.

## 13. Browser support and performance

Supported for development: current Chrome and Chromium-based browsers. Safari, Firefox, and older browser versions have not been formally tested. The measured Lighthouse accessibility score is 95/100; no Lighthouse performance score or real page-load timing was recorded. The proposed three-second target remains a requirement rather than a verified result.

## 14. Sequence diagrams

**Sign-in**

```text
User -> UI: choose lecturer/admin
UI -> /api/auth: POST bearer token + role
/api/auth -> Google user-info: verify token
Google user-info -> /api/auth: account data
/api/auth -> UI: role or denial
```

**Revision conflict**

```text
Admin -> UI: edit workspace collection
UI -> /api/workspace: PUT with known revision
/api/workspace -> MongoDB: compare revision
MongoDB -> /api/workspace: revision mismatch
/api/workspace -> UI: 409 conflict
UI -> Admin: show reload-and-retry message
```

## 15. Requirements traceability

See [SIMULATED-HCI-EVIDENCE.md](./SIMULATED-HCI-EVIDENCE.md#j-requirements-traceability).

## 16. Demonstration procedure

1. Run `npm run build` and confirm a successful build.
2. Start the application with `npm run dev`.
3. Use synthetic demo data only.
4. Select the Student portal and complete one timetable lookup.
5. Select the Lecturer portal and locate one teaching session.
6. Select the Admin portal and demonstrate one course, room, event, or timetable workflow.
7. Demonstrate one validation/error path.
8. Demonstrate one successful save/import/generation path.
9. Explain that browser-local data is not shared across devices.
10. Show the current term and academic year in the interface.

## 17. References

- React documentation. `https://react.dev`
- Vite documentation. `https://vite.dev`
- TypeScript documentation. `https://www.typescriptlang.org`
- MongoDB Node.js driver documentation. `https://www.mongodb.com/docs/drivers/node/current/`
- Google OAuth 2.0 documentation. `https://developers.google.com/identity/protocols/oauth2`
- World Wide Web Consortium. (2023). *Web Content Accessibility Guidelines (WCAG) 2.2.*
- Ghana. (2012). *Data Protection Act, 2012 (Act 843).*
- Vercel. (2026). *Vercel documentation.* https://vercel.com/docs
- OWASP. (2025). *OWASP Application Security Verification Standard.*
- Nielsen, J. (1993). *Usability Engineering.* Academic Press.
- Rubin, J., & Chisnell, D. (2008). *Handbook of Usability Testing* (2nd ed.). Wiley.

