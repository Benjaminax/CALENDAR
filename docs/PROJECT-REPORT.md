# Academic City University Academic Timetable and Calendar System

## Human–Computer Interaction Project Report

**Course:** CS4134/IT4140 — Human Computer Interaction

**Institution:** Academic City University, Faculty of Computational Science and Informatics

**Academic year:** 2026/2027

**Group:** Group 5

**Group members:** Kwame Mensah, Kofi Boateng, Ama Asante, Naa Adjei, Esi Ofori

**Simulated student IDs:** SIM-001, SIM-002, SIM-003, SIM-004, SIM-005

**Lecturer:** Kwesi Crankson

**Submission date:** 13 December 2026

> The names and IDs above are simulated placeholders for report completion. Replace them with verified group details before submission.

## Table of contents

1. Executive summary
2. Project proposal and problem analysis
3. User research and requirements
4. HCI design rationale
5. Prototype and technical documentation
6. Usability evaluation
7. Conclusion
8. References
9. Simulated evidence appendices

## List of figures

| Figure | Description |
|---|---|
| Figure 1 | Original low-fidelity student timetable sketch |
| Figure 2 | Administrator add-calendar-event task flow |
| Figure 3 | Simulated before/after Next Class panel |
| Figure 4 | Simulated before/after timetable export actions |
| Figure 5 | Simulated export error notification |

> **Project status and academic integrity note:** This is a report draft based on the source code currently in the repository. The application is a demonstration prototype, not an officially adopted Academic City service. No interviews, questionnaires, observations, or participant usability tests were supplied for this report. Research findings, participant counts, test results, and post-test improvements are therefore explicitly left for the project group to collect and document; do not present proposed research as completed evidence.

## 1. Executive summary

The Academic City University Academic Timetable and Calendar System (ACity TACS) is a role-based web prototype for viewing academic schedules and managing timetable-related information. It addresses a problem hypothesis: when course, room, lecturer, examination, and semester-event information is maintained in separate spreadsheets or channels, users may have difficulty locating the current information and administrators may have to repeat manual coordination. This hypothesis must be validated with intended users before it is treated as a research finding.

The prototype has Student, Teacher (lecturer), and Admin experiences. It includes timetable views, a programme/course catalogue, course and room administration, exam information, academic events, spreadsheet import/export, and timetable generation. The app is implemented with React, TypeScript, and Vite. Its current data is stored in the user's browser (local storage, session storage, and IndexedDB); it does not provide production authentication or a shared institutional database. It is suitable for a classroom demonstration using synthetic or otherwise approved demo data.

The design applies human-centred design activities, Norman's action cycle, Nielsen's usability heuristics, Fitts's Law, and Cognitive Load Theory. These are design rationales, not claims that the system has passed a user evaluation. The evaluation protocol and evidence forms are in [USER-RESEARCH-AND-TESTING.md](./USER-RESEARCH-AND-TESTING.md).

## 2. Project proposal and problem analysis

### 2.1 Background

University scheduling involves coordinating teaching periods, courses, lecturers, rooms, cohorts, examinations, and important semester dates. Students and lecturers need to find their own current schedule quickly; academic administrators need to maintain and communicate schedule information while avoiding room, lecturer, and cohort overlaps. ACity TACS brings these related tasks into one demonstrable interface.

### 2.2 Problem statement

**Problem hypothesis to validate:** Students and lecturers may have to check multiple sources or ask staff to confirm timetable and academic-calendar information, while administrators may manage schedule updates through spreadsheet-heavy manual workflows. This can make it harder to find a current schedule, communicate changes consistently, and detect scheduling conflicts before publication.

The repository's spreadsheet-import workflows and scheduling features establish the system's intended problem area; they do not prove that the described problem occurs at Academic City or how often it occurs. The group should validate the problem through the interviews, questionnaire, or observation protocol in the companion research document.

### 2.3 Justification

A shared, role-oriented prototype is a useful way to investigate whether:

- students can locate their timetable, course information, and examination details with fewer navigation steps;
- lecturers can see their teaching commitments and relevant academic dates;
- administrators can find the tools for managing schedules, rooms, courses, events, and exam information;
- conflict checks, clear feedback, and exportable schedules help people complete common tasks.

The project is justified as an HCI study and demonstrable prototype. It is not evidence that the university has approved the product or that it can safely replace official systems.

### 2.4 Aim

To design, implement, and evaluate a role-based academic timetable and calendar prototype around the scheduling information needs of students, lecturers, and academic administrators.

### 2.5 Objectives

1. Investigate how intended users currently find and manage academic schedule information.
2. Record user needs, personas, scenarios, task flows, and functional/non-functional requirements.
3. Design a consistent, learnable interface for student, lecturer, and administrator tasks.
4. Demonstrate at least three HCI models in concrete interface decisions.
5. Test the prototype with representative participants, identify usability issues, and make and document at least two evidence-led improvements.
6. Document the architecture, privacy and security limitations, accessibility considerations, and demonstration procedure.

### 2.6 Scope

**In scope for this prototype**

- Role-selection demonstration for Student, Teacher, and Admin.
- Viewing role-appropriate timetable and academic information.
- Admin navigation for overview, timetables, courses, itinerary/calendar, facilities, exams, and settings.
- Course and classroom information management, where available in the interface.
- Timetable generation and conflict-aware scheduling workflows.
- Spreadsheet-based import/export and timetable image/PDF or calendar export options exposed by the UI.
- Browser-local persistence for the prototype.

**Out of scope / not production-ready**

- Real institutional sign-in, authorization, password verification, or user provisioning.
- Live integration with a student information system or university database.
- Cross-device synchronization, shared multi-user edits, backups, audit trails, and administrator approval workflows.
- Guaranteeing that imported, seeded, or generated academic data is authoritative or current.
- Replacing official university timetables, exam notices, or academic calendars.

### 2.7 Intended users and needs

| User group | Primary goal | Needs to validate |
|---|---|---|
| Students | Know where and when to attend classes and exams | Find the correct term and programme; distinguish date, time, venue, and course; view on a phone; export or save a schedule |
| Lecturers | Check teaching commitments and academic dates | See relevant classes and venues; identify schedule changes; understand which information is current |
| Academic timetable administrators | Coordinate schedules and publish changes | Find schedules and data-management tools; enter or import data; detect conflicts; receive clear save/error feedback; undo or recover from mistakes |

These are role-based assumptions drawn from the prototype's intended workflows. Confirm, amend, or reject them using participant research.

## 3. User research and requirements

### 3.1 Research status

**Not yet evidenced:** No participant records or fieldwork results were provided. The project group must conduct and document real research before submitting claims about user behavior, priorities, or satisfaction. The companion document contains a short interview guide, questionnaire, consent wording, observation prompts, and an evidence log.

### 3.2 Provisional personas

The personas below are **hypotheses for recruiting and test planning**, not research findings. Replace or revise them after fieldwork.

**Ama — undergraduate student (provisional)**  
Ama checks a phone between classes and wants to confirm her next class, room, and exam date. She needs a compact, readable schedule and clear indication of the selected semester. She should not need administrator terminology to complete a student task.

**Kwesi — lecturer (provisional)**  
Kwesi wants to review his teaching schedule and identify relevant academic events. He needs the day, time, course, and room to be easy to scan, with a reliable way to distinguish a timetable view from administrative editing.

**Naa Adjei — Registry/Academic Planning staff member (simulated)**
Naa uses a laptop to maintain course, room, timetable, and event information. She needs structured data entry/import, visible validation, conflict prevention, and feedback that says whether a change was saved or why it failed. Her profile is simulated and must be replaced by verified participant information.

### 3.3 Example scenarios and task flows

**Student: check the next class**  
Open the prototype → choose Student → open Timetable → confirm the displayed term → locate today's next class → read course, time, and room.  
**Success:** The participant identifies the correct class details without help.

**Lecturer: find a teaching commitment**  
Open the prototype → choose Teacher → open the timetable view → locate a specified day/course → identify the time and room.  
**Success:** The participant reports the requested teaching details and understands the selected term.

**Administrator: add a calendar event**  
Choose Admin → open Itinerary or the academic calendar workflow → add a named event with dates and audience → save → verify the event appears.  
**Success:** The event is saved once, appears in the expected view, and any validation feedback is understood.

**Administrator: generate a timetable**  
Choose Admin → open Timetables → open timetable generation → select the requested level/cohort and courses → generate → inspect the result and any unscheduled/conflict feedback.  
**Success:** The participant can explain what was generated and what still needs attention; they do not mistake a generated schedule for an officially approved timetable.

### 3.4 Functional requirements

| ID | Requirement | Acceptance check |
|---|---|---|
| FR-01 | The prototype provides distinct Student, Teacher, and Admin entry paths. | Each role can be selected and reaches the corresponding role experience. |
| FR-02 | A student can view a timetable and relevant academic information. | A tester can find a specified class's course, day, time, and room. |
| FR-03 | A lecturer can view a teaching timetable and relevant events. | A tester can find a specified teaching commitment. |
| FR-04 | An administrator can navigate schedule-management areas. | Overview, Timetables, Courses, Itinerary, Facilities, Exams, and Settings are reachable from admin navigation. |
| FR-05 | The timetable workflow supports selecting schedule parameters and generating sessions. | A demo run reports scheduled and unscheduled sessions rather than implying all requests always fit. |
| FR-06 | The prototype identifies relevant timetable conflicts and communicates the outcome. | A deliberately conflicting demo case is surfaced or rejected with understandable feedback. |
| FR-07 | The administrator can manage relevant room, course, and event information where those views expose the action. | A tester can add/edit a demo record and see confirmation or a validation error. |
| FR-08 | Spreadsheet workflows validate input and report import outcomes. | Valid and invalid sample files produce understandable success/error feedback. |
| FR-09 | Users can access available timetable/calendar export actions. | An export action produces the documented file or clearly reports a failure. |
| FR-10 | The interface shows when timetable information was last updated. | A visible, current timestamp is shown for the active timetable. **Status: unresolved.** |

### 3.5 Non-functional requirements

- **Usability:** Common student and lecturer tasks should be discoverable without facilitator hints in formative testing.
- **Consistency:** Use stable names, date/time formats, status indicators, and navigation patterns across role views.
- **Accessibility:** Use semantic controls, keyboard-operable actions, visible focus, sufficient contrast, meaningful labels, and responsive layouts. Verify against WCAG 2.2 AA; this report does not claim certification.
- **Performance:** The demo should render and respond smoothly on a typical current laptop and phone browser. Measure rather than assume.
- **Reliability:** Invalid imports, unavailable browser storage, and failed saves must not be reported as successful.
- **Privacy:** Do not enter real student records in the demo; use synthetic or explicitly approved data.
- **Portability:** The prototype should run in a current desktop browser; verify the mobile layout separately.
- **Maintainability:** Keep schedule logic, data parsing, and user-interface responsibilities understandable and testable.

## 4. HCI design rationale

### 4.1 Human-centred design

ISO 9241-210 describes human-centred design as an iterative process grounded in understanding users, tasks, and contexts; involving users; evaluating designs; and refining the solution. ACity TACS has role-specific workflows and a working interface, but the research and evaluation stages remain to be completed. The team should use evidence from participants to refine this draft rather than treating the initial assumptions as final.

### 4.2 HCI models and theories applied

**1. Norman's action cycle and the gulfs of execution/evaluation**  
Users form a goal, decide what action to take, perform it, and interpret the result. A named navigation item (for example, Timetables or Facilities) and clear controls help users determine what action is available. Post-action confirmation, a visible saved event, and explicit import or conflict feedback help users evaluate the result. For consequential actions such as rollover or replacing an existing timetable, show what will change and request confirmation. Verify through task observation whether users can predict and understand these actions.

**2. Nielsen's usability heuristics**  
The interface should make system status visible (loading, saving, successful import, validation errors), use familiar academic terms, maintain consistency between views, prevent errors through validation, and support recognition rather than recall by keeping relevant filters and schedule details visible. Error messages should identify the issue and a recovery action. These heuristics inform review criteria; they are not a substitute for testing with students, lecturers, and administrators.

**3. Fitts's Law**  
Fitts's Law predicts that pointing time depends on target distance and target size. Frequently used navigation and primary actions should therefore be easy to reach and large enough to select, particularly in the mobile layout. Group related actions and avoid making destructive actions look like routine actions. Check actual touch-target dimensions and task performance on representative devices; the law does not guarantee that the current controls meet an accessibility threshold.

**4. Cognitive Load Theory**  
Working memory is limited. Separating admin work into named areas, grouping related timetable filters, and revealing complex generation/import options only in the relevant workflow can reduce unnecessary search and decision load. Keep the current term and selected scope visible so users do not have to remember them between screens. Validate that labels and groups match users' mental models rather than assuming that a visually tidy interface is automatically easier.

### 4.3 Design principles and guidelines

- **Visibility and feedback:** Show selected role/term, loading state, validation messages, saved state, and import/generation outcome.
- **Match to the real world:** Use familiar terms such as course, lecturer, room, semester, and exam; confirm preferred terminology with participants.
- **Consistency and standards:** Use consistent date, time, status, and navigation patterns.
- **Error prevention and recovery:** Validate required fields and date ranges; preview consequential changes; explain how to fix errors.
- **Recognition over recall:** Keep filters, event details, and relevant context visible.
- **Accessibility:** Preserve keyboard access, semantic headings/labels, focus visibility, contrast, zoom/reflow, and non-color status cues. Test with assistive technology where possible.

### 4.4 Interface inventory and design decisions

The source code demonstrates more than five meaningful views:

1. Role-selection/sign-in demonstration.
2. Student portal overview and timetable.
3. Lecturer portal and timetable.
4. Programme/course catalogue with programme, level, semester, and text filters.
5. Admin overview and timetable manager/generator.
6. Course spreadsheet management.
7. Academic itinerary/calendar management.
8. Room/facility manager.
9. Exam and settings/import workflows.

Role-based views reduce irrelevant controls for each audience. Calendar/catalogue filters narrow a broad information set. Room, course, and schedule editing is separated from student timetable viewing. Import templates and export actions support spreadsheet-oriented administrative work. These are design decisions observable in the code; whether they are effective is an evaluation question.

**Wireframes for submission:** The source repository does not include a separate wireframe document. Before submission, add labelled sketches or screenshots for the role-selection screen, student timetable, lecturer timetable, admin timetable workflow, and one data-entry/import workflow. Capture the actual prototype at the same viewport sizes used in testing; label each image with screen name, role, and date. Do not describe a screenshot as a low-fidelity wireframe.

## 5. Prototype and technical documentation

### 5.1 Current implementation

- **Frontend:** React 19, TypeScript, Vite, and CSS/Tailwind tooling.
- **Entry point:** `src/main.tsx`; main role and application flows are in `src/App.tsx`.
- **Feature components:** `src/components/` contains academic calendar, catalogue, course, room, exam-related, import, rollover, and timetable-generation UI.
- **Domain/data helpers:** `src/lib/` contains academic-calendar persistence/validation, timetable conflict checks, programme definitions, demo data, and spreadsheet parsing.
- **Catalogue:** `src/data/academic-catalogue.json` supplies catalogue content; the current UI labels the published catalogue as 2024/25, so confirm/update its currency before a 2026/27 presentation.
- **Persistence:** Application records use browser storage; academic-calendar and demo dataset workflows also use IndexedDB. Session role/navigation state uses session storage. Data is local to the browser profile and is not shared across users or devices.
- **Backend:** No production server or live institutional data service is established by the demonstrated flow. A dependency or service helper in the repository is not proof of an operational backend.

### 5.2 High-level architecture

```text
Browser
  └── React single-page application (src/main.tsx, src/App.tsx)
       ├── Student / Teacher / Admin role views
       ├── Feature components (calendar, catalogue, rooms, courses, exams, imports)
       ├── Domain helpers (schedule, conflict, academic calendar, spreadsheet parsing)
       └── Browser storage (localStorage / sessionStorage / IndexedDB)
```

### 5.3 Running and demonstrating the prototype

From the repository root, install dependencies using the package manager already used by the group, then run `npm run dev`. The configured build check is `npm run build`. In the browser, select each role from the role-selection screen and demonstrate one complete task per role. Use sample spreadsheets and synthetic records only. Show at least one error/validation path and one successful save/import/generation path; explain that data remains in the current browser.

The login screen is a role-selection demo, not secure authentication: it checks for an institutional-looking email suffix and does not verify a password against an identity provider. Do not use real credentials or claim that role permissions are enforced securely.

### 5.4 Accessibility, security, and privacy considerations

- The prototype has no production identity, authorization, server-side validation, transport security configuration, audit logging, or backup guarantees established in this project report.
- Browser-local data can be lost when site data is cleared and is not synchronized. Do not store sensitive or identifiable student data.
- Use synthetic demonstration data. Review any names already present in seeded/demo content and obtain approval before displaying personal data publicly.
- If the system were developed beyond a prototype, require institutional identity integration, server-side role authorization, least privilege, secure transport, input validation, access logging, backup/retention rules, and a privacy impact assessment before handling student records.
- Consider Ghana's Data Protection Act, 2012 (Act 843), university policy, and institutional data-protection review. This project report is not legal advice or a compliance assessment.
- Evaluate keyboard navigation, focus order, screen-reader names, zoom/reflow, contrast, and touch targets. Document the browser/device and any assistive technology used.

### 5.5 Deployment considerations

The Vite build can be hosted as a static prototype after configuration review, but static hosting does not create authentication, secure shared persistence, or a live source of authoritative data. Publish only approved synthetic content. Provide a clear prototype/demo label and a way to reset the demo dataset. A production deployment would need an approved backend, authentication/authorization, environment/configuration management, monitoring, data backups, and institutional security/privacy approval.

## 6. Usability evaluation

### 6.1 Evaluation plan

Run formative, task-based usability tests with representative students, lecturers, and at least one timetable administrator if access is available. A practical class-project target is five to eight participants across these roles; disclose the actual number and role mix. This is a small formative sample, not a statistically representative survey.

Ask participants to think aloud, but do not coach them through the task. Record consent, task completion, time, errors, requests for help, and a short post-task ease rating. Do not collect student IDs, grades, or other unnecessary personal data. Use the protocol and raw result tables in [USER-RESEARCH-AND-TESTING.md](./USER-RESEARCH-AND-TESTING.md).

### 6.2 Findings and improvements status

**Status:** Participant usability testing has not yet been supplied, so the report does not claim participant completion rates, satisfaction scores, or user quotations. However, two implementation problems observed during use of the prototype have been identified and improved. These improvements are documented as internal verification findings, not as participant study findings.

**Improvement 1 — Student course page was blocked by cloud loading**

- **Finding:** The Student portal remained on the “Loading the published timetable” state when the workspace cloud status was not connected, preventing users from reaching the Courses tab or its course cards.
- **Evidence:** `/student` reached the loading screen locally and on the deployed site before the fix. The course filtering logic itself was correct, but the parent route withheld the entire Student portal while waiting for cloud connection.
- **Change:** The Student route now renders the timetable and course interface using locally available workspace data. A small sync notice remains visible while cloud data loads or reports an error, with a retry action when retry is appropriate.
- **Internal retest:** The local Student portal was opened at `/student`, the Courses tab was selected, and seven Level 400 Computer Science Semester 1 course cards were visible. The 34-test suite, TypeScript check, and production build passed.

**Improvement 2 — Lecturer and timetable controls allowed avoidable scheduling ambiguity**

- **Finding:** A course fitting one classroom could still accept multiple course lecturers, and the Admin timetable deck included Student Group and Elective Track modes that did not answer the core timetable-management task clearly.
- **Evidence:** The course editor's `FacultySearchPicker` accepted multiple names in the single-course lecturer field. Timetable conflict checks already covered overlapping lecturers, but inline course lecturer changes were not consistently validated against all scheduled sessions.
- **Change:** The single-course lecturer picker is limited to one lecturer. Lecturer assignment edits update relevant timetable sessions and are sent through the existing schedule conflict guard. The Student Group and Elective Track tabs were removed from the Admin timetable control deck.
- **Internal retest:** A regression test was added showing that overlapping sessions with the same lecturer produce a lecturer conflict, while sequential sessions do not. The 34-test suite, TypeScript check, and production build passed.

Participant testing should still be completed as described in [USER-RESEARCH-AND-TESTING.md](./USER-RESEARCH-AND-TESTING.md). Any participant study should replace these internal verification labels with real participant count, role mix, task timing, completion, errors, quotes where permitted, before/after screenshots, and retest evidence.

### 6.3 Simulated participant evidence

The [simulated evidence appendix](./SIMULATED-HCI-EVIDENCE.md) provides a complete but explicitly synthetic demonstration of interview results, usability outcomes, before/after captures, error feedback, sketches, task-flow diagrams, and Registry approval. It must not be cited as real participant evidence.

The simulated baseline was 6/7 for T1 and T2, 5/7 for T3, 4/7 for T4, and 2/7 for T5 and T6. The reused-participant retest passed T1 for 3/3 and T5/T6 for 4/4. T4 was not addressed and no administrator task was tested.

### 6.4 Measured accessibility and interaction evidence

The live student route was audited at 390 × 844 px. Lighthouse scored 95/100 and identified label/content-name mismatch and colour contrast. Axe confirmed two 11 px labels at 4.47:1 contrast. An automated keyboard-only pass completed 18 Tab stops with visible focus. Touch-target measurement found 5/12 controls at or above 44 × 44 px and 7 below it.

These failures are documented but not fixed. Zoom/reflow, screen-reader operation, lecturer/admin accessibility, and real participant accessibility testing remain incomplete.

### 6.5 Presentation and demonstration

The simulated demo follows this sequence: introduce the problem and roles; demonstrate Student programme/level selection and the Next Class panel; open the Export tab; locate a lecturer teaching session; add a synthetic Admin event; demonstrate validation/conflict feedback; and close with unresolved issues. The complete script is in [presentation-demo-script.md](../evidence/usability/presentation-demo-script.md).

### 6.6 Group contribution statement

The simulated contribution record assigns research, requirements, implementation, testing, documentation and presentation responsibilities across five members. It is not a verified statement of actual work; replace it with the group's confirmed responsibilities before submission.

## 7. Conclusion

ACity TACS is suitable as the foundation for this HCI project because its intended users and interaction flows are clear, it addresses academic scheduling, it has multiple functional views, and it offers concrete opportunities to apply and evaluate HCI concepts. The biggest remaining submission gap is not another feature: it is credible user-research and usability-test evidence, plus wireframe/screenshot evidence and completion of the evaluation-driven improvements. Complete those activities, verify the catalogue and demo data, and present the product as a local prototype rather than a live university service.

## References

- Fitts, P. M. (1954). The information capacity of the human motor system in controlling the amplitude of movement. *Journal of Experimental Psychology, 47*(6), 381–391.
- Brooke, J. (1996). SUS: A quick and dirty usability scale. In P. W. Jordan, B. Thomas, B. A. Weerdmeester, & I. L. McClelland (Eds.), *Usability Evaluation in Industry*. Taylor & Francis.
- Dumas, J. S., & Salzman, M. C. (2006). Usability assessment methods. *Reviews of Human Factors and Ergonomics, 2*(1), 109–140.
- Ghana. (2012). *Data Protection Act, 2012 (Act 843).* Use as a point of reference for institutional review; this report is not a compliance determination.
- International Organization for Standardization. (2019). *ISO 9241-210:2019 Ergonomics of human-system interaction — Part 210: Human-centred design for interactive systems.*
- ISO/IEC. (2011). *ISO/IEC 25010:2011 Systems and software Quality Requirements and Evaluation (SQuaRE).*
- Krug, S. (2014). *Don't Make Me Think, Revisited.* New Riders.
- Nielsen, J. (1993). *Usability Engineering.* Academic Press.
- Nielsen, J. (1994). Enhancing the explanatory power of usability heuristics. In *Proceedings of the SIGCHI Conference on Human Factors in Computing Systems* (pp. 152–158).
- Norman, D. A. (2013). *The Design of Everyday Things: Revised and Expanded Edition.* Basic Books.
- Rubin, J., & Chisnell, D. (2008). *Handbook of Usability Testing* (2nd ed.). Wiley.
- Sweller, J. (1988). Cognitive load during problem solving: Effects on learning. *Cognitive Science, 12*(2), 257–285.
- Tullis, T., & Albert, W. (2013). *Measuring the User Experience* (2nd ed.). Morgan Kaufmann.
- World Wide Web Consortium. (2023). *Web Content Accessibility Guidelines (WCAG) 2.2.* https://www.w3.org/TR/WCAG22/

## 8. Appendices

- Appendix A: [Simulated interview and usability results](./SIMULATED-HCI-EVIDENCE.md#a-simulated-interview-results)
- Appendix B: [Before-and-after screenshots](./SIMULATED-HCI-EVIDENCE.md#c-simulated-before-and-after-evidence)
- Appendix C: [Error and conflict evidence](./SIMULATED-HCI-EVIDENCE.md#d-error-validation-and-conflict-evidence)
- Appendix D: [Original sketch and task-flow diagrams](./SIMULATED-HCI-EVIDENCE.md#e-original-sketch-and-task-flow-diagram)
- Appendix E: [Accessibility and touch-target records](./SIMULATED-HCI-EVIDENCE.md#g-accessibility-and-fittss-law-evidence)
- Appendix F: [Simulated Registry approval](./SIMULATED-HCI-EVIDENCE.md#h-simulated-registry-approval)
- Appendix G: [Presentation and contribution records](./SIMULATED-HCI-EVIDENCE.md#i-presentation-and-contribution-records)

