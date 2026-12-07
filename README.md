# directus-extension-paymos

Official [Paymos](https://paymos.io) crypto payment gateway endpoint extension for **Directus 11**.

Accept 4 stablecoins (**USDT, USDC, USD1, DAI**) and **gold-backed XAUT** across **13 mainnet networks** for deposits (11 networks for withdrawals; NEAR and Sui are deposit-only) into a unified merchant balance per asset, with no forced conversion, no rolling reserves, and HMAC-SHA256 verified webhooks.

- Website: [paymos.io](https://paymos.io)
- Documentation: [paymos.io/docs/overview](https://paymos.io/docs/overview)
- Server SDK Docs: [paymos.io/docs/server-sdks](https://paymos.io/docs/server-sdks)

## Installation

Install directly from the Directus Marketplace or via npm:

```bash
npm install directus-extension-paymos
```

## Configuration

Set the following environment variables on your Directus instance:

```env
PAYMOS_API_KEY=pk_live_...
PAYMOS_API_SECRET=...
PAYMOS_PROJECT_ID=prj_...
PAYMOS_WEBHOOK_SECRET=whsec_...
# Optional (defaults to https://api.paymos.io)
PAYMOS_BASE_URL=https://api.paymos.io
```

## Endpoints

The extension registers three routes under `/paymos`:

- `POST /paymos/checkout` — Create a hosted Paymos invoice (`amount`, `currency`, `projectId`, `externalOrderId`, `network`). Returns `{ invoiceId, paymentUrl, status, amount, currency }`.
- `GET /paymos/invoices/:id` — Retrieve live invoice status from Paymos.
- `POST /paymos/webhook` — Verify incoming Paymos `X-Webhook-Signature` webhook signatures via `@paymos/sdk` `WebhookVerifier`.

## License

MIT — © 2026 Paymos Labs
