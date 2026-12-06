# Final Presentation Outline

**Project:** Academic City University Academic Timetable and Calendar System (ACity TACS)  
**Suggested duration:** 8–10 minutes plus questions  
**Presenters:** [Assign group members]

> Replace bracketed notes with your group's real research and evaluation evidence. Do not claim user research or usability results that have not been collected.

## Slide 1 — Title and team

- Project name, course code, group members, lecturer, date.
- State: “Academic HCI prototype — not an official university service.”

## Slide 2 — Problem and why it matters

- Explain the problem hypothesis in one sentence: timetable, course, room, exam, and semester information can be difficult to find when workflows are fragmented or manual.
- Show evidence from actual interviews/observations: [add anonymized finding and method].
- If fieldwork is not complete, say so and present the statement only as a hypothesis.

## Slide 3 — Users and requirements

- Show student, lecturer, and academic administrator roles.
- Highlight one validated need per role: [insert real evidence].
- Show the top 3 functional requirements and how you will test each.

## Slide 4 — Research and user journeys

- Method, actual participant count/roles, dates, and limitations.
- Show one journey/task flow (e.g., student finds next class).
- Use an anonymized quote only if recorded accurately and permitted.

## Slide 5 — HCI models

- Norman's action cycle: action clarity and outcome feedback.
- Nielsen's heuristics: visibility, consistency, error prevention/recovery.
- Fitts's Law and Cognitive Load Theory: accessible targets and grouped/visible context.
- Show the specific interface decision each model informed.

## Slide 6 — Prototype walkthrough

Demonstrate the actual running application:

1. Select the Student role and find a timetable detail.
2. Select the Teacher role and locate a teaching session.
3. Select Admin and show timetable/course/room/event management.
4. Demonstrate one validation/error message and one successful interaction.

Use synthetic demo data. Point out that data is browser-local and that role selection is not real authentication.

## Slide 7 — Architecture and limitations

- React + TypeScript + Vite client-side prototype.
- Browser storage (localStorage/sessionStorage/IndexedDB); no shared live university database.
- Mention current catalogue year and verify its relevance before presenting.
- Privacy, security, accessibility, and deployment plans for future production work.

## Slide 8 — Usability evaluation

- Actual method, participant mix, tasks, and measures.
- Show results accurately: [task success, observed friction, anonymized evidence].
- If tests are pending, state that clearly; do not show fabricated charts.

## Slide 9 — Improvements and lessons

- Improvement 1: finding → change → before/after evidence → retest.
- Improvement 2: finding → change → before/after evidence → retest.
- If the work was not retested, mark the result as pending.

## Slide 10 — Conclusion and questions

- What the prototype demonstrates.
- What remains unvalidated or not production-ready.
- Next step: real user evaluation, refine the design, and obtain institutional review before real data or deployment.

## Demo checklist

- [ ] Build succeeds with `npm run build`.
- [ ] Start the dev server and verify it is reachable before the presentation.
- [ ] Browser is at a known clean demo state; synthetic data is loaded.
- [ ] All three role paths and five or more views can be shown.
- [ ] Demonstrate one task completion, one validation/error path, and one success confirmation.
- [ ] No personal data, real credentials, or confidential records on screen.
- [ ] Screenshots and video have participant consent where applicable.
- [ ] Have static screenshots available in case of network/projector failure.

