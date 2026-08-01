import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  Inject,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { eq } from "drizzle-orm";
import { DB, Database } from "../../db/db.module";
import { apiKeys } from "../../db/schema";
import { hashToken } from "../crypto/tokens";
import { AuthedRequest, ApiKeyKind } from "./auth.types";

export const RequireKind = (kind: ApiKeyKind) =>
  SetMetadata("requiredKind", kind);

// Bearer auth: hash the token, look it up, attach the tenant context. The token
// and its hash are never logged.
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers["authorization"];
    if (!header || !header.startsWith("Bearer ")) {
      throw new UnauthorizedException("Missing bearer token");
    }
    const token = header.slice("Bearer ".length).trim();
    const tokenHash = hashToken(token);

    const rows = await this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.tokenHash, tokenHash))
      .limit(1);

    const key = rows[0];
    if (!key) {
      throw new UnauthorizedException("Invalid API key");
    }

    const required = this.reflector.getAllAndOverride<ApiKeyKind | undefined>(
      "requiredKind",
      [ctx.getHandler(), ctx.getClass()],
    );
    if (required && key.kind !== "both" && key.kind !== required) {
      throw new ForbiddenException(
        `This API key is not permitted for ${required} operations`,
      );
    }

    req.auth = {
      tenantId: key.tenantId,
      apiKeyId: key.id,
      kind: key.kind as ApiKeyKind,
    };
    return true;
  }
}
