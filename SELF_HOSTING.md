# KTL Daily Tasks — Self-hosting

This runs the app and MongoDB on a computer you control. It does not require Render or MongoDB Atlas.

## Requirements
- A Windows 10/11, Linux, or macOS computer that can remain powered on
- Docker Desktop (Windows/macOS) or Docker Engine + Compose (Linux)
- Reliable internet for remote use; local use works on the same network

## Start
1. Install Docker.
2. Download/clone this repository on the server computer.
3. In the project folder, copy `.env.example` to `.env` and set `KTL_BOOTSTRAP_SECRET` to a private random value of at least 32 characters. Keep `.env` off GitHub.
4. Run `docker compose up -d --build`.
5. Open `http://localhost:3000` on the server and complete the first Admin setup using the bootstrap secret.
6. Remove `KTL_BOOTSTRAP_SECRET` from `.env` after setup, then run `docker compose up -d` to restart without the bootstrap secret.
7. By default, the app listens only on the server's localhost. Do not expose it to the LAN or internet until the remaining security release gates are complete. After validation, change the Compose port mapping to `3000:3000` only if LAN access is required, and restrict access with the host firewall.

## Check and stop
- Status: `docker compose ps`
- Logs: `docker compose logs -f app`
- Stop app: `docker compose down`
- Restart: `docker compose up -d`

MongoDB data is stored in the persistent Docker volume `ktl_mongo_data`. Do not run `docker compose down -v` unless you intentionally want to delete that database volume.

## Important security note
Login, employee roles, outlet-scoped permissions, and initial application audit history are implemented on the open security PR. The PR is not merged or deployed. Do not expose port 3000 to the public internet or enter real customer data until MongoDB-backed end-to-end tests, security review, backup/restore verification, and HTTPS are complete. Set a private `KTL_BOOTSTRAP_SECRET` of at least 32 random characters in the `.env` file before first startup; use it once for Admin setup and then remove it from the running environment. MongoDB is intentionally not published as a host port.

For access from outside your home/office, set up a secure HTTPS tunnel or VPN only after securing the app. Your router, ISP, internet connection, power, and computer must remain on for 24/7 availability. Local hosting avoids hosting subscriptions, but is not literally cost-free: electricity and internet still cost money, and power/internet outages take the app offline.

## WhatsApp
If you configure WhatsApp Cloud API, copy `.env.example` to `.env`, enter credentials locally, and keep `.env` private. Never paste access tokens into chat or commit them to GitHub. A valid approved template and customer opt-in may be required.
