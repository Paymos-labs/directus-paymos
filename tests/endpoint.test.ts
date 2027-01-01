import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Invoice } from "@paymos/sdk";
import directusPaymosEndpoint, {
  registerPaymosEndpoint,
  type DirectusRequestLike,
  type DirectusResponseLike,
  type DirectusRouteHandler,
  type DirectusRouterLike,
} from "../src/index";

function createMockRouter() {
  const routes = new Map<string, DirectusRouteHandler>();
  const router: DirectusRouterLike = {
    get(path, handler) {
      routes.set(`GET ${path}`, handler);
    },
    post(path, handler) {
      routes.set(`POST ${path}`, handler);
    },
  };
  return { router, routes };
}

function createMockRes() {
  let statusCode = 200;
  let body: unknown;
  const headers: Record<string, string> = {};
  const res: DirectusResponseLike = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeader: (name: string) => headers[name.toLowerCase()],
  };
}

describe("directus-extension-paymos", () => {
  it("exports Directus endpoint id 'paymos'", () => {
    expect(directusPaymosEndpoint.id).toBe("paymos");
    expect(typeof directusPaymosEndpoint.handler).toBe("function");
  });

  it("POST /checkout validates amount/projectId and returns canonical invoiceId and paymentUrl", async () => {
    const { router, routes } = createMockRouter();
    const create = vi.fn().mockResolvedValue({
      invoiceId: "inv_dir_001",
      paymentUrl: "https://pay.paymos.io/inv_dir_001",
      status: "awaiting_payment",
      order: { externalId: "u_test-user_dir-42", clientId: "test-user", amount: "25.00", currency: "USD" },
    } as Invoice);

    registerPaymosEndpoint(
      router,
      { env: { PAYMOS_PROJECT_ID: "proj_dir" } },
      { client: { invoices: { create, get: vi.fn() } } }
    );
    const handler = routes.get("POST /checkout")!;

    const bad = createMockRes();
    await handler({ body: {}, headers: {}, accountability: { user: "test-user" } }, bad.res);
    expect(bad.getStatus()).toBe(400);

    const ok = createMockRes();
    await handler(
      {
        body: { amount: "25.00", currency: "usd", externalOrderId: "dir-42" },
        headers: {},
        accountability: { user: "test-user" },
      },
      ok.res
    );
    expect(ok.getStatus()).toBe(200);
    expect(create).toHaveBeenCalledWith({
      projectId: "proj_dir",
      amount: "25.00",
      currency: "USD",
      externalOrderId: "u_test-user_dir-42",
      network: undefined,
      clientId: "test-user",
    });
    expect(ok.getBody()).toEqual({
      invoiceId: "inv_dir_001",
      paymentUrl: "https://pay.paymos.io/inv_dir_001",
      status: "awaiting_payment",
      amount: "25.00",
      currency: "USD",
    });
  });

  it("POST /checkout returns 401 without authenticated accountability.user", async () => {
    const { router, routes } = createMockRouter();
    const create = vi.fn();
    registerPaymosEndpoint(
      router,
      { env: { PAYMOS_PROJECT_ID: "proj_dir" } },
      { client: { invoices: { create, get: vi.fn() } } }
    );
    const handler = routes.get("POST /checkout")!;

    const invalidAccountabilities: Array<DirectusRequestLike["accountability"]> = [
      undefined,
      null,
      {},
      { user: null },
      { user: "" },
      { user: "   " },
    ];
    for (const accountability of invalidAccountabilities) {
      const out = createMockRes();
      await handler(
        {
          body: { amount: "25.00", currency: "USD" },
          headers: {},
          accountability,
        },
        out.res
      );
      expect(out.getStatus()).toBe(401);
      expect(out.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
      expect(out.getHeader("x-content-type-options")).toBe("nosniff");
      expect(out.getHeader("cache-control")).toBe("no-store");
      expect(out.getBody()).toEqual({
        type: "https://paymos.io/docs/errors/codes#authentication_required",
        title: "Unauthorized",
        status: 401,
        detail: "Authentication required",
        code: "authentication_required",
      });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("GET /invoices/:id proxies to Paymos invoices.get for invoice owner", async () => {
    const { router, routes } = createMockRouter();
    const get = vi.fn().mockResolvedValue({
      invoiceId: "inv_dir_002",
      status: "paid",
      order: { externalId: "u_test-user_1", clientId: "test-user", amount: "25.00", currency: "USD" },
    } as Invoice);

    registerPaymosEndpoint(router, {}, { client: { invoices: { create: vi.fn(), get } } });
    const handler = routes.get("GET /invoices/:id")!;
    const out = createMockRes();
    await handler({ params: { id: "inv_dir_002" }, headers: {}, accountability: { user: "test-user" } }, out.res);
    expect(out.getStatus()).toBe(200);
    expect(get).toHaveBeenCalledWith("inv_dir_002");
  });

  it("GET /invoices/:id returns 401 without authenticated accountability.user", async () => {
    const { router, routes } = createMockRouter();
    const get = vi.fn();
    registerPaymosEndpoint(router, {}, { client: { invoices: { create: vi.fn(), get } } });
    const handler = routes.get("GET /invoices/:id")!;

    const invalidAccountabilities: Array<DirectusRequestLike["accountability"]> = [
      undefined,
      null,
      {},
      { user: null },
      { user: "" },
      { user: "   " },
    ];
    for (const accountability of invalidAccountabilities) {
      const out = createMockRes();
      await handler(
        {
          params: { id: "inv_dir_002" },
          headers: {},
          accountability,
        },
        out.res
      );
      expect(out.getStatus()).toBe(401);
      expect(out.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
      expect(out.getHeader("x-content-type-options")).toBe("nosniff");
      expect(out.getHeader("cache-control")).toBe("no-store");
      expect(out.getBody()).toEqual({
        type: "https://paymos.io/docs/errors/codes#authentication_required",
        title: "Unauthorized",
        status: 401,
        detail: "Authentication required",
        code: "authentication_required",
      });
    }
    expect(get).not.toHaveBeenCalled();
  });

  it("POST /webhook verifies valid X-Webhook-Signature and rejects tampered payloads", () => {
    const secret = "whsec_directus_test";
    const { router, routes } = createMockRouter();
    registerPaymosEndpoint(router, { env: { PAYMOS_WEBHOOK_SECRET: secret } });
    const handler = routes.get("POST /webhook")!;

    const ts = Math.floor(Date.now() / 1000);
    const rawBody = JSON.stringify({
      event_id: "evt_dir_1",
      event_type: "invoice.paid",
      version: 1,
      occurred_at: ts,
      data: { invoice_id: "inv_dir_003", is_test: true },
    });
    const sig = createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
    const sigHeader = `t=${ts},v1=${sig}`;

    const ok = createMockRes();
    const reqOk: DirectusRequestLike = {
      rawBody,
      headers: {
        "X-Webhook-Signature": sigHeader,
      },
    };
    handler(reqOk, ok.res);
    expect(ok.getStatus()).toBe(200);
    expect(ok.getBody()).toEqual({ received: true, verified: true, eventType: "invoice.paid" });

    const bad = createMockRes();
    handler(
      {
        rawBody: rawBody.replace("inv_dir_003", "inv_tampered"),
        headers: {
          "X-Webhook-Signature": sigHeader,
        },
      },
      bad.res
    );
    expect(bad.getStatus()).toBe(401);

    const okBuf = createMockRes();
    handler(
      {
        rawBody: Buffer.from(rawBody, "utf8"),
        headers: {
          "X-Webhook-Signature": sigHeader,
        },
      },
      okBuf.res
    );
    expect(okBuf.getStatus()).toBe(200);

    const invalidJsonBody = "{not-json";
    const invalidJsonSig = createHmac("sha256", secret).update(`${ts}.${invalidJsonBody}`).digest("hex");
    const badJson = createMockRes();
    handler(
      {
        rawBody: invalidJsonBody,
        headers: {
          "X-Webhook-Signature": `t=${ts},v1=${invalidJsonSig}`,
        },
      },
      badJson.res
    );
    expect(badJson.getStatus()).toBe(400);
  });

  it("POST /webhook returns 400 when rawBody is missing or empty without re-serializing req.body", () => {
    const secret = "whsec_directus_test";
    const { router, routes } = createMockRouter();
    registerPaymosEndpoint(router, { env: { PAYMOS_WEBHOOK_SECRET: secret } });
    const handler = routes.get("POST /webhook")!;

    const ts = Math.floor(Date.now() / 1000);
    const parsedBody = {
      event_id: "evt_dir_2",
      event_type: "invoice.paid",
      version: 1,
      occurred_at: ts,
      data: { invoice_id: "inv_dir_004" },
    };
    const serialized = JSON.stringify(parsedBody);
    const sig = createHmac("sha256", secret).update(`${ts}.${serialized}`).digest("hex");
    const sigHeader = `t=${ts},v1=${sig}`;

    for (const rawBody of [undefined, "", "   ", Buffer.alloc(0)]) {
      const out = createMockRes();
      handler(
        {
          body: parsedBody,
          rawBody,
          headers: {
            "X-Webhook-Signature": sigHeader,
          },
        },
        out.res
      );
      expect(out.getStatus()).toBe(400);
      expect(out.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
      expect(out.getBody()).toEqual({
        type: "https://paymos.io/docs/errors/codes#raw_body_required",
        title: "Bad Request",
        status: 400,
        detail: "Non-empty rawBody is required for webhook signature verification",
        code: "raw_body_required",
      });
    }
  });

  it("emits RFC 9457 problem details with https://paymos.io/docs/errors/codes# URIs, zero err.message leaks, and supports minimal/Express-like response mocks", async () => {
    const { router, routes } = createMockRouter();
    const secretUpstreamError = "upstream failure leaking sk_live_sensitive_token_12345";
    const create = vi.fn().mockRejectedValue(new Error(secretUpstreamError));
    const get = vi.fn().mockRejectedValue(new Error(secretUpstreamError));
    const loggerError = vi.fn();

    registerPaymosEndpoint(
      router,
      { env: { PAYMOS_PROJECT_ID: "proj_dir" }, logger: { error: loggerError } },
      { client: { invoices: { create, get } } }
    );

    const checkoutHandler = routes.get("POST /checkout")!;
    const checkoutOut = createMockRes();
    await checkoutHandler(
      { body: { amount: "10.00", currency: "USD" }, headers: {}, accountability: { user: "u1" } },
      checkoutOut.res
    );
    expect(checkoutOut.getStatus()).toBe(500);
    expect(checkoutOut.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
    expect(checkoutOut.getHeader("x-content-type-options")).toBe("nosniff");
    expect(checkoutOut.getHeader("cache-control")).toBe("no-store");
    expect(checkoutOut.getBody()).toEqual({
      type: "https://paymos.io/docs/errors/codes#checkout_failed",
      title: "Internal Server Error",
      status: 500,
      detail: "Paymos checkout failed",
      code: "checkout_failed",
    });
    expect(JSON.stringify(checkoutOut.getBody())).not.toContain("sk_live_sensitive_token_12345");
    expect(JSON.stringify(checkoutOut.getBody())).not.toContain("upstream failure");

    const getHandler = routes.get("GET /invoices/:id")!;
    const getOut = createMockRes();
    await getHandler({ params: { id: "inv_1" }, headers: {}, accountability: { user: "u1" } }, getOut.res);
    expect(getOut.getStatus()).toBe(500);
    expect(getOut.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
    expect(getOut.getBody()).toEqual({
      type: "https://paymos.io/docs/errors/codes#invoice_fetch_failed",
      title: "Internal Server Error",
      status: 500,
      detail: "Failed to fetch invoice",
      code: "invoice_fetch_failed",
    });
    expect(JSON.stringify(getOut.getBody())).not.toContain("sk_live_sensitive_token_12345");

    // Minimal response mock with only status() and json() remains compatible
    let minimalStatus = 200;
    let minimalBody: unknown;
    const minimalRes: DirectusResponseLike = {
      status(code: number) {
        minimalStatus = code;
        return minimalRes;
      },
      json(payload: unknown) {
        minimalBody = payload;
      },
    };
    await checkoutHandler({ body: {}, headers: {}, accountability: { user: "u1" } }, minimalRes);
    expect(minimalStatus).toBe(400);
    expect(minimalBody).toEqual({
      type: "https://paymos.io/docs/errors/codes#amount_required",
      title: "Bad Request",
      status: 400,
      detail: "amount is required",
      code: "amount_required",
    });

    // Express-style response mock using type() and header()
    const expressHeaders: Record<string, string> = {};
    let expressType = "";
    const expressRes: DirectusResponseLike = {
      type(ct: string) {
        expressType = ct;
        return expressRes;
      },
      header(name: string, value: string) {
        expressHeaders[name.toLowerCase()] = value;
        return expressRes;
      },
      status() {
        return expressRes;
      },
      json() {},
    };
    await checkoutHandler({ body: {}, headers: {}, accountability: { user: "u1" } }, expressRes);
    expect(expressType).toBe("application/problem+json; charset=utf-8");
    expect(expressHeaders["x-content-type-options"]).toBe("nosniff");
    expect(expressHeaders["cache-control"]).toBe("no-store");
  });

  it("POST /checkout omits env var names when projectId is missing", async () => {
    const { router, routes } = createMockRouter();
    registerPaymosEndpoint(
      router,
      { env: {} },
      { client: { invoices: { create: vi.fn(), get: vi.fn() } } }
    );
    const handler = routes.get("POST /checkout")!;

    const out = createMockRes();
    await handler(
      { body: { amount: "10.00", currency: "USD" }, headers: {}, accountability: { user: "u1" } },
      out.res
    );
    expect(out.getStatus()).toBe(400);
    expect(out.getBody()).toEqual({
      type: "https://paymos.io/docs/errors/codes#project_id_required",
      title: "Bad Request",
      status: 400,
      detail: "projectId is required",
      code: "project_id_required",
    });
    expect(JSON.stringify(out.getBody())).not.toContain("PAYMOS_PROJECT_ID");
  });

  it("POST /webhook returns uniform 401 invalid_signature for missing secret, missing header, and invalid signature (zero config/env-var leak)", () => {
    const rawBody = JSON.stringify({ event_id: "evt_1", event_type: "invoice.paid", version: 1, occurred_at: 1700000000, data: {} });
    const expectedProblem = {
      type: "https://paymos.io/docs/errors/codes#invalid_signature",
      title: "Unauthorized",
      status: 401,
      detail: "Invalid Paymos webhook signature",
      code: "invalid_signature",
    };

    // 1. Unset PAYMOS_WEBHOOK_SECRET -> logs server-side and returns uniform 401 invalid_signature
    const unconfigured = createMockRouter();
    const loggerError = vi.fn();
    registerPaymosEndpoint(unconfigured.router, { env: {}, logger: { error: loggerError } });
    const unconfiguredHandler = unconfigured.routes.get("POST /webhook")!;

    const missingSecretOut = createMockRes();
    unconfiguredHandler({ rawBody, headers: { "X-Webhook-Signature": "t=1700000000,v1=" + "a".repeat(64) } }, missingSecretOut.res);
    expect(missingSecretOut.getStatus()).toBe(401);
    expect(missingSecretOut.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
    expect(missingSecretOut.getBody()).toEqual(expectedProblem);
    expect(JSON.stringify(missingSecretOut.getBody())).not.toContain("PAYMOS_WEBHOOK_SECRET");
    expect(JSON.stringify(missingSecretOut.getBody())).not.toContain("webhook_not_configured");
    expect(loggerError).toHaveBeenCalledTimes(1);

    // 2. Configured secret with missing X-Webhook-Signature header -> identical 401 invalid_signature
    const configured = createMockRouter();
    registerPaymosEndpoint(configured.router, { env: { PAYMOS_WEBHOOK_SECRET: "whsec_directus_test" } });
    const configuredHandler = configured.routes.get("POST /webhook")!;

    const missingHeaderOut = createMockRes();
    configuredHandler({ rawBody, headers: {} }, missingHeaderOut.res);
    expect(missingHeaderOut.getStatus()).toBe(401);
    expect(missingHeaderOut.getBody()).toEqual(expectedProblem);

    // 3. Configured secret with invalid signature -> identical 401 invalid_signature
    const invalidSigOut = createMockRes();
    configuredHandler({ rawBody, headers: { "X-Webhook-Signature": "t=1700000000,v1=" + "b".repeat(64) } }, invalidSigOut.res);
    expect(invalidSigOut.getStatus()).toBe(401);
    expect(invalidSigOut.getBody()).toEqual(expectedProblem);

    // 4. Empty rawBody returns 400 regardless of secret presence (zero secret-presence oracle)
    const emptyUnconfigured = createMockRes();
    unconfiguredHandler({ rawBody: "", headers: {} }, emptyUnconfigured.res);
    const emptyConfigured = createMockRes();
    configuredHandler({ rawBody: "", headers: {} }, emptyConfigured.res);
    expect(emptyUnconfigured.getStatus()).toBe(400);
    expect(emptyConfigured.getStatus()).toBe(400);
    expect(emptyUnconfigured.getBody()).toEqual(emptyConfigured.getBody());
  });

  it("POST /webhook enforces R9-A4-03 whsec_live_/whsec_test_ and strict boolean data.is_test parity (HTTP 403)", () => {
    const ts = Math.floor(Date.now() / 1000);
    const liveSecret = "whsec_live_directus_prod";
    const testSecret = "whsec_test_directus_sb";
    const unprefixed = "whsec_directus_legacy";

    const sendSigned = (
      env: Record<string, string | undefined>,
      secret: string,
      data: Record<string, unknown>,
    ) => {
      const { router, routes } = createMockRouter();
      registerPaymosEndpoint(router, { env });
      const handler = routes.get("POST /webhook")!;
      const rawBody = JSON.stringify({
        event_id: "evt_env_dir",
        event_type: "invoice.paid",
        version: 1,
        occurred_at: ts,
        data,
      });
      const sig = createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
      const out = createMockRes();
      handler(
        {
          rawBody,
          headers: { "X-Webhook-Signature": `t=${ts},v1=${sig}` },
        },
        out.res,
      );
      return out;
    };

    // 1. Sandbox event (is_test: true) against Live API key -> 403 environment_mismatch
    const sbInLive = sendSigned(
      { PAYMOS_API_KEY: "pk_live_prod", PAYMOS_WEBHOOK_SECRET: liveSecret },
      liveSecret,
      { invoice_id: "inv_1", is_test: true },
    );
    expect(sbInLive.getStatus()).toBe(403);
    expect(sbInLive.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
    expect(sbInLive.getHeader("x-content-type-options")).toBe("nosniff");
    expect(sbInLive.getHeader("cache-control")).toBe("no-store");
    expect(sbInLive.getBody()).toMatchObject({
      type: "https://paymos.io/docs/errors/codes#environment_mismatch",
      status: 403,
      code: "environment_mismatch",
    });

    // 2. Live event (is_test: false) against Sandbox API key -> 403 environment_mismatch
    const liveInSb = sendSigned(
      { PAYMOS_API_KEY: "pk_test_sb", PAYMOS_WEBHOOK_SECRET: testSecret },
      testSecret,
      { invoice_id: "inv_1", is_test: false },
    );
    expect(liveInSb.getStatus()).toBe(403);
    expect((liveInSb.getBody() as Record<string, unknown>).code).toBe("environment_mismatch");

    // 3. Explicit whsec_test_* secret conflicting with pk_live_* API key (and vice versa) -> 403
    const conflictLive = sendSigned(
      { PAYMOS_API_KEY: "pk_live_prod", PAYMOS_WEBHOOK_SECRET: testSecret },
      testSecret,
      { invoice_id: "inv_1", is_test: false },
    );
    expect(conflictLive.getStatus()).toBe(403);
    expect((conflictLive.getBody() as Record<string, unknown>).code).toBe("environment_mismatch");

    const conflictSb = sendSigned(
      { PAYMOS_API_KEY: "pk_test_sb", PAYMOS_WEBHOOK_SECRET: liveSecret },
      liveSecret,
      { invoice_id: "inv_1", is_test: true },
    );
    expect(conflictSb.getStatus()).toBe(403);
    expect((conflictSb.getBody() as Record<string, unknown>).code).toBe("environment_mismatch");

    // 4. API key omitted: infer expected environment from whsec_live_ / whsec_test_
    const inferredLive = sendSigned(
      { PAYMOS_WEBHOOK_SECRET: liveSecret },
      liveSecret,
      { invoice_id: "inv_1", is_test: true },
    );
    expect(inferredLive.getStatus()).toBe(403);
    expect((inferredLive.getBody() as Record<string, unknown>).code).toBe("environment_mismatch");

    const inferredSb = sendSigned(
      { PAYMOS_WEBHOOK_SECRET: testSecret },
      testSecret,
      { invoice_id: "inv_1", is_test: false },
    );
    expect(inferredSb.getStatus()).toBe(403);
    expect((inferredSb.getBody() as Record<string, unknown>).code).toBe("environment_mismatch");

    // 5. Missing or non-boolean data.is_test -> 403 environment_mismatch
    for (const badData of [
      { invoice_id: "inv_missing" },
      { invoice_id: "inv_str_f", is_test: "false" },
      { invoice_id: "inv_str_t", is_test: "true" },
      { invoice_id: "inv_0", is_test: 0 },
      { invoice_id: "inv_1", is_test: 1 },
      { invoice_id: "inv_null", is_test: null },
      { invoice_id: "inv_camel", isTest: false },
    ]) {
      const badOut = sendSigned({ PAYMOS_WEBHOOK_SECRET: unprefixed }, unprefixed, badData);
      expect(badOut.getStatus()).toBe(403);
      expect((badOut.getBody() as Record<string, unknown>).code).toBe("environment_mismatch");
    }

    // 6. Matching Live and Sandbox environments pass cleanly -> 200
    const liveOk = sendSigned(
      { PAYMOS_API_KEY: "pk_live_prod", PAYMOS_WEBHOOK_SECRET: liveSecret },
      liveSecret,
      { invoice_id: "inv_ok_live", is_test: false },
    );
    expect(liveOk.getStatus()).toBe(200);

    const sbOk = sendSigned(
      { PAYMOS_API_KEY: "pk_test_sb", PAYMOS_WEBHOOK_SECRET: testSecret },
      testSecret,
      { invoice_id: "inv_ok_sb", is_test: true },
    );
    expect(sbOk.getStatus()).toBe(200);
  });

  it("GET /invoices/:id rejects '.' and '..' dot-segments with HTTP 400 without calling client (R9-A4-05)", async () => {
    const { router, routes } = createMockRouter();
    const get = vi.fn();
    registerPaymosEndpoint(router, {}, { client: { invoices: { create: vi.fn(), get } } });
    const handler = routes.get("GET /invoices/:id")!;

    for (const dotId of [".", "..", " . ", " .. "]) {
      const out = createMockRes();
      await handler(
        { params: { id: dotId }, headers: {}, accountability: { user: "test-user" } },
        out.res,
      );
      expect(out.getStatus()).toBe(400);
      expect(out.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
      expect((out.getBody() as Record<string, unknown>).code).toBe("invalid_invoice_id");
    }
    expect(get).not.toHaveBeenCalled();
  });

  it("GET /invoices/:id blocks cross-user IDOR and unowned invoices with 403 while permitting owner, admin, and opt-in cross-user flag", async () => {
    const foreignInvoice = {
      invoiceId: "inv_user_b",
      status: "paid",
      order: { externalId: "u_user-b_ord1", clientId: "user-b", amount: "50.00", currency: "USD" },
    } as Invoice;

    const unownedInvoice = {
      invoiceId: "inv_unowned",
      status: "paid",
      order: { externalId: "legacy_ord1", amount: "10.00", currency: "USD" },
    } as Invoice;

    const get = vi.fn(async (id: string) =>
      id === "inv_unowned" ? unownedInvoice : foreignInvoice,
    );

    const { router, routes } = createMockRouter();
    registerPaymosEndpoint(router, {}, { client: { invoices: { create: vi.fn(), get } } });
    const handler = routes.get("GET /invoices/:id")!;

    // 1. Non-admin User A reading User B's invoice -> 403 forbidden_invoice_access
    const idorOut = createMockRes();
    await handler(
      { params: { id: "inv_user_b" }, headers: {}, accountability: { user: "user-a", admin: false } },
      idorOut.res,
    );
    expect(idorOut.getStatus()).toBe(403);
    expect(idorOut.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
    expect(idorOut.getHeader("x-content-type-options")).toBe("nosniff");
    expect(idorOut.getHeader("cache-control")).toBe("no-store");
    expect(idorOut.getBody()).toEqual({
      type: "https://paymos.io/docs/errors/codes#forbidden_invoice_access",
      title: "Forbidden",
      status: 403,
      detail: "You do not have permission to access this invoice",
      code: "forbidden_invoice_access",
    });
    expect(JSON.stringify(idorOut.getBody())).not.toContain("inv_user_b");

    // 2. Non-admin User A reading unowned invoice (missing order.clientId) -> 403 fail-closed
    const unownedOut = createMockRes();
    await handler(
      { params: { id: "inv_unowned" }, headers: {}, accountability: { user: "user-a" } },
      unownedOut.res,
    );
    expect(unownedOut.getStatus()).toBe(403);
    expect((unownedOut.getBody() as Record<string, unknown>).code).toBe("forbidden_invoice_access");

    // 3. Owner User B reading own invoice -> 200
    const ownerOut = createMockRes();
    await handler(
      { params: { id: "inv_user_b" }, headers: {}, accountability: { user: "user-b" } },
      ownerOut.res,
    );
    expect(ownerOut.getStatus()).toBe(200);
    expect(ownerOut.getBody()).toEqual(foreignInvoice);

    // 4. Admin reading User B's invoice -> 200
    const adminOut = createMockRes();
    await handler(
      { params: { id: "inv_user_b" }, headers: {}, accountability: { user: "admin-1", admin: true } },
      adminOut.res,
    );
    expect(adminOut.getStatus()).toBe(200);
    expect(adminOut.getBody()).toEqual(foreignInvoice);

    // 5. Opt-in PAYMOS_ALLOW_CROSS_USER_INVOICE_ACCESS=true -> 200 for non-admin
    const optIn = createMockRouter();
    registerPaymosEndpoint(
      optIn.router,
      { env: { PAYMOS_ALLOW_CROSS_USER_INVOICE_ACCESS: "true" } },
      { client: { invoices: { create: vi.fn(), get } } },
    );
    const optInOut = createMockRes();
    await optIn.routes.get("GET /invoices/:id")!(
      { params: { id: "inv_user_b" }, headers: {}, accountability: { user: "user-a" } },
      optInOut.res,
    );
    expect(optInOut.getStatus()).toBe(200);
    expect(optInOut.getBody()).toEqual(foreignInvoice);
  });

  it("POST /checkout locks projectId, clientId, defaultNetwork, strips fiat network, and scopes externalOrderId for non-admins", async () => {
    const create = vi.fn(async (params) => ({
      invoiceId: "inv_sec_1",
      paymentUrl: "https://pay.paymos.io/inv_sec_1",
      status: "awaiting_payment",
      order: {
        externalId: params.externalOrderId,
        clientId: params.clientId ?? undefined,
        amount: params.amount,
        currency: params.currency,
      },
    } as Invoice));

    const { router, routes } = createMockRouter();
    registerPaymosEndpoint(
      router,
      { env: { PAYMOS_PROJECT_ID: "proj_locked", PAYMOS_DEFAULT_NETWORK: "TRC20" } },
      { client: { invoices: { create, get: vi.fn() } } },
    );
    const handler = routes.get("POST /checkout")!;

    // 1. Non-admin trying to override projectId -> 403 forbidden_project_id
    const badProject = createMockRes();
    await handler(
      {
        body: { amount: "10.00", currency: "USD", projectId: "proj_attacker" },
        headers: {},
        accountability: { user: "user-a" },
      },
      badProject.res,
    );
    expect(badProject.getStatus()).toBe(403);
    expect(badProject.getHeader("content-type")).toBe("application/problem+json; charset=utf-8");
    expect((badProject.getBody() as Record<string, unknown>).code).toBe("forbidden_project_id");

    // 2. Non-admin trying to spoof foreign clientId -> 403 forbidden_client_id
    const badClient = createMockRes();
    await handler(
      {
        body: { amount: "10.00", currency: "USD", clientId: "user-b" },
        headers: {},
        accountability: { user: "user-a" },
      },
      badClient.res,
    );
    expect(badClient.getStatus()).toBe(403);
    expect((badClient.getBody() as Record<string, unknown>).code).toBe("forbidden_client_id");

    // 3. Non-admin supplying mismatched network on crypto currency -> 403 forbidden_network
    const badNetwork = createMockRes();
    await handler(
      {
        body: { amount: "10.00", currency: "USDT", network: "ERC20" },
        headers: {},
        accountability: { user: "user-a" },
      },
      badNetwork.res,
    );
    expect(badNetwork.getStatus()).toBe(403);
    expect((badNetwork.getBody() as Record<string, unknown>).code).toBe("forbidden_network");
    expect(create).not.toHaveBeenCalled();

    // 4. Non-admin on fiat currency (USD) with network supplied -> network is stripped (undefined), clientId bound, externalOrderId scoped
    const fiatOut = createMockRes();
    await handler(
      {
        body: {
          amount: "15.00",
          currency: "USD",
          projectId: "proj_locked",
          clientId: "user-a",
          network: "ERC20",
          externalOrderId: "order-77",
        },
        headers: {},
        accountability: { user: "user-a" },
      },
      fiatOut.res,
    );
    expect(fiatOut.getStatus()).toBe(200);
    expect(create).toHaveBeenLastCalledWith({
      projectId: "proj_locked",
      amount: "15.00",
      currency: "USD",
      externalOrderId: "u_user-a_order-77",
      network: undefined,
      clientId: "user-a",
    });

    // 5. Non-admin on crypto currency (USDT) omitting network -> uses PAYMOS_DEFAULT_NETWORK; already-prefixed externalOrderId not double-prefixed
    const cryptoOut = createMockRes();
    await handler(
      {
        body: {
          amount: "20.00",
          currency: "usdt",
          externalOrderId: "u_user-a_already-prefixed",
        },
        headers: {},
        accountability: { user: "user-a" },
      },
      cryptoOut.res,
    );
    expect(cryptoOut.getStatus()).toBe(200);
    expect(create).toHaveBeenLastCalledWith({
      projectId: "proj_locked",
      amount: "20.00",
      currency: "USDT",
      externalOrderId: "u_user-a_already-prefixed",
      network: "TRC20",
      clientId: "user-a",
    });

    // 6. Non-admin passing matching lowercase network + >128 char externalOrderId -> normalized network & safely truncated to 128 chars
    const longOrderOut = createMockRes();
    await handler(
      {
        body: {
          amount: "25.00",
          currency: "XAUT",
          network: "trc20",
          externalOrderId: "x".repeat(140),
        },
        headers: {},
        accountability: { user: "user-a" },
      },
      longOrderOut.res,
    );
    expect(longOrderOut.getStatus()).toBe(200);
    const lastCall = create.mock.calls.at(-1)?.[0];
    expect(lastCall?.network).toBe("TRC20");
    expect(lastCall?.externalOrderId.startsWith("u_user-a_")).toBe(true);
    expect(lastCall?.externalOrderId.length).toBe(128);

    // 7. Non-admin omitting externalOrderId -> generated with u_<user>_ prefix (<= 128 chars)
    const autoOrderOut = createMockRes();
    await handler(
      {
        body: { amount: "5.00", currency: "USDC" },
        headers: {},
        accountability: { user: "user-a" },
      },
      autoOrderOut.res,
    );
    expect(autoOrderOut.getStatus()).toBe(200);
    const autoCall = create.mock.calls.at(-1)?.[0];
    expect(autoCall?.externalOrderId.startsWith("u_user-a_")).toBe(true);
    expect(autoCall?.externalOrderId.length).toBeLessThanOrEqual(128);

    // 8. Admin can override projectId, clientId, network (on crypto), and externalOrderId
    const adminOut = createMockRes();
    await handler(
      {
        body: {
          amount: "99.00",
          currency: "USDT",
          projectId: "proj_other",
          clientId: "customer-99",
          network: "ERC20",
          externalOrderId: "admin-order-1",
        },
        headers: {},
        accountability: { user: "admin-1", admin: true },
      },
      adminOut.res,
    );
    expect(adminOut.getStatus()).toBe(200);
    expect(create).toHaveBeenLastCalledWith({
      projectId: "proj_other",
      amount: "99.00",
      currency: "USDT",
      externalOrderId: "admin-order-1",
      network: "ERC20",
      clientId: "customer-99",
    });

    // 9. Opt-in PAYMOS_ALLOW_CLIENT_ID_OVERRIDE=true allows non-admin clientId override while still enforcing projectId lock
    const optIn = createMockRouter();
    registerPaymosEndpoint(
      optIn.router,
      { env: { PAYMOS_PROJECT_ID: "proj_locked", PAYMOS_ALLOW_CLIENT_ID_OVERRIDE: "true" } },
      { client: { invoices: { create, get: vi.fn() } } },
    );
    const optInHandler = optIn.routes.get("POST /checkout")!;
    const optInOut = createMockRes();
    await optInHandler(
      {
        body: { amount: "12.00", currency: "USD", clientId: "customer-42", externalOrderId: "ord-opt" },
        headers: {},
        accountability: { user: "user-a" },
      },
      optInOut.res,
    );
    expect(optInOut.getStatus()).toBe(200);
    expect(create).toHaveBeenLastCalledWith({
      projectId: "proj_locked",
      amount: "12.00",
      currency: "USD",
      externalOrderId: "u_user-a_ord-opt",
      network: undefined,
      clientId: "customer-42",
    });

    // 10. Non-admin passing projectId when PAYMOS_PROJECT_ID is unset -> 403 forbidden_project_id (fail-closed)
    const noProject = createMockRouter();
    registerPaymosEndpoint(
      noProject.router,
      { env: {} },
      { client: { invoices: { create, get: vi.fn() } } },
    );
    const noProjectOut = createMockRes();
    await noProject.routes.get("POST /checkout")!(
      {
        body: { amount: "10.00", currency: "USD", projectId: "proj_injected" },
        headers: {},
        accountability: { user: "user-a" },
      },
      noProjectOut.res,
    );
    expect(noProjectOut.getStatus()).toBe(403);
    expect((noProjectOut.getBody() as Record<string, unknown>).code).toBe("forbidden_project_id");
  });
});
