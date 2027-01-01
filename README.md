# UAT Manager

A browser-based tool for managing user acceptance testing. Each client runs their own self-contained install.

Built with React and Vite, a Node and TypeScript API, and PostgreSQL.

## Layout

- `database/` holds the SQL and the script that applies it. The application never changes the schema.
- `server/` is the API.
- `web/` is the React app.

## Set up

You need Node 22.12 or later and PostgreSQL.

1. Copy `.env.example` to `.env` and set the password for `uat_app`. Change `PORT` if 3000 is taken.
2. Set the same password in `database/create-database.sql` without committing it, then run `psql -h localhost -U postgres -d postgres -f database/create-database.sql`.
3. Run `npm install`, then `npm run db:migrate`.

Database changes go in `database/migrations` as numbered `.sql` files. Run `npm run db:migrate` to apply them.

## Develop

Run `npm run dev:server` and `npm run dev:web`, then open http://localhost:5173.

## Run a built copy

Run `npm run build` and `npm start`, then open http://localhost:3000.

The first visit asks you to create an account. Every signed-in user can do everything for now. The server only listens on this machine unless you set `HOST`.

## Test

`npm test` runs the tests. The API tests are skipped unless `UAT_TEST_DATABASE` names a spare PostgreSQL database. **They wipe it.**

## Plan

1. Project setup
2. Logins and roles, projects, test cases and suites
3. Test runs, results, screenshots, reset, sign-off and abandon
4. Triage and retest
5. Dashboard and sign-off report
