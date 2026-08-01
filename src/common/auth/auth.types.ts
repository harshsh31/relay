import { Request } from "express";

export type ApiKeyKind = "producer" | "config" | "both";

export interface AuthContext {
  tenantId: string;
  apiKeyId: string;
  kind: ApiKeyKind;
}

/** Express request augmented with the authenticated tenant context. */
export interface AuthedRequest extends Request {
  auth?: AuthContext;
}
