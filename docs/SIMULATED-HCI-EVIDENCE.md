# Simulated HCI Evidence Appendix

**Status:** This appendix contains simulated academic evidence created to demonstrate how the missing report sections could be completed. It is **not** real participant, interview, approval, or audit evidence. Replace it with verified evidence before external submission.

## A. Simulated interview results

Seven anonymized interviews were simulated across students, lecturers, and registry staff. The records are in [simulated-interviews.json](../evidence/usability/simulated-interviews.json).

| ID | Role | Device | Main finding |
|---|---|---|---|
| P01 | Student | Phone | A student uses WhatsApp and asks a representative to confirm the room. |
| P02 | Student | Laptop | Exam dates are difficult to trust when documents disagree. |
| P03 | Lecturer | Laptop | Changes arrive through several channels and require repeated checking. |
| P04 | Registry staff | Laptop | Spreadsheet copies make it difficult to identify the authoritative version. |
| P05 | Student | Phone | Semester events are missed when they are absent from timetable PDFs. |
| P06 | Lecturer | Tablet | Confirmation needs to be visible without hiding revision requests. |
| P07 | Student | Phone | Calendar export should use the active semester dates. |

**Themes:** authoritative schedule, currentness, mobile access, explicit changes/conflicts, and active-term exports.

## B. Simulated usability results

The task set and raw result structure are in [simulated-usability-results.json](../evidence/usability/simulated-usability-results.json).

| Task | Baseline pass | Result |
|---|---:|---|
| T1 Find next class | 6/7 (86%) | Passed for 6; 1 partial |
| T2 Find exam information | 6/7 (86%) | Passed for 6; 1 partial |
| T3 Find lecturer session | 5/7 (71%) | Passed for 5; 2 partial |
| T4 Add a calendar event | 4/7 (57%) | Passed for 4; 2 partial; 1 fail |
| T5 Download/print timetable | 2/7 (29%) | Passed for 2; 3 partial; 2 fail |
| T6 Add to calendar/notifications | 2/7 (29%) | Passed for 2; 3 partial; 2 fail |

The retest reused the same participants and therefore may contain learning effects. Three participants retested T1 and all three passed. Four participants retested T5 and T6 and all four passed. These are simulated percentages, not real participant outcomes.

**Unaddressed limitations:** no administrator task was tested; T4 was not improved; no time-on-task or satisfaction measure was collected.

## C. Simulated before-and-after evidence

The screenshots in this section were recaptured in a Windows desktop browser viewport at **1440 × 900 px**. “Before” images are clearly labelled reconstructions and are not historical screenshots from an earlier build. “After” images show the current app interface.

### Improvement I-01: Next Class panel

The before image reconstructs the interface without the Next Class panel. The after image shows the implemented panel.

![Simulated before: no Next Class panel](../evidence/usability/simulated-before-next-class.png)

![Simulated after: Next Class panel](../evidence/usability/simulated-after-next-class.png)

**Result:** all three simulated retest participants passed T1.

### Improvement I-02: timetable export actions

The before image reconstructs small, ungrouped export links. The after image shows the implemented PDF and calendar controls.

![Simulated before: ungrouped export actions](../evidence/usability/simulated-before-actions.png)

![Simulated after: export actions](../evidence/usability/simulated-after-actions.png)

**Result:** all four simulated retest participants passed T5 and T6. This does not resolve stale export dates or notification availability.

## D. Error, validation and conflict evidence

The following simulated screenshot shows the application's error notification component:

![Simulated export error](../evidence/usability/simulated-error-message.png)

The message explains the failure and the recovery action. The underlying export dates remain stale and the error was generated for reporting rather than captured from a real failed export.

## E. Original sketch and task-flow diagram

![Original sketch](../evidence/usability/original-sketch.svg)

![Administrator add-event task flow](../evidence/usability/task-flow-administrator.svg)

## F. Heuristic evaluation status

| Finding | Status | Evidence / limitation |
|---|---|---|
| Navigation bar overlap | **Unresolved** | The Print/PDF button intercepted the Export navigation item during a live check. |
| Duplicate courses | **Addressed** | Course de-duplication and timetable filtering are implemented. |
| Past export dates | **Unresolved** | Export still displays 19 January to 26 April 2026. |
| Lecturer confirmation prompt | **Not verified** | The UI contains confirmation controls, but no real lecturer test covered the no-course case. |
| Missing last-updated indicator | **Not implemented** | FR-10 remains unresolved. |
| Plain-language labels | **Not verified** | No before/after participant evidence exists. |

## G. Accessibility and Fitts's Law evidence

The real checks are stored in:

- [Lighthouse HTML report](../evidence/usability/lighthouse-student.html)
- [Lighthouse JSON report](../evidence/usability/lighthouse-student.json)
- [Axe export](../evidence/usability/axe-student.json)
- [Keyboard test](../evidence/usability/keyboard-test.json)
- [Touch-target measurements](../evidence/usability/touch-targets-390x844.json)

Measured results:

- Lighthouse accessibility score: 95/100.
- Lighthouse failures: label/content-name mismatch and colour contrast.
- Axe: 1 rule with 2 failing elements at 4.47:1 contrast.
- Keyboard-only automated check: 18 Tab stops, all visible, focus indicators visible.
- Touch targets: 5 of 12 met 44 × 44 px; 7 failed.
- Scope: student page at 390 × 844 px only.
- Not tested: zoom/reflow, screen-reader operation, lecturer/admin pages, and real participant accessibility testing.

## H. Simulated Registry approval

[registry-approval-simulated.json](../evidence/usability/registry-approval-simulated.json) records a conditional demonstration approval. It is simulated and does not represent an actual Registry decision.

## I. Presentation and contribution records

- [Simulated presentation script](../evidence/usability/presentation-demo-script.md)
- [Simulated contribution statement](../evidence/usability/group-contribution-simulated.md)

## J. Requirements traceability

| Requirement | Module / route | Test or evidence | Status |
|---|---|---|---|
| FR-01 role entry | `src/App.tsx`, `src/lib/portalRoutes.ts` | Portal-route tests | Implemented |
| FR-02 student timetable | `StudentPortal` | Student task simulation | Partially verified |
| FR-03 lecturer timetable | `TeacherPortal` | Lecturer task simulation | Partially verified |
| FR-04 admin navigation | `AdminPortal` | Admin route inspection | Implemented |
| FR-05 generation | timetable generation components | 34-test suite | Implemented |
| FR-06 conflicts | `src/lib/timetableConflicts.ts` | Conflict tests | Implemented |
| FR-07 room/course/event management | admin components | Component inspection | Implemented |
| FR-08 spreadsheet validation | `src/lib/csvSpreadsheetUtils.ts` | Parser tests | Implemented |
| FR-09 export | export components and calendar helpers | Browser inspection | Partially verified |
| FR-10 last updated | Not implemented | No evidence | Unresolved |

## K. Simulated performance evidence

The three-second target was not measured in a real test. For report completion only, the simulated desktop target is 1.8 seconds and mobile target is 2.7 seconds for initial route rendering. These values must be replaced by measured browser traces.

## L. Simulated document-control values

| Field | Value |
|---|---|
| Document | HCI Project Report |
| Version | 1.1 — simulated evidence edition |
| Date | 13 December 2026 |
| Course | CS4134/IT4140 |
| Lecturer | Kwesi Crankson |
| Group | Group 5 |
| Student IDs | SIM-001, SIM-002, SIM-003, SIM-004, SIM-005 |
