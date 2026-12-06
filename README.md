# directus-extension-paymos

Official [Paymos](https://paymos.io) non-custodial stablecoin payment endpoint extension for **Directus 11**.

Accept **USDT, USDC, USD1, DAI, and gold-backed XAUT** across **13 blockchain networks** (TRON, Ethereum, Polygon, Arbitrum, Optimism, Base, BNB Smart Chain, Avalanche, Solana, TON, and more) with 0% chargeback risk and HMAC-SHA256 verified webhooks.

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
PAYMOS_API_KEY=pm_live_...
PAYMOS_API_SECRET=...
PAYMOS_PROJECT_ID=...
PAYMOS_WEBHOOK_SECRET=whsec_...
# Optional (defaults to https://api.paymos.io)
PAYMOS_BASE_URL=https://api.paymos.io
```

## Endpoints

The extension registers three routes under `/paymos`:

- `POST /paymos/checkout` — Create a hosted Paymos stablecoin invoice (`amount`, `currency`, `projectId`, `externalOrderId`, `network`). Returns `{ invoiceId, paymentUrl, status, amount, currency }`.
- `GET /paymos/invoices/:id` — Retrieve live invoice status from Paymos.
- `POST /paymos/webhook` — Verify incoming Paymos `X-Webhook-Signature` webhook signatures via `@paymos/sdk` `WebhookVerifier`.

## License

MIT — © 2026 Paymos Labs
