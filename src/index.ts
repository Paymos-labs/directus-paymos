import {
  Paymos,
  WebhookVerifier,
  externalOrderId as generateExternalOrderId,
  type CreateInvoiceParams,
  type Invoice,
  type NetworkCode,
} from "@paymos/sdk";

export interface DirectusAccountabilityLike {
  user?: string | null;
  role?: string | null;
  admin?: boolean;
}

export interface DirectusRequestLike {
  body?: unknown;
  rawBody?: string | Buffer;
  params?: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
  accountability?: DirectusAccountabilityLike | null;
}

export interface DirectusResponseLike {
  status(code: number): DirectusResponseLike;
  json(payload: unknown): void;
  setHeader?(name: string, value: string): unknown;
  header?(name: string, value: string): unknown;
  type?(contentType: string): unknown;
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
const CRYPTO_CURRENCIES = new Set(["USDT", "USDC", "USD1", "DAI", "XAUT"]);
const MAX_EXTERNAL_ORDER_ID_LENGTH = 128;

function isTruthyEnvFlag(value: string | undefined): boolean {
  return (value ?? "").trim() === "true";
}

function scopeUserExternalOrderId(userId: string, rawExtId: string): string {
  const prefix = `u_${userId}_`;
  const base = rawExtId || generateExternalOrderId("directus");
  const scoped = base.startsWith(prefix) ? base : `${prefix}${base}`;
  return scoped.slice(0, MAX_EXTERNAL_ORDER_ID_LENGTH);
}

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

function hasAuthenticatedUser(req: DirectusRequestLike): boolean {
  const user = req.accountability?.user;
  return typeof user === "string" && user.trim().length > 0;
}

function classifyApiKeyEnvironment(apiKey: string): "live" | "sandbox" | null {
  const trimmed = apiKey.trim();
  if (trimmed.startsWith("pk_live_") || trimmed.startsWith("rk_live_")) {
    return "live";
  }
  if (trimmed.startsWith("pk_test_") || trimmed.startsWith("rk_test_")) {
    return "sandbox";
  }
  return null;
}

function classifyWebhookSecretEnvironment(secret: string): "live" | "sandbox" | null {
  const lower = secret.trim().toLowerCase();
  if (lower.startsWith("whsec_live_")) {
    return "live";
  }
  if (lower.startsWith("whsec_test_")) {
    return "sandbox";
  }
  return null;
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

function setResponseHeader(res: DirectusResponseLike, name: string, value: string): void {
  if (typeof res.setHeader === "function") {
    res.setHeader(name, value);
  } else if (typeof res.header === "function") {
    res.header(name, value);
  }
}

function sendProblem(res: DirectusResponseLike, status: number, title: string, detail: string, code: string): void {
  setResponseHeader(res, "X-Content-Type-Options", "nosniff");
  setResponseHeader(res, "Cache-Control", "no-store");
  if (typeof res.type === "function") {
    res.type("application/problem+json; charset=utf-8");
  } else {
    setResponseHeader(res, "Content-Type", "application/problem+json; charset=utf-8");
  }
  res.status(status).json({
    type: `https://paymos.io/docs/errors/codes#${code}`,
    title,
    status,
    detail,
    code,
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
    if (!hasAuthenticatedUser(req)) {
      sendProblem(res, 401, "Unauthorized", "Authentication required", "authentication_required");
      return;
    }

    try {
      const body = (
        req.body !== null && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {}
      ) as Record<string, unknown>;
      const isAdmin = req.accountability?.admin === true;
      const currentUser = String(req.accountability?.user ?? "").trim();

      const amount = String(body.amount ?? "").trim();
      if (!amount) {
        sendProblem(res, 400, "Bad Request", "amount is required", "amount_required");
        return;
      }

      const configuredProjectId = (env.PAYMOS_PROJECT_ID ?? "").trim();
      const requestedProjectId =
        body.projectId !== undefined && body.projectId !== null ? String(body.projectId).trim() : "";

      if (!isAdmin && requestedProjectId && requestedProjectId !== configuredProjectId) {
        sendProblem(res, 403, "Forbidden", "Non-admin callers cannot override projectId", "forbidden_project_id");
        return;
      }

      const projectId = isAdmin ? requestedProjectId || configuredProjectId : configuredProjectId;
      if (!projectId) {
        sendProblem(res, 400, "Bad Request", "projectId is required", "project_id_required");
        return;
      }

      const allowClientIdOverride = isTruthyEnvFlag(env.PAYMOS_ALLOW_CLIENT_ID_OVERRIDE);
      const requestedClientId =
        body.clientId !== undefined && body.clientId !== null ? String(body.clientId).trim() : "";

      let clientId: string | undefined;
      if (isAdmin) {
        clientId = requestedClientId || undefined;
      } else if (allowClientIdOverride) {
        clientId = requestedClientId || currentUser;
      } else {
        if (requestedClientId && requestedClientId !== currentUser) {
          sendProblem(res, 403, "Forbidden", "Non-admin callers cannot override clientId", "forbidden_client_id");
          return;
        }
        clientId = currentUser;
      }

      const rawCurrency =
        body.currency !== undefined && body.currency !== null ? String(body.currency).trim() : "";
      const currency = (rawCurrency || "USD").toUpperCase();
      const isCrypto = CRYPTO_CURRENCIES.has(currency);

      const configuredDefaultNetwork = (env.PAYMOS_DEFAULT_NETWORK ?? "").trim().toUpperCase();
      const requestedNetwork =
        body.network !== undefined && body.network !== null ? String(body.network).trim().toUpperCase() : "";

      let network: NetworkCode | undefined;
      if (!isCrypto) {
        network = undefined;
      } else if (!isAdmin) {
        if (configuredDefaultNetwork) {
          if (requestedNetwork && requestedNetwork !== configuredDefaultNetwork) {
            sendProblem(
              res,
              403,
              "Forbidden",
              "Network does not match configured default network",
              "forbidden_network",
            );
            return;
          }
          network = configuredDefaultNetwork as NetworkCode;
        } else {
          network = requestedNetwork ? (requestedNetwork as NetworkCode) : undefined;
        }
      } else {
        network = requestedNetwork
          ? (requestedNetwork as NetworkCode)
          : configuredDefaultNetwork
            ? (configuredDefaultNetwork as NetworkCode)
            : undefined;
      }

      const rawExtId =
        body.externalOrderId !== undefined && body.externalOrderId !== null
          ? String(body.externalOrderId).trim()
          : "";
      const extId = isAdmin
        ? (rawExtId || generateExternalOrderId("directus")).slice(0, MAX_EXTERNAL_ORDER_ID_LENGTH)
        : scopeUserExternalOrderId(currentUser, rawExtId);

      const client = getClient();
      const invoice = await client.invoices.create({
        projectId,
        amount,
        currency,
        externalOrderId: extId,
        network,
        clientId,
      });

      if (!invoice.invoiceId || !invoice.paymentUrl) {
        sendProblem(res, 502, "Bad Gateway", "Incomplete invoice response from Paymos API", "upstream_incomplete_invoice");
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
      sendProblem(res, 500, "Internal Server Error", "Paymos checkout failed", "checkout_failed");
    }
  });

  router.get("/invoices/:id", async (req, res) => {
    if (!hasAuthenticatedUser(req)) {
      sendProblem(res, 401, "Unauthorized", "Authentication required", "authentication_required");
      return;
    }

    try {
      const id = String(req.params?.id ?? "").trim();
      if (!id) {
        sendProblem(res, 400, "Bad Request", "invoice id is required", "invoice_id_required");
        return;
      }
      if (id === "." || id === "..") {
        sendProblem(res, 400, "Bad Request", "invoice id must not be a dot-segment", "invalid_invoice_id");
        return;
      }
      const client = getClient();
      const invoice = await client.invoices.get(id);

      const isAdmin = req.accountability?.admin === true;
      const allowCrossUser = isTruthyEnvFlag(env.PAYMOS_ALLOW_CROSS_USER_INVOICE_ACCESS);
      const currentUser = String(req.accountability?.user ?? "").trim();
      const invoiceOwner =
        typeof invoice.order?.clientId === "string" ? invoice.order.clientId.trim() : "";

      if (!isAdmin && !allowCrossUser && invoiceOwner !== currentUser) {
        sendProblem(
          res,
          403,
          "Forbidden",
          "You do not have permission to access this invoice",
          "forbidden_invoice_access",
        );
        return;
      }

      res.status(200).json(invoice);
    } catch (err) {
      context.logger?.error?.("Paymos invoices.get error", err);
      sendProblem(res, 500, "Internal Server Error", "Failed to fetch invoice", "invoice_fetch_failed");
    }
  });

  router.post("/webhook", (req, res) => {
    const payload =
      typeof req.rawBody === "string"
        ? req.rawBody
        : Buffer.isBuffer(req.rawBody)
          ? req.rawBody.toString("utf8")
          : null;
    if (payload === null || payload.trim().length === 0) {
      sendProblem(res, 400, "Bad Request", "Non-empty rawBody is required for webhook signature verification", "raw_body_required");
      return;
    }

    const secret = (env.PAYMOS_WEBHOOK_SECRET ?? "").trim();
    if (!secret) {
      context.logger?.error?.("Paymos webhook received while PAYMOS_WEBHOOK_SECRET is not configured");
      sendProblem(res, 401, "Unauthorized", "Invalid Paymos webhook signature", "invalid_signature");
      return;
    }

    const signature = getHeader(req.headers, "x-webhook-signature").trim();
    if (!signature) {
      sendProblem(res, 401, "Unauthorized", "Invalid Paymos webhook signature", "invalid_signature");
      return;
    }

    const verifier = new WebhookVerifier(secret);
    if (!verifier.verify(signature, payload)) {
      sendProblem(res, 401, "Unauthorized", "Invalid Paymos webhook signature", "invalid_signature");
      return;
    }

    try {
      const event = verifier.constructEvent(signature, payload);
      const rawParsed = JSON.parse(payload) as Record<string, unknown>;
      const rawData =
        rawParsed !== null &&
        typeof rawParsed === "object" &&
        !Array.isArray(rawParsed) &&
        rawParsed.data !== null &&
        typeof rawParsed.data === "object" &&
        !Array.isArray(rawParsed.data)
          ? (rawParsed.data as Record<string, unknown>)
          : null;

      const apiKey = (env.PAYMOS_API_KEY ?? "").trim();
      const apiKeyEnv = apiKey ? classifyApiKeyEnvironment(apiKey) : null;
      const secretEnv = classifyWebhookSecretEnvironment(secret);

      if (apiKey !== "" && apiKeyEnv === null) {
        sendProblem(
          res,
          403,
          "Forbidden",
          "Webhook environment does not match configured Paymos environment",
          "environment_mismatch",
        );
        return;
      }

      if (apiKeyEnv !== null && secretEnv !== null && secretEnv !== apiKeyEnv) {
        sendProblem(
          res,
          403,
          "Forbidden",
          "Webhook signing secret environment does not match configured Paymos environment",
          "environment_mismatch",
        );
        return;
      }

      if (
        rawData === null ||
        !Object.prototype.hasOwnProperty.call(rawData, "is_test") ||
        typeof rawData.is_test !== "boolean"
      ) {
        sendProblem(
          res,
          403,
          "Forbidden",
          "Webhook payload data.is_test must be an explicit boolean",
          "environment_mismatch",
        );
        return;
      }

      const expectedEnv = apiKeyEnv ?? secretEnv;
      if (expectedEnv !== null && rawData.is_test !== (expectedEnv === "sandbox")) {
        sendProblem(
          res,
          403,
          "Forbidden",
          "Webhook environment does not match configured Paymos environment",
          "environment_mismatch",
        );
        return;
      }

      res.status(200).json({ received: true, verified: true, eventType: event.eventType });
    } catch (err) {
      context.logger?.warn?.("Paymos webhook payload parse error", err);
      sendProblem(res, 400, "Bad Request", "Invalid Paymos webhook payload", "invalid_payload");
    }
  });
}

const directusPaymosEndpoint = {
  id: "paymos",
  handler: (router: DirectusRouterLike, context: DirectusEndpointContext) => {
    registerPaymosEndpoint(router, context);
  },
};

export default directusPaymosEndpoint;
