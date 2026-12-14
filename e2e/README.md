Headless-browser checks used to verify the multi-role UI (Playwright). Not part of `npm test`.
Run with the backend (port 5000) and `npm run dev` frontend (5173) up, a seeded database, and Playwright installed:
`NODE_PATH=$(npm root -g) node e2e/smoke-all-roles.cjs` (every nav page for each demo role) and `node e2e/workflow.cjs` (create/archive title, settings, add copy, return, inspect, deactivate).
workflow.cjs creates throw-away `ZZT UI Title` records and issues loans for demo_student; remove them afterwards on any database you care about.
