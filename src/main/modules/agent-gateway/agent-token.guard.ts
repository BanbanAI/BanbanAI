import { randomBytes } from "crypto";
import { CanActivate, ExecutionContext, HttpException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Request } from "express";
import type { AgentGatewayScope } from "@common/types/agentGateway";
import { AGENT_GATEWAY_SCOPES_KEY } from "./agent-scope.decorator";
import { AgentGatewayError } from "./agent-gateway.error";
import { getGatewayOAuthBaseUrl } from "./agent-gateway-url";
import { AgentTokenService, extractAgentGatewayToken } from "./agent-token.service";

export const agentGatewayErrorToHttpException = (error: AgentGatewayError): HttpException => {
  const exception = new HttpException({
    code: error.code,
    message: error.message,
    ...(error.details ? { details: error.details } : {}),
  }, error.statusCode);
  (exception as HttpException & { code?: string; details?: Record<string, unknown> }).code = error.code;
  (exception as HttpException & { details?: Record<string, unknown> }).details = error.details;
  return exception;
};

const getRequestBaseUrl = (request: Request): string => {
  const forwardedProto = request.headers["x-forwarded-proto"];
  const forwardedHost = request.headers["x-forwarded-host"];
  const protocol = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) || request.protocol || "http";
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) || request.get("host") || "127.0.0.1";
  return `${protocol}://${host}`;
};

@Injectable()
export class AgentGatewayAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokenService: AgentTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredScopes = this.reflector.getAllAndOverride<AgentGatewayScope[]>(
      AGENT_GATEWAY_SCOPES_KEY,
      [context.getHandler(), context.getClass()],
    ) || [];
    const request = context.switchToHttp().getRequest<Request>();

    try {
      const verified = await this.tokenService.verifyToken(
        extractAgentGatewayToken(request.headers.authorization),
        { tokenType: "access", requiredScopes },
      );
      request.agentGateway = {
        tokenId: verified.tokenId,
        clientId: verified.clientId,
        principalAccountId: verified.principalAccountId,
        runAsAccountId: verified.runAsAccountId,
        sessionId: verified.sessionId,
        grantId: verified.grantId,
        scopes: verified.scopes,
        tokenType: verified.tokenType,
        executionMode: verified.executionMode,
        runAsAccountType: verified.runAsAccountType,
        riskLevel: verified.riskLevel,
        approvalMode: verified.approvalMode,
        traceId: `t_${randomBytes(8).toString("hex")}`,
        publicBaseUrl: getGatewayOAuthBaseUrl(request),
      };
      request.account = verified.account;
      return true;
    } catch (error) {
      if (error instanceof AgentGatewayError) {
        if (request.path.replace(/\/+$/, "") === "/mcp" || request.path.startsWith("/mcp/")) {
          context.switchToHttp().getResponse().setHeader(
            "WWW-Authenticate",
            `Bearer resource_metadata="${getRequestBaseUrl(request)}/.well-known/oauth-protected-resource"`,
          );
        }
        throw agentGatewayErrorToHttpException(error);
      }
      throw error;
    }
  }
}
