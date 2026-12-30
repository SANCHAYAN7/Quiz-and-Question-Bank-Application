<p align="center">
  <img src="./docs/assets/quiznexa-3d.png" alt="Quiznexa 3D illustration with an admin shield, a teacher’s exam checklist and a student laptop" width="100%">
</p>

# Quiznexa

Quiznexa is a question bank and scheduled-exam platform for colleges. Platform admins set up access, teachers prepare and schedule exams, and students take assigned exams in a separate portal.

## Quiznexa Portals

| Portal | What you can do |
| --- | --- |
| [**Admin Portal**](https://quiznexa-admin.vercel.app/) | Manage colleges and teacher access, oversee enrolled students, and configure site settings. |
| [**Teacher Portal**](https://quiznexa-teacher.vercel.app/) | Set up batches and subjects, import questions by CSV, schedule exams, monitor attempts, and review results. |
| [**Student Portal**](https://quiznexa-student.vercel.app/) | See assigned exams, complete the required checks, enter the exam code, and submit answers. |

## How a scheduled exam works

```mermaid
flowchart LR
    A["Admin: set up college and teacher access"]
    T["Teacher: prepare questions and assign the exam"]
    S["Student: sign in, pass checks and enter code"]
    E["Student: answer and submit"]
    R["Teacher: review results"]
    A --> T --> S --> E --> R
```

1. **Set up access.** The platform admin configures the college and enables teacher access. Teachers manage their college’s batches, subjects, and enrolled students.
2. **Schedule the exam.** The teacher prepares or imports questions, chooses the exam window and duration, sets a four-digit entry code, and assigns the exam.
3. **Start an assigned exam.** The student signs into the Student Portal and opens the scheduled exam. When the exam opens, the student enters the code and completes the required system and identity checks.
4. **Take and submit the exam.** Students answer the questions and submit their attempt. Scheduled exam drafts support recovery after a same-tab reload. Teachers can follow attempt status from Live Exam Monitoring.
5. **Review results.** The teacher opens the exam results to review submitted attempts and scores.

## Repository guide

| Location | Purpose |
| --- | --- |
| [`index.html`](index.html) | Web application for the three role-specific portals. |
| [`supabase/functions/`](supabase/functions/) and [`supabase/migrations/`](supabase/migrations/) | Edge Functions and versioned database changes. |
| [`vercel.json`](vercel.json) | Static hosting configuration and API rewrites. |
| [`tests/`](tests/) | Regression tests and Chromium smoke tests using synthetic data. |
| [`windows-exam-browser/`](windows-exam-browser/) | Windows exam browser source and kiosk configuration. |

## Run the checks

From the repository root, with Node.js and npm installed:

```bash
npm ci --ignore-scripts
npm test
npm run build:static
npx --no-install playwright install chromium --only-shell
npm run test:browser
```

The build writes to `site-output/`. The browser suite uses synthetic accounts and exam data. Use the portal links above to access the hosted application.
