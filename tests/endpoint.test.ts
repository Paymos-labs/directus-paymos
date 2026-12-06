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
  const res: DirectusResponseLike = {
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
      order: { externalId: "dir-42", amount: "25.00", currency: "USD" },
    } as Invoice);

    registerPaymosEndpoint(
      router,
      { env: { PAYMOS_PROJECT_ID: "proj_dir" } },
      { client: { invoices: { create, get: vi.fn() } } }
    );
    const handler = routes.get("POST /checkout")!;

    const bad = createMockRes();
    await handler({ body: {}, headers: {} }, bad.res);
    expect(bad.getStatus()).toBe(400);

    const ok = createMockRes();
    await handler(
      {
        body: { amount: "25.00", currency: "usd", externalOrderId: "dir-42" },
        headers: {},
      },
      ok.res
    );
    expect(ok.getStatus()).toBe(200);
    expect(ok.getBody()).toEqual({
      invoiceId: "inv_dir_001",
      paymentUrl: "https://pay.paymos.io/inv_dir_001",
      status: "awaiting_payment",
      amount: "25.00",
      currency: "USD",
    });
  });

  it("GET /invoices/:id proxies to Paymos invoices.get", async () => {
    const { router, routes } = createMockRouter();
    const get = vi.fn().mockResolvedValue({
      invoiceId: "inv_dir_002",
      status: "paid",
    } as Invoice);

    registerPaymosEndpoint(router, {}, { client: { invoices: { create: vi.fn(), get } } });
    const handler = routes.get("GET /invoices/:id")!;
    const out = createMockRes();
    await handler({ params: { id: "inv_dir_002" }, headers: {} }, out.res);
    expect(out.getStatus()).toBe(200);
    expect(get).toHaveBeenCalledWith("inv_dir_002");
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
      data: { invoice_id: "inv_dir_003" },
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
  });
});
