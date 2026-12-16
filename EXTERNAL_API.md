<!-- The web app serves this guide as a page too: public/data-api-guide.html,
     at /data-api-guide.html (Help > API guide). Change both together. -->
# WQMS Data API (v1)

Read-only access to the water-quality data of the WQMS monitoring stations,
for other organisations' systems: the stations, their 1-minute readings, and
hourly or daily averages with the Water Quality Index (WQI).

- **Base URL:** `https://proteus.wqmscloud.com/api/external/v1`
- **Method:** `GET` only. Nothing in this API changes data.
- **Format:** JSON (UTF-8).
- **For servers only.** Call it from your own server or scripts. Browsers
  block it (there is no CORS), and a key inside a web page or mobile app
  would be visible to anyone.

## Your API key

Every request needs your key, in the `X-API-Key` header:

```bash
curl -H "X-API-Key: $WQMS_API_KEY" https://proteus.wqmscloud.com/api/external/v1/stations
```

`Authorization: Bearer <key>` works too. A key in the URL is not accepted:
URLs end up in logs.

- A key is `wqms_` followed by 43 letters and digits.
- A key may be limited to some stations, and may have an end date.
  `GET /stations` lists the stations yours can read.
- Keep it secret, like a password. If it may have leaked, tell us: we revoke
  it and give you a new one.
- If your key was given to your login for the dashboard, it is under
  **My API Key** in the dashboard's menu, where you can show and copy it any
  time. Otherwise we can't show a key again, so a lost key is replaced like a
  leaked one.

## Conventions

**Responses** are objects with `success`. On success, `data` holds the
result; some endpoints add `meta` (what was asked for) and `pagination`. On
failure, `error` says what went wrong ([Errors](#errors)).

**Times**

- Send times in ISO 8601 with a time zone, e.g. `2026-12-01T00:00:00+08:00`
  (Malaysian time) or `2026-11-30T16:00:00Z` (UTC). These two are the same
  moment. Seconds and fractions of a second are optional. A time without a
  time zone is refused, because it would be ambiguous.
- In a URL, write `+` as `%2B`: `from=2026-12-01T00:00:00%2B08:00`. A plain
  `+` is understood too, but most HTTP libraries encode it for you anyway.
- Responses give every time in UTC, e.g. `2026-11-30T16:00:00.000Z`.
  Malaysia is UTC+8 all year (no daylight saving).
- `from` is included and `to` is not:
  `from=2026-12-01T00:00:00+08:00&to=2026-12-02T00:00:00+08:00` is exactly
  1 December, Malaysian time.

**Station codes** go in the path. Encode any character other than letters,
digits and `-`: a space as `%20`, for example. Most HTTP libraries do this
for you.

**Numbers** are as measured and stored, not rounded (except the WQI, which
has one decimal). `null` means there is no value.

**`parameters`**: the readings and averages endpoints return every parameter
unless you name some, comma-separated: `parameters=ph,do,temperature`.

## Parameters

| Code          | Name                               | Unit | In readings | In averages |
|---------------|------------------------------------|------|:-----------:|:-----------:|
| `ph`          | pH                                 | pH   | ✓ | ✓ |
| `do`          | Dissolved Oxygen                   | mg/L | ✓ | ✓ |
| `nh3n`        | NH₃-N (ammoniacal nitrogen)        | mg/L | ✓ | ✓ |
| `cod`         | COD (chemical oxygen demand)       | mg/L | ✓ | ✓ |
| `bod`         | BOD (biochemical oxygen demand)    | mg/L | ✓ | ✓ |
| `tss`         | TSS (total suspended solids)       | mg/L | ✓ | ✓ |
| `temperature` | Temperature                        | °C   | ✓ | ✓ |
| `wqi`         | Water Quality Index (DOE Malaysia) | none |   | ✓ |

## Endpoints

| Endpoint | Gives |
|---|---|
| [`GET /parameters`](#get-parameters) | the parameters and their units |
| [`GET /stations`](#get-stations) | the stations your key can read |
| [`GET /stations/{code}`](#get-stationscode) | one station |
| [`GET /stations/{code}/readings/latest`](#get-stationscodereadingslatest) | the newest reading |
| [`GET /stations/{code}/readings`](#get-stationscodereadings) | 1-minute readings in a time range |
| [`GET /stations/{code}/averages`](#get-stationscodeaverages) | hourly or daily averages, with the WQI |

### `GET /parameters`

The parameters in the table above.

```json
{
  "success": true,
  "data": [
    { "code": "ph", "name": "pH", "unit": "pH", "availableIn": ["readings", "averages"] },
    { "code": "do", "name": "Dissolved Oxygen", "unit": "mg/L", "availableIn": ["readings", "averages"] },
    { "code": "wqi", "name": "Water Quality Index (DOE Malaysia)", "unit": null, "availableIn": ["averages"] }
  ]
}
```

(Shortened: the response lists all eight.)

### `GET /stations`

The stations your key can read, ordered by code.

```json
{
  "success": true,
  "data": [
    {
      "code": "WQMS-SEA01",
      "name": "Water Quality Station 1",
      "location": "Arau, Perlis",
      "latitude": 6.5964,
      "longitude": 100.32989,
      "status": "active",
      "lastReadingAt": "2026-12-13T16:49:00.000Z"
    }
  ]
}
```

- `status`: `active` (in service), `inactive` or `maintenance`.
- `latitude`, `longitude`: decimal degrees; `null` if not recorded.
- `lastReadingAt`: the time of the station's newest reading; `null` if it
  has none.

### `GET /stations/{code}`

One station, as in the list: `{ "success": true, "data": { "code": … } }`.

### `GET /stations/{code}/readings/latest`

The station's newest reading.

| Query | Required | |
|---|---|---|
| `parameters` | no | e.g. `ph,do`; default: all seven |

```json
{
  "success": true,
  "data": {
    "id": "9c980a16-f879-43c9-8e2e-0ec4e4e37618",
    "observedAt": "2026-12-13T16:49:00.000Z",
    "values": { "ph": 7.699, "do": 7.473, "nh3n": 0.1636, "cod": 16.674, "bod": 2.002, "tss": 30.587, "temperature": 30.72 },
    "flags": {}
  },
  "meta": { "station": "WQMS-SEA01", "parameters": ["ph", "do", "nh3n", "cod", "bod", "tss", "temperature"] }
}
```

`data` is `null` when the station has no readings yet. The fields are
explained under [readings](#get-stationscodereadings).

### `GET /stations/{code}/readings`

The 1-minute readings in a time range, oldest first, up to 1,000 per page.

| Query | Required | |
|---|---|---|
| `from` | yes | start time, included |
| `to` | yes | end time, not included; must be later than `from` |
| `parameters` | no | e.g. `ph,do`; default: all seven |
| `limit` | no | readings per page, 1 to 1000; default 1000 |
| `cursor` | no | the `nextCursor` of the previous page |

```bash
curl -H "X-API-Key: $WQMS_API_KEY" \
  "https://proteus.wqmscloud.com/api/external/v1/stations/WQMS-SEA01/readings?from=2026-12-01T00:00:00%2B08:00&to=2026-12-02T00:00:00%2B08:00&parameters=ph,do"
```

```json
{
  "success": true,
  "data": [
    {
      "id": "7d0cdcf5-232e-4fbd-9910-7715a89134fe",
      "observedAt": "2026-11-30T16:00:00.000Z",
      "values": { "ph": 7.656, "do": 6.204 },
      "flags": {}
    },
    {
      "id": "1f6e0c52-8a43-4b1e-9d7a-3c5b2e8f4a10",
      "observedAt": "2026-11-30T16:01:00.000Z",
      "values": { "ph": 7.72, "do": null },
      "flags": { "ph": "out_of_range" }
    }
  ],
  "meta": {
    "station": "WQMS-SEA01",
    "from": "2026-11-30T16:00:00.000Z",
    "to": "2026-12-01T16:00:00.000Z",
    "parameters": ["ph", "do"]
  },
  "pagination": { "limit": 1000, "nextCursor": "MjAyNi0xMi0wMVQwODozOTowMC4wMDBafDViMGUyYTFjLTNmNGQtNGU2Yi04YTljLTBkMWUyZjNhNGI1Yw" }
}
```

- `id` identifies the reading. Now and then two readings share a time (a
  station message delivered twice); the `id` tells them apart.
- `values` has the parameters you asked for; `null` when the station sent no
  value.
- `flags` names the parameters whose value should not be taken at face value,
  and why ([Flags](#flags)). It is empty when there is nothing to report.
  Flagged values are still given: whether to use them is your call.

**More pages.** While `pagination.nextCursor` is not `null`, there are more
readings: ask again with the same `from`, `to` and `parameters`, plus
`cursor=<nextCursor>`. A range of any length can be read this way. A day has
1,440 readings, so two pages.

#### Flags

| Flag | Meaning |
|---|---|
| `maintenance` | The station was under maintenance. During a logged maintenance window every parameter of the reading carries it; our staff can also mark single values. |
| `exceeding_range` | Outside what the instrument can measure, so the value is not reliable. Set automatically when the reading arrives, or by our staff. |
| `out_of_range` | Outside the expected range, as judged by our staff. |
| `parameter_relation` | Inconsistent with related parameters (for example BOD above COD), as judged by our staff. |
| `insufficient_data` | Marked by our staff as insufficient data. |

### `GET /stations/{code}/averages`

Hourly or daily averages, with minimum, maximum, data capture and the WQI.

| Query | Required | |
|---|---|---|
| `interval` | no | `1h` (hourly, the default) or `24h` (daily) |
| `from` | yes | start time, included |
| `to` | yes | end time, not included: at most 31 days after `from` for `1h`, 366 days for `24h` |
| `parameters` | no | e.g. `ph,wqi`; default: all seven and `wqi` |

- Hourly periods start on the hour.
- Daily periods are Malaysian calendar days, midnight to midnight Malaysian
  time (16:00 to 16:00 UTC). Each one has a `date`.
- Periods with no readings at all are left out.
- Put `from` and `to` on period boundaries: a whole hour, or a Malaysian
  midnight for daily averages. A period cut short by `from` or `to` counts
  only the readings inside the range, so it will probably come out as
  `insufficient_data`.

```bash
curl -H "X-API-Key: $WQMS_API_KEY" \
  "https://proteus.wqmscloud.com/api/external/v1/stations/WQMS-SEA01/averages?interval=24h&from=2026-12-01T00:00:00%2B08:00&to=2026-12-03T00:00:00%2B08:00&parameters=ph,wqi"
```

```json
{
  "success": true,
  "data": [
    {
      "periodStart": "2026-11-30T16:00:00.000Z",
      "periodEnd": "2026-12-01T16:00:00.000Z",
      "date": "2026-12-01",
      "values": {
        "ph": { "avg": 7.400416666666667, "min": 7.051, "max": 7.732, "readings": 1440, "capturePct": 100, "status": "valid" }
      },
      "wqi": { "value": 89.3, "class": "II", "status": "Clean" }
    },
    {
      "periodStart": "2026-12-01T16:00:00.000Z",
      "periodEnd": "2026-12-02T16:00:00.000Z",
      "date": "2026-12-02",
      "values": {
        "ph": { "avg": null, "min": null, "max": null, "readings": 1440, "capturePct": 100, "status": "maintenance" }
      },
      "wqi": null
    }
  ],
  "meta": {
    "station": "WQMS-SEA01",
    "interval": "24h",
    "from": "2026-11-30T16:00:00.000Z",
    "to": "2026-12-02T16:00:00.000Z",
    "parameters": ["ph", "wqi"]
  }
}
```

For each parameter:

| Field | |
|---|---|
| `avg`, `min`, `max` | over the period's readings. `null` when `status` is `maintenance`, or when there was no value |
| `readings` | how many readings had a value |
| `capturePct` | `readings` as a percentage of the readings expected (60 an hour, 1,440 a day), to one decimal |
| `status` | `valid`; `insufficient_data` when `capturePct` is below 75; or `maintenance` when any reading of the period was under maintenance, in which case the values are withheld |

These are the rules of our own reports, including the DOE 75% data-capture
rule. Readings with other flags are included in the averages.

`wqi` (when asked for) is the DOE Malaysia Water Quality Index, worked out from
the period's averages, with one decimal. It is given only when all seven
parameters are `valid` for that period; otherwise it is `null`.

| WQI | Class | Status |
|---|---|---|
| above 92.7 | I | Clean |
| above 76.5, up to 92.7 | II | Clean |
| above 51.9, up to 76.5 | III | Slightly Polluted |
| above 31.0, up to 51.9 | IV | Polluted |
| 31.0 or less | V | Polluted |

Averages are worked out when you ask and then kept for up to 5 minutes
(hourly) or 15 minutes (daily). The newest period can therefore lag a little
behind the readings.

## Keeping your copy up to date

Readings can arrive hours late, after a station or network outage, and our
staff may add flags days later when they review the data. So fetch a window
that overlaps what you already have (for example, every hour, the last 24
hours) and replace the readings you stored by `id`. If flags matter to you,
fetch older data again from time to time as well.

In Python, with the [requests](https://pypi.org/project/requests/) library:

```python
import os
import time
from urllib.parse import quote

import requests

BASE = "https://proteus.wqmscloud.com/api/external/v1"
session = requests.Session()
session.headers["X-API-Key"] = os.environ["WQMS_API_KEY"]


def readings(station, start, end, parameters=None):
    """Every reading of the station in [start, end), oldest first."""
    url = f"{BASE}/stations/{quote(station, safe='')}/readings"
    query = {"from": start, "to": end}
    if parameters:
        query["parameters"] = ",".join(parameters)
    while True:
        response = session.get(url, params=query, timeout=60)
        if response.status_code == 429:  # over a limit: wait, then retry
            time.sleep(int(response.headers.get("Retry-After", "5")))
            continue
        response.raise_for_status()
        body = response.json()
        yield from body["data"]
        cursor = body["pagination"]["nextCursor"]
        if cursor is None:
            return
        query["cursor"] = cursor


for reading in readings("WQMS-SEA01", "2026-12-01T00:00:00+08:00", "2026-12-02T00:00:00+08:00"):
    print(reading["id"], reading["observedAt"], reading["values"], reading["flags"])
```

## Limits

| Limit | |
|---|---|
| Requests per key | 60 a minute |
| Requests in progress at once, per key | 2 |
| Readings per page | 1,000 |
| Hourly averages per request | 31 days |
| Daily averages per request | 366 days |

Over the first two you get `429` with a `Retry-After` header: wait that many
seconds, then try again. Send requests one after another rather than many at
once.

Responses carry `RateLimit` and `RateLimit-Policy` headers (IETF draft). The
policy named `api-key` is your key's limit: `r` is the requests left and `t`
the seconds until the count starts again. The other policy is a limit per IP
address on the whole site, which you won't normally reach.

## Errors

```json
{
  "success": false,
  "error": "to: must be later than from",
  "details": [{ "field": "to", "message": "must be later than from" }]
}
```

| Status | When |
|---|---|
| `400` | A query value is missing or wrong. `details` lists each problem by field. Unknown query parameters are refused too, so that a typing mistake doesn't go unnoticed. |
| `401` | No key, or the key is unknown, revoked or expired. `error` says which. |
| `403` | Your key may not read this station. |
| `404` | No station with that code, or no such endpoint. |
| `429` | Over a limit ([Limits](#limits)). |
| `500` | Something went wrong on our side. Try again later; if it persists, tell us the time and the URL. |

If you get an **HTML page** instead of JSON (usually with status 403 or 503),
the request was stopped by our network protection before it reached the API.
Tell us the time and your server's public IP address.

## Versions

This is version 1 (`/v1`). Fields and parameters may be added to it, so
ignore fields you don't know. A change that could break existing code would
come as a new version (`/v2`).
