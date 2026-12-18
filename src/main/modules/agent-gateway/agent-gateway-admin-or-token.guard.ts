import { randomBytes } from "crypto";
import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { Request } from "express";
import { AGENT_GATEWAY_BUILDER_SCOPE_LIST } from "@common/utils/agentGateway";
import { isSystemAdminAccount } from "@common/types/account";
import { AgentGatewayAuthGuard } from "./agent-token.guard";
import { AgentGatewayError } from "./agent-gateway.error";
import { agentGatewayErrorToHttpException } from "./agent-token.guard";


@Injectable()
export class AgentGatewayAdminOrTokenGuard implements CanActivate {
  constructor(private readonly tokenGuard: AgentGatewayAuthGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (request.headers.authorization) {
      return this.tokenGuard.canActivate(context);
    }
    if (!request.account || !isSystemAdminAccount(request.account) || request.account.resigned) {
      throw agentGatewayErrorToHttpException(
        new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "请使用管理员会话或 Agent 令牌访问。"),
      );
    }
    request.agentGateway = {
      tokenId: "session",
      clientId: "",
      principalAccountId: request.account.id,
      runAsAccountId: request.account.id,
      
      scopes: [...AGENT_GATEWAY_BUILDER_SCOPE_LIST],
      tokenType: "access",
      executionMode: "interactive",
      runAsAccountType: "human",
      riskLevel: "L0",
      traceId: `t_${randomBytes(8).toString("hex")}`,
    };
    return true;
  }
}


@Injectable()
export class AgentGatewayUserOrTokenGuard implements CanActivate {
  constructor(private readonly tokenGuard: AgentGatewayAuthGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (request.headers.authorization) {
      return this.tokenGuard.canActivate(context);
    }
    if (!request.account || request.account.resigned) {
      throw agentGatewayErrorToHttpException(
        new AgentGatewayError("AUTH_PRINCIPAL_DENIED", "请先登录或使用 Agent 令牌访问。"),
      );
    }
    request.agentGateway = {
      tokenId: "session",
      clientId: "",
      principalAccountId: request.account.id,
      runAsAccountId: request.account.id,
      scopes: [],
      tokenType: "access",
      executionMode: "interactive",
      runAsAccountType: "human",
      riskLevel: "L0",
      traceId: `t_${randomBytes(8).toString("hex")}`,
    };
    return true;
  }
}
