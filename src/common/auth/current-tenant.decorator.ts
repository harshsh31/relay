import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import { AuthContext, AuthedRequest } from "./auth.types";

export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext => {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.auth) {
      // Should never happen if ApiKeyGuard ran first.
      throw new Error("CurrentAuth used on an unguarded route");
    }
    return req.auth;
  },
);
