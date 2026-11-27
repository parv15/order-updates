<p align="center">
  <img src="docs/banner.svg" alt="Order and delivery updates with channel fallback, built on the Sent API" width="100%">
</p>

# Order and Delivery Updates with Channel Fallback

This project is an order dashboard and a customer tracking page for shops that ship products, built on the [Sent](https://sent.dm) messaging API. Staff create an order and move it from confirmed to shipped, out for delivery and delivered. Each step sends the customer a text, and the app does not choose the channel. It leaves the channel out of the request, so Sent picks the best one for that phone and tries another route when the first one fails. The dashboard records every attempt, so you can see which channel finally delivered each update.

<p>
  <a href="https://github.com/parv15/order-updates/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/parv15/order-updates/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Python 3.12 or later" src="https://img.shields.io/badge/python-%E2%89%A53.12-3776ab?logo=python&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white">
  <img alt="Sent SDK 0.57" src="https://img.shields.io/badge/sentdm-0.57-000000">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-green.svg">
</p>

<p>
  <a href="https://render.com/deploy?repo=https://github.com/parv15/order-updates"><img alt="Deploy to Render" src="https://render.com/images/deploy-to-render-button.svg"></a>
</p>

The Render button deploys the app with a Postgres database that you provide, because Render does not keep files between restarts on a free plan. The steps are under [Deploying](#deploying).

## The problem

A customer who orders online wants to know where the package is. A shop that sends every update by SMS loses the customers who never see SMS, and a shop that sends everything by WhatsApp loses the customers who are not on it. Most examples also pick one channel in code, so a failed message stays failed, and nobody can tell afterwards why a customer never heard about a delivery.

## What this repo solves

| Problem | How this repo handles it |
| --- | --- |
| Choosing one channel for everyone | Each update is sent with the channel left out. Sent detects the best channel for the phone number. |
| A message that fails on its first route | Sent reroutes it, up to 3 routes, and the app records each attempt with its channel, status and time. |
| No idea which channel delivered | The route log under every update shows each attempt, the final channel and the text as that channel rendered it. |
| A customer who needs a specific channel | An order can be pinned to SMS, WhatsApp or RCS. A pinned channel never falls back, and the page says so. |
| Duplicate texts after a double click or a retry | Every update has an idempotency key built from the order and the status. A retry after a Sent-side failure gets its own suffix. |
| Customers asking where the package is | Each order has a tracking page at `/track/<token>` that needs no sign in. |
| Fake or replayed webhooks | Signatures are checked in constant time, requests older than five minutes are refused and each event is processed once. |
| Texting someone who opted out | The order still advances, the update is recorded as blocked and nothing is sent. |
| Waiting for template approval | The app uses Sent's approved order templates, which exist on every account. |

**Contents:** [Demo](#demo) · [Why a text may not send](#why-a-text-may-not-send) · [How it works](#how-it-works) · [Stack](#stack) · [Quick start](#quick-start) · [Screenshots](#screenshots) · [Channel behaviour](#channel-behaviour) · [Order statuses](#order-statuses) · [Configuration](#configuration) · [API](#api) · [Project layout](#project-layout) · [Deploying](#deploying) · [FAQ](#faq)

## Demo

<p align="center">
  <img src="docs/demo.gif" alt="A scroll through the order dashboard with its readiness card and order list, an order whose WhatsApp route failed and was rerouted to SMS, an update that failed with a fix hint, the customer tracking page and the sign-in page" width="100%">
</p>

The recording scrolls through the dashboard and the customer tracking page. It was captured from the running app. The orders are sample data for a fictional shop, and the routing events were posted to the webhook endpoint in the same signed format that Sent uses, because the Sent account behind the live tests has no WhatsApp channel yet.

## Why a text may not send

An order always saves. An update only reaches a phone when your Sent account is allowed to send to that country, and automatic fallback needs more than one channel. The dashboard has a Readiness card that shows which of these apply to you.

| What you see | Why it happens | What to apply for |
| --- | --- | --- |
| Updates fail with `BUSINESS_035` | The Sent account is not onboarded yet. | Finish identity and business verification (KYC) in the Sent dashboard. |
| Updates to US phones fail with `DELIVERY_003` | US carriers only accept registered business senders. | Register for 10DLC, the US business texting registration. It takes 1 to 3 business days. |
| Every update goes out by SMS, and a failed one is not retried on another channel | Fallback needs a second channel. Only SMS is connected. | Connect WhatsApp or RCS under **Channels** in the Sent dashboard, next to SMS. |
| A pinned channel fails and nothing else is tried | A pinned channel never falls back. | Switch the order to Auto, or fix the pinned channel. |
| The update is blocked with `BUSINESS_004` | The customer opted out of messages. | Nothing. Do not text them until they opt in again. |
| The text has no buttons | Buttons are part of some templates and some channels only. | Nothing. The update still carries the order number and the date. |

The dashboard shows Sent's error code and a short fix under any update that failed. [docs/sending-to-real-phones.md](docs/sending-to-real-phones.md) is the full how-to, with the registration checklist and the error codes.

Real fallback from WhatsApp to SMS needs both channels connected on your account. The routing logic in this app is covered by tests that post signed webhook events for a reroute, and the updates sent live during development were delivered over SMS to a verified test number. A WhatsApp to SMS reroute against a live WhatsApp channel has not been run, because the test account has none.

## How it works

One FastAPI app serves the dashboard, the tracking page, the JSON API and the webhook endpoint. Orders are stored in a local SQLite file or in Postgres, and everything that reaches a phone goes through Sent.

```mermaid
flowchart TB
    staff([Staff]) -->|"creates orders,<br/>moves them forward"| app["This app<br/>dashboard, tracking page, webhook"]
    app <--> db[("SQLite or Postgres")]
    app -->|"one update, channel omitted"| sent["Sent API"]
    sent -->|"WhatsApp, RCS or SMS,<br/>rerouted on failure"| phone([Customer phone])
    sent -->|"signed webhooks,<br/>one per attempt"| app
    phone -->|"opens the tracking link"| app
```

| Part | What it does | Where |
| --- | --- | --- |
| Dashboard | Shows stats, readiness, the order list and a dialog with the route log for each order | `order_updates/static/` |
| Tracking page | Shows a customer the steps of their order, the carrier and the tracking number | `order_updates/static/track.html` |
| Order logic | Creates orders, applies status changes, sends and retries updates | `order_updates/updates.py`, `order_updates/kinds.py` |
| Messenger | Is the only code that calls the Sent SDK and maps its errors | `order_updates/sentclient.py`, `order_updates/errors.py` |
| API and webhook | Routes requests, verifies webhook signatures and records message events | `order_updates/api.py`, `order_updates/webhooks.py`, `order_updates/lifecycle.py` |
| Readiness | Works out which channels exist, whether fallback is possible and whether US sending is set up | `order_updates/readiness.py` |
| Sign-in | Keeps the dashboard private behind a password and a signed session cookie | `order_updates/auth.py` |
| Storage | Keeps orders, messages, attempts and the webhook events already processed | `order_updates/models.py`, `order_updates/db.py` |

<p align="center">
  <img src="docs/flow.svg" alt="Sequence of an update: staff mark an order shipped, the app saves the update and sends it to Sent without a channel, Sent tries WhatsApp, reroutes to SMS when it fails, and signed webhooks return so that the app records every attempt" width="100%">
</p>

1. Staff create an order with a customer name, a mobile number, a summary, a carrier and an optional tracking number. The app saves it and sends the confirmation straight away.
2. Staff press the button for the next status. The server checks that the move is allowed and that the status has not already been sent.
3. The app saves the update with the idempotency key `order-<id>-<status>`, then calls `messages.send` with the approved template for that status.
4. When the order is on Auto, the request has no `channel`. Sent detects the best channel for the phone number and may try up to 3 routes.
5. Sent posts a signed webhook for every step: `message.queued`, `message.routed`, `message.sent`, `message.delivered`, and `message.failed` for a route that did not work.
6. The app verifies the signature, stores each attempt and updates the update's status and final channel.
7. The customer opens the tracking link and sees the order move through its steps.

## Stack

| | |
| --- | --- |
| Runtime | Python 3.12 or later |
| Framework | FastAPI with Uvicorn |
| Data | SQLAlchemy 2 with SQLite by default, or Postgres when `DATABASE_URL` is set |
| Messaging | [`sentdm`](https://pypi.org/project/sentdm/) 0.57, the official Python SDK |
| Frontend | Static HTML, plain JavaScript modules and CSS with the Inter variable font bundled. There is no build step. |
| Tooling | Ruff, mypy in strict mode, pip-audit, GitHub Actions, CodeQL, Dependabot and Docker |

## Prerequisites

You need Python 3.12 or later and a [Sent](https://app.sent.dm) account with an API key. To follow an update through its attempts, the account also needs a webhook secret. For real fallback the account needs WhatsApp or RCS next to SMS, as described in [Why a text may not send](#why-a-text-may-not-send).

## Quick start

```bash
git clone https://github.com/parv15/order-updates.git
cd order-updates
python3 -m venv .venv
source .venv/bin/activate
pip install .
cp .env.example .env
```

Open `.env` and set `SENT_DM_API_KEY`, `BUSINESS_NAME` and `ADMIN_PASSWORD`. It is a good idea to begin with `SENT_SANDBOX=true`. In sandbox mode Sent checks every request but sends nothing, so a mistake costs nothing. Sandbox messages cannot be read back, so the app does not poll and updates stay at queued until you switch it off.

```bash
python -m order_updates.cli templates
uvicorn order_updates.main:app --port 8000
```

The dashboard is at <http://localhost:8000> and asks you to sign in with `ADMIN_PASSWORD`. The `templates` command shows which approved template each status will use.

To follow delivery and reroutes through webhooks, expose the app and register the webhook:

```bash
ngrok http 8000
python -m order_updates.cli webhook https://YOUR-TUNNEL.ngrok-free.app
```

The `webhook` command registers `/webhooks/sent` for message events and writes the signing secret into `.env`. Restart the app afterwards so that it picks the secret up. Without a secret the app still works, and it asks Sent for each message's status instead.

### What you will see in the terminal

Starting the app with a key and no webhook secret yet:

```text
SENT_DM_WEBHOOK_SECRET is not set. Delivery updates are read by asking Sent for the status instead.
INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)
```

Checking the templates:

```text
$ python -m order_updates.cli templates
Order confirmed: sent_Order_Confirmed
  Using sent_Order_Confirmed.
```

The command prints one such pair for each status.

## Screenshots

The screenshots come from the running app with sample data for a fictional shop.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dashboard.png" alt="Order dashboard with stats and a readiness card that says WhatsApp is not set up"></td>
    <td width="50%"><img src="docs/screenshots/orders.png" alt="Order list with a status, the channel of the latest update, the carrier and a button for the next status"></td>
  </tr>
  <tr>
    <td align="center">The Readiness card says which channels exist and what fallback needs.</td>
    <td align="center">Each order shows its status, the channel of its latest update and the next step.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/route-log.png" alt="Route log for an order with a WhatsApp route that failed and an SMS route that delivered"></td>
    <td width="50%"><img src="docs/screenshots/failed-update.png" alt="A failed update with Sent's error code DELIVERY_003, a fix and a Retry button"></td>
  </tr>
  <tr>
    <td align="center">The route log shows a WhatsApp attempt that failed and the SMS route that delivered.</td>
    <td align="center">A failed update shows Sent's error code, a fix and a Retry button.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/tracking-page.png" alt="Customer tracking page with four steps and the carrier"></td>
    <td width="50%"><img src="docs/screenshots/sign-in.png" alt="Admin sign-in page with a password field"></td>
  </tr>
  <tr>
    <td align="center">The customer sees where the order stands without signing in.</td>
    <td align="center">The dashboard sits behind a sign-in page.</td>
  </tr>
</table>

## Channel behaviour

| Channel mode | What the app sends to Sent | What happens when a route fails |
| --- | --- | --- |
| Auto | No `channel` field | Sent reroutes to another channel that can reach the phone, up to 3 routes. |
| SMS only | `channel: ["sms"]` | The update fails. Nothing else is tried. |
| WhatsApp only | `channel: ["whatsapp"]` | The update fails. Nothing else is tried. |
| RCS only | `channel: ["rcs"]` | The update fails. Nothing else is tried. |

Sent fires `message.queued` and `message.routed` again for every reroute, and each reroute is charged as one attempt. The channel on a terminal event is the channel that was attempted, and `payload.body` is the text as that channel rendered it. The route log shows both. A message that Meta's sending limit rejects on WhatsApp reroutes to SMS only when an SMS route exists.

Sandbox responses are sample data, so reading a sandbox message back returns 404. The app does not poll in sandbox mode and keeps the update queued.

## Order statuses

| From | Allowed next statuses |
| --- | --- |
| Confirmed | Shipped, out for delivery, delivered |
| Shipped | Out for delivery, ready for pickup, delivered |
| Out for delivery | Ready for pickup, delivered |
| Ready for pickup | Delivered |

Skipping a step is allowed and going backwards is not. Posting the status an order already has changes nothing and sends nothing. An order whose customer opted out still advances, and its update is recorded as blocked.

| Status | Template | Variables |
| --- | --- | --- |
| Confirmed | `sent_Order_Confirmed` | `customer_name`, `order_number` |
| Shipped | `sent_Order_Shipped` | `customer_name`, `order_number` |
| Out for delivery | `sent_Delivery_Update_3`, then `sent_Delivery_Update_4` | `order_number`, `delivery_date` |
| Delivered | `sent_Delivery_Confirmation_5` | `customer_name`, `order_number` |
| Ready for pickup | `sent_Order_Pick_Up_No_Cta_4` | `customer_name`, `order_number`, `pickup_location` |

These are Sent's approved templates and they exist on every account. Each setting can hold a comma-separated list, and the first approved template wins.

## Key integration points

An update is one call. Leaving `channel` out is what turns on automatic detection and fallback ([`order_updates/sentclient.py`](order_updates/sentclient.py)):

```python
client.messages.send(
    to=[phone],
    template={"name": template, "parameters": parameters},
    idempotency_key=key,
    **({"channel": [mode]} if mode != "auto" else {}),
)
```

Webhooks are verified before anything else happens. The signature is an HMAC-SHA256 over `id.timestamp.body`, compared in constant time ([`order_updates/webhooks.py`](order_updates/webhooks.py)):

```python
key = base64.b64decode(secret.removeprefix("whsec_"))
signed = f"{webhook_id}.{timestamp}.{body}".encode()
expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode()
```

Each event is claimed by its id before it is applied, and the claim is released when applying fails, so Sent delivers the event again and a finished event is never applied twice.

## Failure behavior

| What goes wrong | What the app does |
| --- | --- |
| Sent is slow or down | The call times out after 15 seconds, the update is marked as an error and the operator can retry. |
| The same status is posted twice | Nothing changes and no second text is sent. |
| A retry after a failure at Sent | The retry uses the same key with a numbered suffix, so Sent treats it as a new request. |
| The customer opted out | The update is recorded as blocked with `BUSINESS_004` and nothing is sent. |
| A pinned channel is not available | The update fails with Sent's reason and a fix, and no other channel is tried. |
| A webhook arrives out of order | The newest event by timestamp wins, and a delivered update never moves back. |
| A webhook names a message that does not exist | The event is stored and ignored. |
| The webhook secret is missing | The webhook answers 503. Texts still go out, and the app polls the status. |
| The signature is wrong or the timestamp is more than five minutes old | The request is refused. |
| Processing a webhook fails | The event is released and the app answers 500, so Sent delivers it again. |
| A template is not approved | The next template in the list is used, and the readiness card says so. |
| Someone keeps guessing the password | After five failures within five minutes, sign-in answers 429. |

## Security design

Webhook signatures are verified in constant time, requests older than five minutes are refused and each event id is processed once.

The dashboard and every admin API sit behind a sign-in page when `ADMIN_PASSWORD` is set. A correct password sets an `HttpOnly` session cookie with `SameSite=Lax` that is valid for 12 hours. Five failed attempts within five minutes from one address are refused.

The tracking page only returns the order that belongs to a long random token, and it never lists other orders or shows a phone number.

Everything a user types is escaped in the browser, and the app never builds HTML from user data. Secrets come only from environment variables, and `.env` and the database are in `.gitignore`. Dependabot, `pip-audit`, CodeQL and GitHub secret scanning watch the repository, and [SECURITY.md](SECURITY.md) explains how to report a vulnerability.

## Configuration

All settings are environment variables, usually kept in `.env`. [`.env.example`](.env.example) is a good starting point.

| Variable | Default | Description |
| --- | --- | --- |
| `SENT_DM_API_KEY` | empty | API key from the Sent dashboard. Without it orders are saved and no text is sent. |
| `SENT_DM_WEBHOOK_SECRET` | empty | Webhook signing secret, written by the `webhook` command. Without it the app polls for status. |
| `SENT_SANDBOX` | `false` | Validates requests without sending anything. |
| `BUSINESS_NAME` | `Maple Street Goods` | Business name shown in the dashboard. Its initials become the order number prefix. |
| `BUSINESS_TIMEZONE` | `America/New_York` | IANA timezone for dates on the dashboard and in the tracking page. |
| `DEFAULT_COUNTRY_CODE` | `+1` | Country code preselected in the new order form. |
| `CARRIERS` | `UPS,FedEx,USPS` | Comma-separated list of carriers staff can choose. |
| `PICKUP_LOCATION` | empty | Address used in the ready for pickup text. |
| `TEMPLATE_CONFIRMED` | `sent_Order_Confirmed` | Template list for the confirmation. |
| `TEMPLATE_SHIPPED` | `sent_Order_Shipped` | Template list for the shipped update. |
| `TEMPLATE_OUT_FOR_DELIVERY` | `sent_Delivery_Update_3,sent_Delivery_Update_4` | Template list for the out for delivery update. |
| `TEMPLATE_DELIVERED` | `sent_Delivery_Confirmation_5` | Template list for the delivered update. |
| `TEMPLATE_READY_FOR_PICKUP` | `sent_Order_Pick_Up_No_Cta_4` | Template list for the ready for pickup update. |
| `ADMIN_PASSWORD` | empty | Password for the sign-in page. At least 10 characters is required to avoid a warning. When it is empty the dashboard is open to anyone who can reach the server. |
| `TRUST_PROXY` | empty | Number of proxies in front of the app, for example `1`, so that rate limits use the real visitor address. |
| `ORDERS_PER_HOUR_PER_IP` | `30` | How many orders one address may create per hour. |
| `DATABASE_URL` | empty | Postgres connection string. When it is set the app uses Postgres. `POSTGRES_URL` works too. |
| `PUBLIC_BASE_URL` | empty | Public address of the app, used to build tracking links. |
| `PRIVACY_URL` | empty | Link to your privacy policy, shown on the tracking page. |
| `TERMS_URL` | empty | Link to your terms of service, shown on the tracking page. |
| `PORT` | `8000` | HTTP port used by the Docker image. |

With no `DATABASE_URL` the app keeps orders in `./data/orders.db`.

## API

These endpoints are open:

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/config` | Business name, carriers, timezone, default country code and links. |
| `GET` | `/api/track/:token` | One order's steps, carrier, tracking number and delivery date. |
| `POST` | `/webhooks/sent` | Receives Sent webhooks. |
| `GET` | `/healthz` | Liveness check. |

These endpoints belong to the dashboard. Everything except the three sign-in endpoints needs a valid session when `ADMIN_PASSWORD` is set:

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/admin/login` | Signs in with `{ "password": "..." }` and sets the session cookie. |
| `POST` | `/api/admin/logout` | Clears the session cookie. |
| `GET` | `/api/admin/session` | Says whether sign-in is required and whether the caller is signed in. |
| `GET` | `/api/admin/readiness` | Channels found on the account, whether fallback is possible and whether US sending is ready. |
| `GET` | `/api/admin/orders` | All orders with their updates and attempts. |
| `POST` | `/api/admin/orders` | Creates an order and sends the confirmation. |
| `GET` | `/api/admin/orders/:id` | One order with its route log. |
| `POST` | `/api/admin/orders/:id/status` | Moves an order to a later status and sends its update. |
| `POST` | `/api/admin/messages/:id/retry` | Retries an update that failed. |

```bash
curl -c cookies.txt -X POST http://localhost:8000/api/admin/login \
  -H "Content-Type: application/json" -d '{"password":"YOUR_ADMIN_PASSWORD"}'

curl -b cookies.txt -X POST http://localhost:8000/api/admin/orders \
  -H "Content-Type: application/json" \
  -d '{"customerName":"Emily Carter","phone":"+14155550132","summary":"Cast iron skillet","carrier":"UPS","channelMode":"auto"}'
```

## Project layout

```text
order_updates/
  main.py          App factory, error handlers and static pages
  api.py           Public, session and admin routes
  updates.py       Creating orders, sending updates and retries
  kinds.py         The update for each status and its template
  lifecycle.py     Message events, attempts and status polling
  webhooks.py      Signature check and event handling
  state.py         Shared app state and database sessions
  sentclient.py    The only code that calls the Sent SDK
  readiness.py     Channel and template checks
  auth.py          Sign-in and session cookies
  config.py        Settings read from the environment
  models.py        Database tables
  static/          Dashboard, tracking page, styles and fonts
docs/              Banner, diagram, screenshots and the sending guide
scripts/           Prose check used by CI
Dockerfile         Image for Render or any container host
render.yaml        Render blueprint
```

## Deploying

The Render button above uses `render.yaml`. Set `SENT_DM_API_KEY`, `BUSINESS_NAME`, `ADMIN_PASSWORD` and a Postgres `DATABASE_URL` when Render asks. After the first deploy, register the webhook with your service address:

```bash
python -m order_updates.cli webhook https://YOUR-SERVICE.onrender.com
```

Then add the printed secret to the service as `SENT_DM_WEBHOOK_SECRET` and redeploy. Any host that runs a container works the same way with the `Dockerfile`. The image listens on `PORT`, defaults to 8000 and keeps SQLite data in `/app/data`, so mount a volume there if you do not use Postgres.

The app is a long-running server and keeps no state in memory that matters, but it is not a serverless function. Hosts that stop the process between requests need Postgres and a webhook secret.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for the checks to run before a pull request, and [SECURITY.md](SECURITY.md) for reporting a vulnerability. The project is under the [MIT License](LICENSE).

## FAQ

Why does the app not choose the channel itself?
Sent already knows which channels can reach a phone, and it reroutes a failed message without another request. Choosing in this app would repeat that work and would lose the reroute.

Do I need WhatsApp to use this?
No. With only SMS connected, every update goes out by SMS and the app works. A failed update is not retried on another channel, because there is no other channel. Connect WhatsApp or RCS to get fallback.

Can I pin an order to one channel?
Yes. Choose SMS only, WhatsApp only or RCS only in the new order form. The update fails when that channel fails, and the dashboard says why.

Why do I see two texts for one update?
You should not. Each update has one idempotency key, so a double click or a retry returns the first message. A reroute is one message that tried more than one route.

Why is an update still queued in sandbox mode?
Sandbox responses are sample data and cannot be read back. Turn `SENT_SANDBOX` off to see real statuses.

Why did an update to a US phone fail?
US carriers need a registered sender. Finish 10DLC registration in the Sent dashboard, then use Retry on the failed update.

Can customers reply to these texts?
The order templates are one way. Replies go to Sent, and handling them is outside what this repo does.

Where is the data kept?
In `./data/orders.db` by default, or in the Postgres database named by `DATABASE_URL`.
