# SPEC-04 — Deployment profiles, mTLS, certificate rotation, BTP token

Phase 3 · `packages/sap/src/transport.ts` · Status: specified

Most of this spec comes from the reference integration's connection model,
which has worked across many customers' S/4HANA systems. It is adapted to a
read-only connector and to the platform's `SecretSealer`.

## Deployment profiles

| Profile | Base URL | Auth on every call | Notes |
|---|---|---|---|
| `public-cloud` | `https://<tenant>-api.s4hana.cloud.sap` | mTLS (communication arrangement holds our certificate) | Communication scenario with the four APIs, read-only |
| `private-cloud` | the customer's Gateway host, or a BTP app in front | mTLS, or mTLS + BTP token | no internal-order limits; SOAP (not used here) under `/sap/bc/srt/scs/` |
| `on-premise` | Gateway host through VPN / reverse proxy (M15 Network) | mTLS where the Gateway supports it, else basic auth of the technical user | `sap-client` query parameter |

BTP mode for `private-cloud` / `on-premise`: `none`, `personal` (the
customer's own BTP app) or `multi-tenant` (a shared Relentix app, URL from
platform config). Multi-tenant is **not** offered in the MVP: it adds a
shared component in front of every customer.

## No passwords where avoidable: mTLS

- The platform holds a client key pair per deployment. The private key lives
  sealed (`SecretSealer`, context `sap:client-cert:<version>`); the public
  certificate is shown to the admin in the connection wizard to register in
  SAP (communication user / arrangement, or the BTP service key).
- Every request to SAP (and to the BTP token URL) uses an undici `Agent` with
  `connect: { cert, key }`. TLS 1.2+.
- Basic auth (technical user and password, sealed) is the fallback for an
  on-premise Gateway without certificate login.

## Certificate rotation without downtime

- Load the **two newest** key versions at startup.
- Each connection records `confirmedCertVersion`: the version the customer
  registered (set when the admin saves the wizard page that showed it).
- Each call uses `min(newest, confirmedCertVersion)`: a customer keeps
  working on the old certificate until they register the new one.
- An alert fires 30 days before the used certificate expires; the runbook
  (M15) covers renewal.

## BTP token

- For `personal` mode: `POST {certUrl}` with
  `grant_type=client_credentials&client_id=…` over mTLS (no client secret).
- The token is cached on the connection (sealed) with its expiry and
  refreshed **5 minutes before** it expires; concurrent refreshes are
  single-flighted (as `airtableTokenResolver` does).
- Sent as `x-approuter-authorization: Bearer <token>` on every call.
- For a personal app, prefill `clientId` and `certUrl` from the app's
  `/connection-info` when it answers.

## Probing the profile

When the profile is unknown, the wizard calls the cheapest read
(`API_BUSINESS_PARTNER/$metadata`) the possible ways **at once** (public
cloud, private cloud direct, private cloud through BTP) and saves the first
that answers 200. A 401/403 is reported (the certificate is not registered
yet) and is not a "winner".

## Scoping

The wizard reads sales organizations (`API_SALESORGANIZATION_SRV`, candidate)
and the admin picks one; it becomes the `scope` value of SPEC-03. This is the
counterpart of the reference's company-code choice.

## Egress

The SAP host (and `certUrl`) are added to the egress proxy allowlist when
the connection is saved; nothing else on that network is reachable (M15).

## Acceptance (tests, against `FakeSapOData` with TLS)

- The fake accepts only the registered certificate; another one gets 401.
- Rotation: with versions 1 and 2 loaded and `confirmed = 1`, calls use 1;
  after confirming 2, calls use 2.
- Token refreshed when 5 minutes remain, once for concurrent calls, and sent
  in `x-approuter-authorization`.
- Probe picks the answering profile; 401 everywhere → "register the
  certificate first".
