# LibTrack with Supabase PostgreSQL

The current app uses the ten tables in the quoted LibTrack schema. Sessions are in memory on a single backend instance. Restarting signs everyone out. Settings are backend constants. Library activity is derived from current records. The old migrations, local database scripts and tests belong to the previous schema. Never run them against the hosted project.

## Run from LibTrack-main

Use Node 22.12+ or Node 24. Open two PowerShell terminals.

First terminal

```powershell
cd backend
npm ci
npm start
```

Second terminal

```powershell
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. The API health endpoint is http://localhost:5000/api/health. Sign in with username or email. Imported users receive lowercase name-based usernames such as first.last with a numeric suffix for duplicates. Usernames are unique regardless of case. Replace predictable demo passwords before public access.

## Database

The current hosted project already has the setup. Do not run remove_web_extensions.sql during setup. For a fresh empty project only, apply backend/database/LibTrack_deploy.sql, import the original CSV columns in dependency order, then apply LibTrack_workflows.sql and LibTrack_username.sql after CSV import. Run node database/upgrade-passwords.js from backend once for a plaintext import. Keep source CSVs, secrets and .env out of version control. Parameterized runtime queries live in backend/src/services and routes.

Starting the API expires overdue holds and repeats the check hourly. Students can reserve, issue, renew and self-confirm returns. Staff can issue a particular copy by student ID and inventory ID, accept returns and record losses. Inspections cover damaged copies. A student's return confirmation is not physical proof of a return.

## Single web service

Use LibTrack-main as the service root. Build with npm ci --prefix frontend && npm run build --prefix frontend && npm ci --prefix backend and start with npm start --prefix backend. Express serves the built website and /api together. Use /api/health for readiness.

Set NODE_ENV=production, CLIENT_ORIGIN to the exact HTTPS site origin without a trailing slash, a new random JWT_SECRET of at least 32 characters, and DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD and DB_SSL=true on the server. Supply DB_CA_CERT with the trusted CA PEM for the Supabase pooler if the default trust store fails. Production rejects unverified certificates. Set TRUST_PROXY_HOPS=1 only behind exactly one trusted reverse proxy. Rotate exposed database credentials, restrict the app database role and reset imported passwords before public launch.



## E1 – LOCK Engine

The E1 LOCK engine manages access to individual inventory copies during transactions.

- **FIFO Locking:** Maintains a first-in, first-out waiting queue for each inventory copy.
- **Resource Ordering:** Acquires multiple inventory locks in ascending Inventory_ID order.
- **Inventory Validation:** Checks inventory IDs and rejects invalid or duplicate IDs.
- **Safe Lock Release:** Releases locks after E3 confirms the transaction outcome.
- **Deadlock Prevention:** Uses resource ordering to prevent circular lock dependencies.

