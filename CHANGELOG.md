# Changelog

## [Unreleased]

## [1.0.5] - 2027-01-01

- fix(plugins): enable npm OIDC trusted publishing across 28 npm packages [release:patch]
- ci(plugins): add npm OIDC publish workflows for 28 live npm packages

## [1.0.4] - 2027-01-01

- fix(plugins): enforce fail-closed auth, refund/lock guards, and invoice ownership across 23 plugins

## [1.0.3] - 2026-12-30

- fix(plugins,sdks): harden webhook env parity, retry storms, SSRF, redirects & release scripts (Waves 3-10)

## 1.0.2 (2026-12-09)

- Align RFC 9457 Problem Details `type` URIs with Paymos Core (`https://paymos.io/docs/errors/codes#<code>`).
- Emit `Content-Type: application/problem+json; charset=utf-8`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store` on error responses when supported by the response object.

## 1.0.1 (2026-12-09)

- Enforce authenticated Directus user accountability on `/paymos/checkout` and `/paymos/invoices/:id`, require raw webhook body bytes, and standardize RFC 9457 error responses without leaking internal exception messages.

## 1.0.0 (2026-12-06)

- Initial release of `directus-extension-paymos` for Directus 11.
- Adds `/paymos/checkout`, `/paymos/invoices/:id`, and HMAC-SHA256-verified `/paymos/webhook` endpoints powered by `@paymos/sdk`.
