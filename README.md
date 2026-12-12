# KTL Daily Tasks

A mobile-friendly customer vehicle task tracker for KTL. Tracks customer name, phone number, chassis number, vehicle number, number plate receipt, and RC receipt by customer.

## Run locally
1. Install Node.js 18 or newer.
2. Run `npm install`.
3. Set `MONGODB_URI` to your MongoDB connection string.
4. Set a private `KTL_BOOTSTRAP_SECRET` of at least 32 random characters for first-time Admin setup.
5. Optional: set `MONGODB_DB=ktl_daily_tasks`.
6. Run `npm start` and open `http://localhost:3000`.

## Self-hosted deployment
Use the existing Docker Compose setup described in [SELF_HOSTING.md](SELF_HOSTING.md). It runs the app and MongoDB on infrastructure you control; MongoDB is not published as a host port.

## Important
- The database must be reachable from the hosting service and the MongoDB database user needs appropriate read/write permissions.
- Login, employee roles, outlet-scoped task access, and initial Admin audit history are implemented on the open security PR. The PR is not merged or deployed. MongoDB-backed authentication and task API integration tests now run in CI. Do not expose the service publicly or enter real customer data until an independent security review, a real backup/restore drill, HTTPS/reverse-proxy review, and deployment validation are complete.
- Do not put database credentials in source files or commit them to GitHub.

### First-time Admin setup
Set a private `KTL_BOOTSTRAP_SECRET` value of at least 32 random characters in the server environment before opening the app for the first time. Use it once in the initial Admin setup screen, then remove the secret from the running environment. Never commit the real secret. Employee accounts are created later by an authenticated Admin.

## Backup and restore
See [SELF_HOSTING.md](SELF_HOSTING.md#encrypted-mongodb-backup-and-restore) for encrypted MongoDB backup and a non-destructive restore drill into a separate empty database. Keep backup files and passphrases outside GitHub and store them separately.
