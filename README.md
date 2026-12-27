# HomeCare Dispatch
A prototype for booking home nurse visits: it assigns a free, qualified nurse, tracks the visit live and reports operations data. Demo data only; never enter real patient details.

## Features
- **Patient:** book a visit, choose a female nurse, follow or cancel it, rate it with a comment
- **Nurse:** assigned visits, call and directions links, status updates, payment received
- **Admin:** dashboard, nurse list, add nurses, optimise a time slot
- Travel time kept between a nurse's visits
- Double booking prevented with a row lock and a PostgreSQL exclusion constraint
- Login attempt limit, hashed passwords, live updates with server-sent events

**Stack:** Node.js, Express, PostgreSQL, plain HTML and JavaScript, Docker

## Run
    docker compose up -d --build

Open http://localhost:3000. Demo logins (password `demo1234`): admin `9000000000`, nurses `9000000001` to `9000000004`. Patients create their own account.

When deploying, set `SECRET`, `DEMO_PASSWORD` and `DATABASE_URL`, and use HTTPS.

## Travel times
Road times come from the public OSRM server, with a straight-line estimate as fallback. Optionally, put `TOMTOM_API_KEY` in `.env` to use live traffic for bookings starting within an hour.

## Tests
    npm install
    npm test          # unit tests
    node race.js      # simultaneous bookings (server running)
    node load.js      # 500 bookings, 50 at a time (server running)
    node batch.js     # batch assignment simulation

`race.js` and `load.js` add test data.

## Batch assignment
Bitmask dynamic programming serves as many requests as possible, then minimises travel. In a simulation (1,000 random batches, 6 requests, 6 nurses, straight-line estimates) it cut estimated travel time by 9.7% against nearest-nurse. This is not a real-world result. The admin **Optimise next time slot** button applies the same method to waiting visits.

## Limits
Localities instead of full addresses, approximate coordinates, nurse base location instead of live GPS, fixed one-hour visits, no payment processing, and live updates and login limits work on a single server.
