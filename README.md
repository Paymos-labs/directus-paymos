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
# Optional: lock non-admin crypto checkouts (USDT, USDC, USD1, DAI, XAUT) to a single network
PAYMOS_DEFAULT_NETWORK=TRC20
# Optional opt-in overrides (default: false — keep disabled unless explicitly needed)
PAYMOS_ALLOW_CLIENT_ID_OVERRIDE=false
PAYMOS_ALLOW_CROSS_USER_INVOICE_ACCESS=false
```

## Endpoints & Security Model

The extension registers three routes under `/paymos`:

- `POST /paymos/checkout` — Requires an authenticated Directus user (`req.accountability.user`). For non-admin callers (`accountability.admin !== true`), `projectId` is locked to `PAYMOS_PROJECT_ID`, `clientId` is bound to `accountability.user` (unless `PAYMOS_ALLOW_CLIENT_ID_OVERRIDE=true`), `network` is stripped for fiat currencies and locked to `PAYMOS_DEFAULT_NETWORK` when configured on crypto currencies, and `externalOrderId` is automatically prefixed with `u_<userId>_` to prevent cross-user order collisions. Returns `{ invoiceId, paymentUrl, status, amount, currency }`.
- `GET /paymos/invoices/:id` — Requires an authenticated Directus user and enforces invoice ownership (`invoice.order.clientId === accountability.user`). Non-admin callers attempting to read another user's or an unowned invoice receive RFC 9457 `403 forbidden_invoice_access` unless `accountability.admin === true` or `PAYMOS_ALLOW_CROSS_USER_INVOICE_ACCESS=true`.
- `POST /paymos/webhook` — Verify incoming Paymos `X-Webhook-Signature` webhook signatures via `@paymos/sdk` `WebhookVerifier` with strict environment (`is_test`) parity checks.

## License

MIT — © 2026 Paymos Labs
