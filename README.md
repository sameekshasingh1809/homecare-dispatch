# HomeCare Dispatch
Books home nurse visits, assigns the nearest free qualified nurse, tracks status live and reports operations data.
Demo data only. Never enter real patient details.

## Run
`docker compose up --build`, then open http://localhost:3000
Logins (password demo1234): admin 9000000000, nurses 9000000001 to 9000000004. Patients create an account.
Tests: `npm test`. Double-booking check (server running): `node race.js`
When deploying, set SECRET, DEMO_PASSWORD and DATABASE_URL, and use HTTPS.

## Study in this order
1. schema.sql: tables, and the EXCLUDE constraint that blocks overlapping visits.
2. logic.js: Haversine distance, ranking, service hours, status flow.
3. server.js: password hashing, signed cookie, roles, booking loop, live events, stats SQL.
4. public/index.html: how the page calls the API and escapes user text.

## Interview questions
- **How do you stop double booking?** A PostgreSQL exclusion constraint. "Check, then insert" can let two requests both pass the check; the database cannot. On error 23P01 the server tries the next nurse.
- **Why server-sent events, not WebSockets?** Updates only flow from server to browser.
- **Why scrypt?** It is deliberately slow and salted, so stolen hashes are hard to crack.

## Limits
Straight-line distance, a fixed 1-hour slot, each nurse's base location rather than live position, no login rate limit, live events work on one server only.

## Added
- **Travel-aware booking:** server.js locks the nurse row (FOR UPDATE), checks travel gaps with `fits`, then inserts. The exclusion constraint remains a backstop against overlaps.
- **Batch assignment (simulation only, not used by live booking):** `node batch.js`. Skills are ignored.
- **Load test:** `node load.js` with the server running.

**Why a lock as well as the constraint?** The constraint blocks overlaps but knows nothing about travel time.
