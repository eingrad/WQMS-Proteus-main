# AquaMind — Production Deployment (office server + Cloudflare Tunnel + EMQX Cloud)

Runs the web app, API, database and cache on your office machine and publishes
it through a **Cloudflare Tunnel**: **no port forwarding, no public IP, no
inbound firewall rules.** Sensor data goes through **EMQX Cloud** (a hosted
MQTT broker): the Raspberry Pi publishes to it and the backend subscribes to it,
both over **outbound TLS** connections.

```
Web:   browser ─▶ Cloudflare (https://proteus.wqmscloud.com) ──tunnel──▶ cloudflared ─▶ nginx ─┬─ /api ─▶ backend ─▶ db/redis
                                                                                                └─ /*   ─▶ React app
MQTT:  Raspberry Pi ──mqtts :8883──▶ EMQX Cloud ◀──mqtts :8883── backend (subscribes)
```

**MQTT topics** — `eetsb/<site>/<device>/<channel>`, e.g. `eetsb/sea-site01/proteus01/telemetry`:

| Topic | Direction | Content | Used by the backend |
|---|---|---|---|
| `…/telemetry` | device → cloud | readings, once a minute | ✅ subscribed |
| `…/status` | device → cloud | `online` / `offline` (retained, Last Will) | – |
| `…/event` | device → cloud | `modbus_error`, `no_data`, `bad_data` | – |
| `…/cmd` | cloud → device | `ping`, `set_interval`, `set_wipe_interval` | – |
| `…/ack` | device → cloud | command replies | – |

## Containers
| Service     | Purpose                                   | Published |
|-------------|-------------------------------------------|-----------|
| cloudflared | Outbound tunnel to Cloudflare             | none (outbound) |
| frontend    | Nginx: serves the app + proxies `/api`    | none |
| backend     | API, Prisma, Puppeteer; MQTT subscriber   | none (outbound to EMQX Cloud) |
| database    | PostgreSQL + TimescaleDB                  | none |
| redis       | cache                                     | none |
| replay      | Optional: replays recorded readings (see [Replaying recorded readings](#replaying-recorded-readings)) | none |

**Nothing is published on the host.** No `ufw`/router/security-group changes.
There is no MQTT broker in this stack.

---

## 1. One-time: push this code to git (from your PC)
```powershell
cd "WQS-Aquamind"
git init
git add .
git commit -m "Add Docker production deployment"
git branch -M main
git remote add origin git@github.com:<you>/aquamind.git
git push -u origin main
```
> ⚠️ This repo is in OneDrive — set `src/assets/` to "Always keep on this
> device" before committing, or images commit as empty cloud placeholders.

## 2. On the office server: install Docker + git
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER     # then log out & back in
docker --version && docker compose version
```

## 3. Cloudflare Tunnel — create it and add ONE public hostname
1. Cloudflare → **Zero Trust → Networks → Tunnels → Create a tunnel** → type **Cloudflared**.
2. Name it (e.g. `proteus`) and **copy the token** (the long `eyJ...` string after `--token`). → goes in `.env.prod`.
3. Add a **Public Hostname** (the web app):
   - Subdomain: **proteus**  Domain: **wqmscloud.com**  Type: **HTTP**  URL: **frontend:80**
   - `wqmscloud.com` itself belongs to the older AquaMind deployment's tunnel.
     `DOMAIN` in `.env.prod` (step 4) must be this hostname, `proteus.wqmscloud.com`:
     the backend uses it for CORS and for the link in alert messages.
4. It auto-creates its (proxied) DNS record — you don't add A records manually.

MQTT does **not** go through the tunnel.

## 4. Clone the code & configure secrets
```bash
git clone git@github.com:<you>/aquamind.git
cd aquamind                        # the repo root (was WQS-Aquamind/)
cp .env.prod.example .env.prod
nano .env.prod
```
Fill in: `DOMAIN`, `CLOUDFLARE_TUNNEL_TOKEN`, `DB_PASSWORD`, `JWT_SECRET`,
`JWT_REFRESH_SECRET`, `INTERNAL_API_SECRET`, and the four `MQTT_*` values from
step 5. The stack refuses to start while any `MQTT_*` value is empty.

Also fill in the `SEED_*` values: the first admin's email and password, and
the monitoring station's code, name, location and coordinates. They are used
once, by the seed in step 7, which refuses to run while any is empty. The
password must have 8+ characters with an upper-case letter, a lower-case
letter, a number and a special character.
```bash
openssl rand -hex 48   # JWT_SECRET (run again for JWT_REFRESH_SECRET)
openssl rand -hex 32   # INTERNAL_API_SECRET
```

## 5. Set up EMQX Cloud (broker, logins, permissions)
1. **Deployment.** In the [EMQX Cloud console](https://cloud.emqx.com), create a
   deployment (Serverless is enough for a few stations). From its **Overview**
   page, copy the **address** (e.g. `d270671a.ala.asia-southeast1.emqxsl.com`).
   Ports: **8883** = MQTT over TLS (use this), **8084** = WebSocket over TLS
   (path `/mqtt`). EMQX Cloud does not accept unencrypted or anonymous
   connections.
2. **Logins** — *Access Control → Authentication*, add:
   - **`proteus-backend`** with a strong password — the backend's login.
   - **One login per device**, named **exactly the device's MQTT identifier**
     in the app (e.g. **`proteus01`**), each with its own strong password.
3. **Permissions** — *Access Control → Authorization*. Rules are checked in
   order and the first match wins (username rules before "all users" rules):

   | Applies to | Action | Topic | Permission |
   |---|---|---|---|
   | Username `proteus01` | Subscribe | `eetsb/+/proteus01/cmd` | Allow |
   | Username `proteus01` | Publish | `eetsb/+/proteus01/#` | Allow |
   | Username `proteus-backend` | Subscribe | `eetsb/+/+/telemetry` | Allow |
   | All users | Publish & Subscribe | `#` | Deny |

   Each device may publish **only** under its own device segment, so one
   compromised device can't send readings as another station (the backend
   also rejects telemetry whose payload `device` differs from the topic's).
   The last rule denies everything else (Serverless has no "allow-list mode"
   switch, so the deny-all rule does that job). Add a pair of `proteus0N`
   rules per new device. Check the exact labels on the Authorization page.
4. **Put the backend's values in `.env.prod`:**
   ```
   MQTT_BROKER_URL=mqtts://d270671a.ala.asia-southeast1.emqxsl.com:8883
   MQTT_USERNAME=proteus-backend
   MQTT_PASSWORD=<its password>
   MQTT_TOPIC=eetsb/+/+/telemetry
   ```
   The broker's certificate is issued by DigiCert, which Node trusts by
   default, so the backend needs no CA file.

## 6. Build & start
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
```
First run builds images and runs DB migrations automatically. Check:
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml ps
docker compose --env-file .env.prod -f docker-compose.prod.yml logs -f backend cloudflared
```
In `cloudflared` logs look for `Registered tunnel connection`; in `backend`,
`✅ MQTT connected to broker` followed by `📥 MQTT subscribed to: eetsb/+/+/telemetry`.

## 7. Seed the first admin user and the station (one time)
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec backend npx ts-node prisma/seed.ts
```
It creates the user roles, the station from the `SEED_DEVICE_*` values and the
admin from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`. Running it again updates
the station but never changes an existing admin's password.

Once you have logged in, you can delete the `SEED_ADMIN_PASSWORD` line from
`.env.prod` and run the `up -d` command from step 6 again, so the password
no longer sits in the server's config.

Visit **https://proteus.wqmscloud.com** — done.

## 8. The Raspberry Pi's telemetry (what the backend expects)
The Pi connects straight to EMQX Cloud over TLS (outbound port 8883 — no ports
to open on its network) and publishes one message per minute to
`eetsb/<site>/<device>/telemetry`:
```json
{
  "ts": "2026-11-05T09:20:00Z",
  "seq": 10452,
  "device": "proteus01",
  "data": {
    "temp_c": 29.62, "turb_ntu": 0.33, "tryp_tc": 67.86, "cdom_tc": 135.29,
    "ph": 4.37, "orp_mv": 236.5, "nh4_mgl_n": 10.66, "ph_mv": 177.4,
    "hdo_sat_pct": 82.6, "hdo_mgl": 6.28, "cdom_ugl": 114.46, "bod_mgl": 38.86,
    "cod_mgl": 39.27, "tryp_ppb": 42.39, "p15": -1.0, "p16": -1.0
  },
  "status": { "time_valid": true, "mcu_errors": 0, "buffered": 0, "poll_s": 60, "uptime_s": 3600 }
}
```
How the backend reads it (`PI_FIELD_MAP` in
[backend/src/services/mqtt.service.ts](backend/src/services/mqtt.service.ts)):

| Field | Proteus column | App parameter |
|---|---|---|
| `temp_c` | Temp deg C | `temperature` |
| `turb_ntu` | Turb NTU | `turbidity` |
| `tryp_tc` | TRYP TempCorr | `TRYP` (ppb) |
| `cdom_tc` | CDOM TempCorr | `CDOMtemperature` (µg/L; the key name is historical, it is not a temperature) |
| `ph` | pH units | `ph` |
| `orp_mv` | ORP mV | `ORP` |
| `nh4_mgl_n` | NH4 mg/L-N | `nh4` → NH₃-N is calculated from it |
| `ph_mv` | pH mV | `pHmV` |
| `hdo_sat_pct` | HDO %Sat | `HDOpercent` → DO is calculated from it (site salinity) |
| `hdo_mgl` | HDO mg/l | `HDO` (kept raw; the probe assumes fresh water) |
| `cdom_ugl` | CDOM ug/l | `CDOM` (µg/L) |
| `bod_mgl` | BOD mg/L | `bod` |
| `cod_mgl` | COD mg/L | `cod` |
| `tryp_ppb` | TRYP ppb | `TRYPppb` |
| `p15`, `p16` | unused Proteus slots (-1) | ignored |

- **Keep four things identical** (`proteus01` here): the EMQX login, the topic's
  device segment, the payload's `device`, and the device's **MQTT identifier**
  in the app. Telemetry whose `device` differs from the topic is rejected.
- **`ts` must be UTC with a trailing `Z`.** If the Pi reports
  `"time_valid": false`, its clock can't be trusted and the backend records the
  reading at the minute it was received instead.
- **Duplicates are skipped**: a second message for the same device and `ts`
  (MQTT redelivery, or buffered readings re-sent) is not stored twice.
- `status`, `event`, `ack` and `cmd` are not used by the backend yet.

---

## Adding users
The app has no sign-up page. Add each login on the server:
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec backend \
  npx ts-node prisma/create-user.ts --email ali@example.com --name "Ali Ahmad"
```
It prints a generated password once; give it to the person. Without `--role`
the account is a normal **user**, who sees only the Overview and Dashboard
pages. For staff accounts add one of:

| `--role`     | Sees                                                       |
|--------------|------------------------------------------------------------|
| `technician` | staff pages, including Maintenance and Calibration         |
| `qa_qc`      | staff pages, including Data Approval                       |
| `mbip_admin` | the council's administrator: every page except Calibration |
| `admin`      | everything                                                 |

Only an `admin` can manage user accounts through the API; an `mbip_admin`
cannot, so it cannot make itself a full admin.

To change an existing account's role, for example to `mbip_admin`:
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec database \
  psql -U proteus -d proteus_db -c "UPDATE user_roles SET role_id = 'mbip_admin' WHERE user_id = (SELECT id FROM users WHERE email = 'ali@example.com');"
```
The person then logs out and in again to get the new menu.

## Third-party data API keys
Other organisations' systems can pull station data through a read-only API at
`https://proteus.wqmscloud.com/api/external/v1`. The guide to send them is at
`https://proteus.wqmscloud.com/data-api-guide.html` (**Help → API guide** in the
app; it needs no sign-in). [EXTERNAL_API.md](EXTERNAL_API.md) is the same guide.

Give each organisation its own key, on the **API Keys** page (under SYSTEM in
the menu). Only the `admin` role sees it; `mbip_admin` and the other roles
don't, and the server refuses them too.
- **Create key**: who it is for, the stations it may read (or all stations,
  including ones added later), and the last day it works (Malaysian time) or
  no end date.
- The key is shown once; only a hash of it is stored. Copy it and send it to
  them privately, with the guide's address. A lost key can't be shown again:
  revoke it and create a new one. (A key given to a user account is different:
  see below.)
- The list shows each key's stations, status and when it was last used.
  **Revoke** stops a key at once.

The audit log records each key created or revoked, with the admin who did it.

The same can be done on the server, e.g. when no admin can sign in (the audit
log then names "system"):
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec backend \
  npx ts-node prisma/api-keys.ts create --name "Acme Data" --stations WQMS-SEA01
docker compose --env-file .env.prod -f docker-compose.prod.yml exec backend \
  npx ts-node prisma/api-keys.ts list
docker compose --env-file .env.prod -f docker-compose.prod.yml exec backend \
  npx ts-node prisma/api-keys.ts revoke wqms_Xb3k9Qp
```
- `--stations`: the station codes it may read, comma-separated. Put a code
  with spaces in quotes. Or use `--all-stations`: every station, including
  ones added later.
- `--expires 2027-12-31`: the key stops working after that day (Malaysian
  time). Without it, the key works until you revoke it.
- `revoke` takes the key ID or the prefix `list` shows.

The API gives the seven parameters the dashboard shows and the WQI, never
user accounts or settings. Staff logins don't work on it, and its keys don't
work anywhere else. A key may make 60 requests a minute, at most 2 at once.
To change the 60 for every key, set `EXTERNAL_API_RATE_LIMIT_PER_MINUTE` in
`.env.prod` and run the `up -d` command from step 6.

**If a third party gets an HTML page instead of JSON**, Cloudflare stopped the
request before it reached the server (bot protection or a security rule).
Find it in the Cloudflare dashboard's security events, filtered by their IP
address: the event names the feature that stopped it. Relax that feature for
their IP address, or for paths starting with `/api/external/`. The API checks
the key itself.

### Giving a key to a user account (My API Key)
A key can also go to a user account of this app, of any role, including the
view-only `user`: in **Create key**, choose the account under **Give it to a
user account**. The key isn't shown to you then. Instead, that account gets a
**My API Key** item in its menu (under SYSTEM), where it can show and copy the
key any time, and sees the stations it reads, its last day, when it was last
used, and how to use it. Accounts that were never given a key don't see the
item.
- An account has one working key at a time. To change its stations or last
  day, revoke its key and give it a new one. A revoked or expired key stays on
  its page, marked as such, until the account gets a new one.
- Revoking works as for any key, and also deletes the stored copy.
- Deactivating the account doesn't stop its key: revoke the key too.
  Permanently deleting the account keeps the key working, but unlinks it and
  deletes the copy.

To show the key again, the server keeps a copy of each such key, encrypted
with `API_KEY_ENCRYPTION_SECRET` from `.env.prod`. Add it once, before giving
the first key to an account. The first command prints `0` while it isn't there
yet. None of these commands print the secret itself, so it doesn't end up on
screen, in a screenshot or in a chat:
```bash
grep -c '^API_KEY_ENCRYPTION_SECRET=.' .env.prod
printf '\nAPI_KEY_ENCRYPTION_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env.prod
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d
```
To check the backend has it:
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec backend \
  sh -c '[ ${#API_KEY_ENCRYPTION_SECRET} -ge 32 ] && echo "secret set" || echo "secret missing"'
```
- Without it, the API Keys page refuses to give keys to accounts, and says
  why. Keys for no account work as before.
- Keep it with `.env.prod`, and back them up together: anyone with both the
  secret and a copy of the database can read these keys. Don't change it
  later: the keys keep working, but My API Key can no longer show them ("Your
  key can't be shown"). If it was changed or lost, revoke those keys and give
  the accounts new ones.

To replace it, for instance after it was shown somewhere, run this and then
the `up -d` command above. Keys already given to accounts can then no longer
be shown: revoke them and give the accounts new ones.
```bash
sed -i "s/^API_KEY_ENCRYPTION_SECRET=.*/API_KEY_ENCRYPTION_SECRET=$(openssl rand -hex 32)/" .env.prod
```

To list the keys given to accounts:
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec database \
  psql -U proteus -d proteus_db -c "SELECT c.key_prefix, c.name, u.email, CASE WHEN c.revoked_at IS NOT NULL THEN 'revoked' WHEN c.expires_at <= now() THEN 'expired' ELSE 'active' END AS status FROM api_clients c JOIN users u ON u.id = c.user_id ORDER BY u.email, c.created_at DESC;"
```

## Showing a station as offline
On the **Dashboard**, an `admin` sees a **Show as offline** button next to the
station picker. No other role sees it, and the server refuses them too. After
you confirm, from that moment:
- Everyone except the `admin` role sees the station as offline, with no data:
  the Dashboard shows **No Data** with the "Device Currently Offline" box, and
  the Overview's station panel says **Offline**. Analytics, reports, Data
  Approval and the third-party API stop at the time you switched it.
- Its readings are still stored. You still see them, live, under an orange
  banner that says since when the station has been shown as offline, and by
  whom.
- Its alerts and alert emails pause.

The button then reads **Bring back online**. Everyone sees new readings again
and alerts resume, but the readings from the offline time stay hidden from
every role except `admin`, for good, like a real outage. Reports and the
third-party API leave that gap even for an admin.

A station that has sent nothing for 3 hours looks the same, to every role.
The audit log records each switch (`DEVICE_SHOWN_OFFLINE`,
`DEVICE_BACK_ONLINE`) with the admin who made it.

The switch adds a table, `device_offline_periods`; the backend creates it when
it starts after the update below. To list the offline periods, in Malaysian
time (an empty `until` means still shown as offline):
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec database \
  psql -U proteus -d proteus_db -c "SELECT d.name, p.started_at AT TIME ZONE 'Asia/Kuala_Lumpur' AS since, p.ended_at AT TIME ZONE 'Asia/Kuala_Lumpur' AS until FROM device_offline_periods p JOIN devices d ON d.id = p.device_id ORDER BY p.started_at DESC;"
```

## Updating after a code change
```bash
git pull
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
```

## Replaying recorded readings
`backend/prisma/demo-data/proteus-sungai-melayu.csv` holds 90,720 recorded
Proteus readings for Kampung Sungai Melayu: one a minute from
**8 Dec 2026 00:00 to 8 Feb 2027 23:59, Malaysian time**, with pH, DO, NH₃-N,
COD, BOD, TSS, temperature and depth. It is the "Raw Data" sheet of
`Proteus_Sungai_Melayu_Data.xlsx`, oldest first, values unchanged.

The optional `replay` service puts them into the station at the date and time
each one carries. On start it stores every reading whose time has passed.
After that it stores each next one when its minute comes and updates the live
cards, as a sensor message does. Readings are stored exactly as in the file:
no calibration, no DO or NH₃-N recalculation, data quality "valid", and no
alerts. After a restart it fills in the minutes it missed. It never stores a
minute twice, and every hour it checks that every minute so far is there.

For the dashboard to tally with the file, the station must hold **no other
readings in the file's period**. The service never changes or deletes a
stored reading. A minute that already holds one, such as the sensor's own
reading or a value edited on the Data Validation page, keeps it. The service
reports it in its log, and `check` lists it. Delete those readings before
starting (steps 3 and 4). If you delete them later, the service stores the
file's readings in their place within the hour.

1. Build the new code (see [Updating after a code change](#updating-after-a-code-change)):
   ```bash
   git pull
   docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build
   ```
2. With more than one station, set `REPLAY_DEVICE_CODE` in `.env.prod` to
   the station's code. Left empty, the replay uses the station made by the
   seed (`SEED_DEVICE_CODE`).
3. Compare what the station holds with the file:
   ```bash
   docker compose --env-file .env.prod -f docker-compose.prod.yml --profile replay run --rm replay check
   ```
4. If `check` lists readings that are not the file's, such as the sensor's
   own readings from 8 Dec, take a backup (see [Backups](#backups)), then
   delete them. Without `--yes`, the command only says how many there are:
   ```bash
   docker compose --env-file .env.prod -f docker-compose.prod.yml --profile replay run --rm replay clear
   docker compose --env-file .env.prod -f docker-compose.prod.yml --profile replay run --rm replay clear --yes
   ```
   This deletes only this station's readings from 8 Dec 2026 00:00 to
   8 Feb 2027 23:59 (Malaysian time), with their Data Validation flags.
   Earlier readings and other stations are not touched.
5. Start the replay and watch it catch up:
   ```bash
   docker compose --env-file .env.prod -f docker-compose.prod.yml --profile replay up -d replay
   docker compose --env-file .env.prod -f docker-compose.prod.yml --profile replay logs -f replay
   ```
6. Run `check` (step 3) at any time. It compares every minute so far with
   the file and ends with `RESULT: TALLY OK` when each one is stored once, with
   exactly the file's values. Otherwise it lists each difference.

The dashboard shows times in the time zone of the viewer's computer. On a
computer set to Malaysian time they are exactly the file's times.

**Afterwards**, stop the service. To remove the replayed readings too, run
`clear --yes` (step 4) after stopping it. While the service runs, it puts the
readings back within the hour.
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml --profile replay stop replay
docker compose --env-file .env.prod -f docker-compose.prod.yml --profile replay rm -f replay
```

## Backups
The `backup` service dumps the database when the stack starts and then every
24 hours, into `./backups/proteus_db_<date>_<time>.sql.gz` next to this file,
and deletes backups older than 14 days. Change these with
`BACKUP_INTERVAL_HOURS` and `BACKUP_KEEP_DAYS` in `.env.prod`. Check it:
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml logs backup
ls -lh backups/
```
`pg_dump` warns about "circular foreign-key constraints" on TimescaleDB's own
tables; that is expected and harmless.

**Copy the backups off this machine** regularly (another PC, a NAS, cloud
storage). A backup on the same disk doesn't survive a disk failure. The files
contain all data, including password hashes: keep them private.

A backup right now, e.g. before an upgrade:
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml exec database \
  pg_dump -U proteus proteus_db | gzip > backups/manual_$(date +%F_%H%M).sql.gz
```

**Restore** (replaces the current database; stop the backend first):
```bash
docker compose --env-file .env.prod -f docker-compose.prod.yml stop backend
docker compose --env-file .env.prod -f docker-compose.prod.yml exec database \
  psql -U proteus -d postgres -c "DROP DATABASE proteus_db;" -c "CREATE DATABASE proteus_db;"
docker compose --env-file .env.prod -f docker-compose.prod.yml exec database \
  psql -U proteus -d proteus_db -c "CREATE EXTENSION IF NOT EXISTS timescaledb;" -c "SELECT timescaledb_pre_restore();"
gunzip -c backups/<file>.sql.gz | docker compose --env-file .env.prod -f docker-compose.prod.yml \
  exec -T database psql -U proteus -d proteus_db -q
docker compose --env-file .env.prod -f docker-compose.prod.yml exec database \
  psql -U proteus -d proteus_db -c "SELECT timescaledb_post_restore();"
docker compose --env-file .env.prod -f docker-compose.prod.yml start backend
```

## Notes
- **Building needs ~2 GB RAM** (the frontend bundle is large). Add swap on a small box.
- **The office machine must stay powered on with internet** for the site and
  data ingestion. `restart: unless-stopped` brings the stack back after reboots.
  While the backend is down, EMQX keeps the Pi's readings for it (persistent
  session, client ID `MQTT_CLIENT_ID`) and delivers them when it reconnects;
  the log then says `resumed session`. EMQX Cloud Serverless queues at most
  1000 messages per session (fixed), about 16 hours at one reading a minute;
  in a longer outage the oldest readings are dropped.
  Have the Pi publish with **QoS 1** so EMQX acknowledges every reading. Don't
  reuse `MQTT_CLIENT_ID` for any other client: it would take the session over.
- **If a client can't connect to EMQX Cloud:**
  - *Not authorized* → check the login/password and the Authorization rules.
  - *TLS / handshake error* → connect by **hostname**, not IP (EMQX Cloud needs
    SNI). If the Pi's CA bundle is old, download the CA certificate from the
    deployment's Overview page and use `c.tls_set(ca_certs="emqxsl-ca.crt")`.
  - *Port 8883 blocked* on the Pi's network → use WebSocket over TLS:
    `mqtt.Client(..., transport="websockets")`, `c.ws_set_options(path="/mqtt")`,
    `c.connect(host, 8084)`.
- **Build on the server** (same CPU arch) so the Prisma engine binary matches.
- **Local development** still uses the Mosquitto in `backend/docker-compose.yml`
  (`mqtt://localhost:1884`, anonymous) — MQTT is the same protocol, so the
  backend code is identical; only `.env` differs.
