import {
  Paymos,
  WebhookVerifier,
  externalOrderId as generateExternalOrderId,
  type CreateInvoiceParams,
  type Invoice,
  type NetworkCode,
} from "@paymos/sdk";

export interface DirectusRequestLike {
  body?: unknown;
  rawBody?: string | Buffer;
  params?: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
}

export interface DirectusResponseLike {
  status(code: number): DirectusResponseLike;
  json(payload: unknown): void;
}

export type DirectusRouteHandler = (req: DirectusRequestLike, res: DirectusResponseLike) => void | Promise<void>;

export interface DirectusRouterLike {
  get(path: string, handler: DirectusRouteHandler): void;
  post(path: string, handler: DirectusRouteHandler): void;
}

export interface DirectusEndpointContext {
  env?: Record<string, string | undefined>;
  logger?: {
    info?: (msg: string, ...args: unknown[]) => void;
    warn?: (msg: string, ...args: unknown[]) => void;
    error?: (msg: string, ...args: unknown[]) => void;
  };
}

export interface PaymosEndpointClientLike {
  invoices: {
    create(params: CreateInvoiceParams): Promise<Invoice>;
    get(invoiceId: string): Promise<Invoice>;
  };
}

export interface PaymosEndpointDependencies {
  client?: PaymosEndpointClientLike;
}

export const DEFAULT_PAYMOS_BASE_URL = "https://api.paymos.io";

function firstHeader(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }
  return value ?? "";
}

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return firstHeader(v);
    }
  }
  return "";
}

export function createPaymosClientFromEnv(env: Record<string, string | undefined> = process.env): Paymos {
  const apiKey = (env.PAYMOS_API_KEY ?? "").trim();
  const apiSecret = (env.PAYMOS_API_SECRET ?? "").trim();
  const baseUrl = (env.PAYMOS_BASE_URL ?? DEFAULT_PAYMOS_BASE_URL).trim().replace(/\/+$/, "");

  if (!apiKey || !apiSecret) {
    throw new Error("Directus Paymos extension requires PAYMOS_API_KEY and PAYMOS_API_SECRET environment variables.");
  }

  return new Paymos({
    apiKey,
    apiSecret,
    baseUrl: baseUrl || DEFAULT_PAYMOS_BASE_URL,
  });
}

export function registerPaymosEndpoint(
  router: DirectusRouterLike,
  context: DirectusEndpointContext = {},
  deps: PaymosEndpointDependencies = {}
): void {
  const env = context.env ?? process.env;
  const getClient = (): PaymosEndpointClientLike => deps.client ?? createPaymosClientFromEnv(env);

  router.post("/checkout", async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const amount = String(body.amount ?? "").trim();
      const projectId = String(body.projectId ?? env.PAYMOS_PROJECT_ID ?? "").trim();

      if (!amount) {
        res.status(400).json({ error: "amount is required" });
        return;
      }
      if (!projectId) {
        res.status(400).json({ error: "projectId is required (in request body or PAYMOS_PROJECT_ID)" });
        return;
      }

      const currency = String(body.currency ?? "USD").trim().toUpperCase();
      const extId = body.externalOrderId ? String(body.externalOrderId).trim() : generateExternalOrderId("directus");
      const network = body.network ? (String(body.network).trim() as NetworkCode) : undefined;

      const client = getClient();
      const invoice = await client.invoices.create({
        projectId,
        amount,
        currency,
        externalOrderId: extId,
        network,
        clientId: body.clientId ? String(body.clientId) : undefined,
      });

      if (!invoice.invoiceId || !invoice.paymentUrl) {
        res.status(502).json({ error: "Incomplete invoice response from Paymos API" });
        return;
      }

      res.status(200).json({
        invoiceId: invoice.invoiceId,
        paymentUrl: invoice.paymentUrl,
        status: invoice.status,
        amount: invoice.order?.amount ?? amount,
        currency: invoice.order?.currency ?? currency,
      });
    } catch (err) {
      context.logger?.error?.("Paymos checkout error", err);
      res.status(500).json({ error: err instanceof Error ? err.message : "Paymos checkout failed" });
    }
  });

  router.get("/invoices/:id", async (req, res) => {
    try {
      const id = String(req.params?.id ?? "").trim();
      if (!id) {
        res.status(400).json({ error: "invoice id is required" });
        return;
      }
      const client = getClient();
      const invoice = await client.invoices.get(id);
      res.status(200).json(invoice);
    } catch (err) {
      context.logger?.error?.("Paymos invoices.get error", err);
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to fetch invoice" });
    }
  });

  router.post("/webhook", (req, res) => {
    const secret = (env.PAYMOS_WEBHOOK_SECRET ?? "").trim();
    if (!secret) {
      res.status(500).json({ error: "PAYMOS_WEBHOOK_SECRET is not configured" });
      return;
    }

    const signature = (
      getHeader(req.headers, "x-webhook-signature") || getHeader(req.headers, "x-paymos-signature")
    ).trim();
    if (!signature) {
      res.status(401).json({ error: "Missing X-Webhook-Signature header" });
      return;
    }

    const payload =
      typeof req.rawBody === "string"
        ? req.rawBody
        : Buffer.isBuffer(req.rawBody)
          ? req.rawBody.toString("utf8")
          : typeof req.body === "string"
            ? req.body
            : JSON.stringify(req.body ?? {});

    const verifier = new WebhookVerifier(secret);
    if (!verifier.verify(signature, payload)) {
      res.status(401).json({ error: "Invalid Paymos webhook signature" });
      return;
    }

    const event = verifier.constructEvent(signature, payload);
    res.status(200).json({ received: true, verified: true, eventType: event.eventType });
  });
}

const directusPaymosEndpoint = {
  id: "paymos",
  handler: (router: DirectusRouterLike, context: DirectusEndpointContext) => {
    registerPaymosEndpoint(router, context);
  },
};

export default directusPaymosEndpoint;
