# User Research and Usability Testing Pack

**Project:** Academic City University Academic Timetable and Calendar System (ACity TACS)  
**Status:** Instruments and recording templates; participant research has not yet been supplied or represented as complete.

> Do not fill the results section with invented participants, quotations, or outcomes. Recruit real intended users, obtain informed consent, record anonymized evidence, and report limitations.

## 1. Research objectives

1. Learn how students, lecturers, and timetable administrators currently find and share schedule information.
2. Identify errors, workarounds, devices, terminology, and accessibility needs in those workflows.
3. Check whether role-specific prototype tasks are discoverable and understandable.
4. Use observed evidence to prioritize and make at least two interface improvements, then retest them.

## 2. Suggested method

Use short semi-structured interviews (10–15 minutes) followed by task-based usability sessions (15–25 minutes). Aim for five to eight participants with a mix of roles where recruitment allows. State the actual number and role distribution in the report. If a timetable administrator cannot participate, say so and avoid implying that admin needs were validated.

Recruit only people who can freely choose whether to participate. Avoid recruiting in a way that pressures students or staff. Do not ask for passwords, student IDs, grades, personal timetables, or real records. Use synthetic data and anonymized participant IDs such as P01.

## 3. Participant information and consent script

> We are students evaluating a prototype for an HCI course. We are testing the interface, not you. Participation is voluntary; you can skip a question or stop at any time. We will not ask for your password, student ID, grades, or other sensitive information. With your permission, we will record task outcomes and notes without your name. The prototype uses demo data and is not an official university system. Do you agree to participate and allow us to record anonymous notes?  
> **Consent:** [Yes / No]  
> **Audio/video recording, if requested:** [Separate opt-in / Not requested]

If consent is no, do not collect research data. Follow course and university guidance for participant research and storage of notes.

## 4. Interview guide

Ask open-ended questions. Probe for a recent example rather than asking whether someone likes a proposed feature.

1. Tell me about the last time you needed to check an academic timetable, class venue, exam date, or semester event.
2. Where did you look, and what steps did you take?
3. What information was difficult to find or unclear?
4. How do you know that a timetable or event notice is current?
5. What do you do when two sources disagree or a schedule changes?
6. Which device do you usually use for this task? In what context?
7. What mistakes or delays have you experienced? What happened next?
8. For administrators: how are schedule, room, course, or event updates currently entered, checked, and communicated?
9. Which words or labels would you expect to see for these tasks?
10. Is there anything about vision, reading, mobility, device access, connectivity, or language that the interface should accommodate? (Answering is optional.)

**Interviewer notes — anonymized**

| Participant ID | User role (self-described) | Date | Key workflow | Evidence/quote (anonymous, with permission) | Follow-up question |
|---|---|---|---|---|---|
| [P01] | [ ] | [ ] | [ ] | [ ] | [ ] |

Record only what the participant actually said or did. Use quotation marks only for verbatim quotations.

## 5. Optional short questionnaire

Use after the interview to rank needs. Explain the scale: 1 = not important, 5 = very important. Include “not applicable.”

| Item | Importance 1–5 / N/A |
|---|---|
| Quickly find the next class and room | [ ] |
| Confirm the timetable belongs to the correct semester | [ ] |
| Find an exam date and venue | [ ] |
| Receive or find clear schedule-change information | [ ] |
| View the schedule comfortably on a phone | [ ] |
| Export or save a schedule for later | [ ] |
| For admin users: identify room/lecturer conflicts | [ ] |
| For admin users: import or update schedule data | [ ] |

Open response: “What is the one thing that would make this task easier for you?” [Record response anonymously.]

## 6. Observation checklist

- Device, viewport, and input method: [Record without identifying the person]
- Task and starting screen: [ ]
- First action and any hesitation: [ ]
- Navigation/label misunderstood: [ ]
- Error, recovery, or facilitator assistance: [ ]
- Whether the participant noticed the selected role/semester: [ ]
- Whether the participant trusted the result as current/official: [ ]
- Accessibility barrier observed (describe behavior, not diagnosis): [ ]
- Participant's own comments: [ ]

## 7. Prototype test protocol

### Preparation

1. Use a clean browser profile or reset only the demo application's data using its intended reset workflow.
2. Confirm the application loads and select synthetic data for the requested semester.
3. Use a consistent device/viewport for comparable sessions; record dimensions and browser.
4. Prepare a note sheet and obtain consent before starting.
5. Tell the participant: “Please say what you are looking for and what you expect as you go. I will not help unless you ask to stop.”

### Tasks

Choose tasks relevant to the participant's actual role. Do not require a participant to act as a role they do not perform without labelling that as a cross-role exploratory task.

| ID | Role | Task prompt | Observable completion condition |
|---|---|---|---|
| T1 | Student | “Find your next class today. Tell me its course, start time, and room.” | Correct course, time, and room identified. |
| T2 | Student | “Find the exam information for [use a synthetic course in the demo data].” | Correct exam date/time and venue found, or user accurately reports that the data is unavailable. |
| T3 | Lecturer | “Find your teaching session for [specified day/course]. Tell me when and where it is.” | Correct session details identified. |
| T4 | Admin | “Add a demo university event on [date] for [audience], then show me where you confirm it was saved.” | Event saved once and verified in the calendar view. |
| T5 | Admin | “Generate a timetable for [level/cohort] using the specified demo courses. Explain any warnings.” | Correct scope selected; generated/unscheduled result and warnings interpreted. |
| T6 | Admin | “Try importing this deliberately invalid sample file. Tell me what you would do next.” | Error is noticed and participant can explain a recovery action; no false success is assumed. |

Before each task, verify that the required demo data exists. If it does not, mark the task **not testable**; do not silently substitute unrelated data.

### Measures

- **Task completion:** complete independently / complete with help / not complete / not testable.
- **Time on task:** record start to completion; omit if the task was interrupted.
- **Errors and recovery:** count observable mis-selections, invalid entries, backtracks, and recoveries.
- **Assistance:** record each facilitator hint; hints change an independent completion into assisted completion.
- **Post-task ease:** ask “Overall, how easy or difficult was that?” on a 1 (very difficult) to 7 (very easy) scale; allow a brief explanation.
- **Confidence/currentness:** ask what led the participant to believe the schedule was for the correct term and whether they would rely on it.

## 8. Raw usability results (complete after sessions)

Use participant IDs only. Report individual results accurately; do not average a tiny sample and imply population-level conclusions.

| Participant | Role | Task | Outcome | Time | Errors/backtracks | Hints | Ease 1–7 | Notes |
|---|---|---|---|---|---|---|---|---|
| [P01] | [ ] | [T1] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |
| [P01] | [ ] | [T2] | [ ] | [ ] | [ ] | [ ] | [ ] | [ ] |

## 9. Findings and severity log (complete after sessions)

Suggested severity: **1 cosmetic**, **2 minor friction**, **3 major obstacle**, **4 task-blocking or high-risk misunderstanding**. Explain the impact; do not assign severity based only on personal preference.

| Finding ID | Task/context | Observed behavior (evidence) | User impact | Severity | Proposed response |
|---|---|---|---|---|---|
| F01 | [ ] | [ ] | [ ] | [ ] | [ ] |

## 10. Required improvement evidence

The following two improvements are based on concrete implementation observations during use of the prototype. They are **internal verification findings**, not participant usability-study findings, because no real participant sessions were supplied. Participant retesting should still be completed.

| Improvement | Finding/evidence that motivated it | Change made (screen/component) | Before/after evidence | Retest result |
|---|---|---|---|---|
| I-01 | Student `/student` route stayed on “Loading the published timetable” until cloud workspace connection succeeded, blocking access to the Courses tab. | Removed the whole-portal loading gate. Student timetable and catalogue content now render with a small loading/error sync notice. | Before: blank/loading state prevented course navigation. After: Courses tab displayed core course cards from the current student major, level and semester. | Browser verification reached Courses and showed seven CS Level 400 Semester 1 cards. 34 tests, TypeScript and production build passed. |
| I-02 | One-course lecturer assignment could select multiple lecturers, and avoidable Student Group/Elective Track timetable modes remained in the Admin deck. | Limited the single-course lecturer field to one name, routed assignment edits through timetable conflict validation, and removed the two extra Admin timetable tabs. | Before: ambiguous staffing and extra timetable modes. After: single-course staffing is single-select, overlaps are blocked, and Admin retains the main Programme/Lecturer/Classroom/Course views. | Regression test confirmed overlapping lecturers create a conflict and sequential lecturer sessions do not. 34 tests, TypeScript and production build passed. |

## 11. Analysis and reporting checklist

- [ ] Report actual participant count, role mix, recruitment approach, dates, devices, and method.
- [ ] Keep direct observation separate from interpretation and recommendation.
- [ ] Summarize repeated issues, but also report serious one-off errors.
- [ ] Quote participants only with permission and anonymize the quotation.
- [ ] Include missing/failed tasks; do not omit inconvenient evidence.
- [ ] Document at least two evaluation-driven interface changes and their retest outcomes.
- [ ] Explain the small-sample and demo-data limitations.
- [ ] Store consent and notes securely according to course/institution guidance; do not publish identifiable raw data.

