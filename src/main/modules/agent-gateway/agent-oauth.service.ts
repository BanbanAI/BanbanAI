import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { Injectable } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import type { AgentGatewayScope } from "@common/types/agentGateway";
import { AGENT_GATEWAY_SCOPE_LIST } from "@common/utils/agentGateway";
import { AgentGatewayConfigService } from "./agent-gateway-config.service";
import {
  AGENT_GATEWAY_AUTHORIZATION_CODE_TTL_MS,
  AGENT_GATEWAY_DEFAULT_CLIENT_NAME,
  AGENT_GATEWAY_MAX_CLIENT_NAME_LENGTH,
  AGENT_GATEWAY_MAX_REDIRECT_URIS,
} from "./agent-gateway.constants";
import { AgentGatewayError } from "./agent-gateway.error";
import { AgentTokenService, hashAgentGatewaySecret, normalizeAgentGatewayScopes } from "./agent-token.service";
import { AgentAuthorizationCode, AgentClient } from "./entities";

const AUTH_CODE_PREFIX = "bbac_";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export type OAuthClientRegistrationInput = {
  clientName?: string;
  redirectUris?: string[];
  ownerAccountId?: string;
  now?: number;
};

export type AuthorizationRequestInput = {
  clientId: string;
  redirectUri: string;
  scopes: ReadonlyArray<AgentGatewayScope>;
  codeChallenge: string;
  codeChallengeMethod?: string;
  principalAccountId: string;
  sessionId?: string;
  grantId?: string;
  now?: number;
};

export const generateAuthorizationCode = (): string => (
  `${AUTH_CODE_PREFIX}${randomBytes(32).toString("base64url")}`
);

export const hashAuthorizationCode = (code: string): string => hashAgentGatewaySecret(`authorization:${code}`);

export const computePkceChallenge = (codeVerifier: string): string => (
  createHash("sha256").update(codeVerifier).digest("base64url")
);

export const verifyPkceChallenge = (codeVerifier: string, codeChallenge: string): boolean => {
  if (!codeVerifier || !codeChallenge) return false;
  if (codeVerifier.length < 43 || codeVerifier.length > 128) return false;
  if (!/^[A-Za-z0-9\-._~]+$/.test(codeVerifier)) return false;
  const computed = computePkceChallenge(codeVerifier);
  const left = Buffer.from(computed);
  const right = Buffer.from(codeChallenge);
  return left.length === right.length && timingSafeEqual(left, right);
};

const parseUrl = (value: string): URL | null => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

const isLoopbackHost = (hostname: string): boolean => LOOPBACK_HOSTS.has(hostname);

const BLOCKED_APP_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "blob:"]);

const isNativeAppScheme = (url: URL): boolean => (
  !["http:", "https:"].includes(url.protocol)
  && /^[a-z][a-z0-9+.-]*:$/.test(url.protocol)
  && !BLOCKED_APP_SCHEMES.has(url.protocol)
);

export const isRedirectUriAllowed = (client: AgentClient, redirectUri: string): boolean => {
  const candidate = parseUrl(redirectUri);
  if (!candidate || candidate.hash) return false;
  const registered = client.redirectUris || [];
  if (registered.includes(redirectUri)) return true;
  if (candidate.protocol !== "http:" || !isLoopbackHost(candidate.hostname)) return false;
  return registered.some(uri => {
    const item = parseUrl(uri);
    return !!item
      && item.protocol === "http:"
      && isLoopbackHost(item.hostname)
      && item.hostname === candidate.hostname
      && item.pathname === candidate.pathname;
  });
};

const assertSupportedScopes = (scopes: ReadonlyArray<AgentGatewayScope>): AgentGatewayScope[] => {
  const normalized = normalizeAgentGatewayScopes(scopes);
  const unsupported = scopes.filter(scope => !AGENT_GATEWAY_SCOPE_LIST.includes(scope));
  if (unsupported.length) {
    throw new AgentGatewayError("AUTH_SCOPE_DENIED", `不支持的 scope：${unsupported.join(", ")}。`, {
      details: { unsupportedScopes: unsupported },
    });
  }
  return normalized;
};

@Injectable()
export class AgentOAuthService {
  constructor(
    private readonly entityManager: EntityManager,
    private readonly tokenService: AgentTokenService,
    private readonly configService: AgentGatewayConfigService,
  ) {}

  private get codeRepository() {
    return this.entityManager.getRepository(AgentAuthorizationCode);
  }

  private get clientRepository() {
    return this.entityManager.getRepository(AgentClient);
  }

  async registerClient(input: OAuthClientRegistrationInput): Promise<AgentClient> {
    const uris = Array.from(new Set(
      (input.redirectUris || []).map(uri => String(uri || "").trim()).filter(Boolean),
    ));
    if (!uris.length) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "redirect_uris 不能为空。", { statusCode: 400 });
    }
    if (uris.length > AGENT_GATEWAY_MAX_REDIRECT_URIS) {
      throw new AgentGatewayError(
        "AUTH_TOKEN_INVALID",
        `单个客户端最多注册 ${AGENT_GATEWAY_MAX_REDIRECT_URIS} 个 redirect_uri。`,
        { statusCode: 400 },
      );
    }
    for (const uri of uris) {
      const parsed = parseUrl(uri);
      if (!parsed || parsed.hash) {
        throw new AgentGatewayError("AUTH_TOKEN_INVALID", `redirect_uri 不合法：${uri}。`, { statusCode: 400 });
      }
      if (!["http:", "https:"].includes(parsed.protocol) && !isNativeAppScheme(parsed)) {
        throw new AgentGatewayError("AUTH_TOKEN_INVALID", `redirect_uri 不合法：${uri}。`, { statusCode: 400 });
      }
      if (parsed.protocol === "http:" && !isLoopbackHost(parsed.hostname)) {
        throw new AgentGatewayError("AUTH_TOKEN_INVALID", "非回环地址的 redirect_uri 必须使用 HTTPS。", {
          statusCode: 400,
        });
      }
    }

    const now = input.now ?? Date.now();
    const client = new AgentClient();
    client.name = (String(input.clientName || "").trim() || AGENT_GATEWAY_DEFAULT_CLIENT_NAME)
      .slice(0, AGENT_GATEWAY_MAX_CLIENT_NAME_LENGTH);
    client.description = "";
    client.ownerAccountId = input.ownerAccountId || "";
    client.redirectUris = uris;
    client.clientType = "oauth";
    client.createdAt = now;
    client.updatedAt = now;
    await this.clientRepository.persistAndFlush(client);
    return client;
  }

  async getClient(clientId: string): Promise<AgentClient> {
    const client = await this.clientRepository.findOne({ id: clientId });
    if (!client) {
      throw new AgentGatewayError("AUTH_CLIENT_REVOKED", "Agent 客户端不存在。");
    }
    if (client.revokedAt) {
      throw new AgentGatewayError("AUTH_CLIENT_REVOKED", "Agent 客户端已撤销。");
    }
    return client;
  }

  async validateAuthorizationRequest(input: {
    clientId?: string;
    redirectUri?: string;
    responseType?: string;
    codeChallenge?: string;
    codeChallengeMethod?: string;
    scopes?: ReadonlyArray<AgentGatewayScope>;
  }): Promise<{ client: AgentClient; redirectUri: string; scopes: AgentGatewayScope[]; codeChallenge: string }> {
    if (!input.clientId) {
      throw new AgentGatewayError("AUTH_CLIENT_REVOKED", "缺少 client_id。", { statusCode: 400 });
    }
    const client = await this.getClient(input.clientId);
    if (!input.redirectUri || !isRedirectUriAllowed(client, input.redirectUri)) {
      throw new AgentGatewayError("AUTH_CLIENT_REVOKED", "redirect_uri 未注册或不合法。", { statusCode: 400 });
    }
    if (input.responseType !== "code") {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "仅支持 response_type=code。", { statusCode: 400 });
    }
    if ((input.codeChallengeMethod || "S256") !== "S256") {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "仅支持 PKCE S256。", { statusCode: 400 });
    }
    if (!input.codeChallenge || input.codeChallenge.length < 43) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "缺少合法的 code_challenge。", { statusCode: 400 });
    }
    const scopes = assertSupportedScopes(input.scopes || []);
    return { client, redirectUri: input.redirectUri, scopes, codeChallenge: input.codeChallenge };
  }

  async createAuthorizationCode(input: AuthorizationRequestInput): Promise<{
    code: string;
    expiresAt: number;
    sessionId: string | null;
    grantId: string | null;
  }> {
    const now = input.now ?? Date.now();
    const code = generateAuthorizationCode();
    const entity = new AgentAuthorizationCode();
    entity.codeHash = hashAuthorizationCode(code);
    entity.clientId = input.clientId;
    entity.principalAccountId = input.principalAccountId;
    entity.redirectUri = input.redirectUri;
    entity.scopes = normalizeAgentGatewayScopes(input.scopes);
    entity.codeChallenge = input.codeChallenge;
    entity.codeChallengeMethod = input.codeChallengeMethod || "S256";
    entity.sessionId = input.sessionId || null;
    entity.grantId = input.grantId || null;
    entity.expiresAt = now + AGENT_GATEWAY_AUTHORIZATION_CODE_TTL_MS;
    entity.createdAt = now;
    await this.codeRepository.persistAndFlush(entity);
    return {
      code,
      expiresAt: entity.expiresAt,
      sessionId: entity.sessionId || null,
      grantId: entity.grantId || null,
    };
  }

  async exchangeAuthorizationCode(input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
    now?: number;
  }): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
    scopes: AgentGatewayScope[];
    client: AgentClient;
    sessionId: string | null;
    grantId: string | null;
  }> {
    const now = input.now ?? Date.now();
    const code = String(input.code || "").trim();
    if (!code.startsWith(AUTH_CODE_PREFIX)) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "授权码格式不正确。", { statusCode: 400 });
    }
    const client = await this.getClient(input.clientId);
    const record = await this.codeRepository.findOne({ codeHash: hashAuthorizationCode(code) });
    if (!record) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "授权码无效。", { statusCode: 400 });
    }
    if (record.consumedAt) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "授权码已被使用。", { statusCode: 400 });
    }
    if (record.expiresAt <= now) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "授权码已过期。", { statusCode: 400 });
    }
    if (record.clientId !== client.id) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "授权码与客户端不匹配。", { statusCode: 400 });
    }
    if (!isRedirectUriAllowed(client, input.redirectUri) || record.redirectUri !== input.redirectUri) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "redirect_uri 与授权请求不一致。", { statusCode: 400 });
    }
    if (!verifyPkceChallenge(input.codeVerifier, record.codeChallenge)) {
      throw new AgentGatewayError("AUTH_TOKEN_INVALID", "PKCE 校验失败。", { statusCode: 400 });
    }

    record.consumedAt = now;
    if (!client.ownerAccountId) {
      client.ownerAccountId = record.principalAccountId;
      client.updatedAt = now;
      await this.clientRepository.flush();
    }
    const config = this.configService.get();
    const issued = await this.tokenService.issueToken({
      clientId: client.id,
      principalAccountId: record.principalAccountId,
      scopes: record.scopes,
      ttlMs: config.accessTokenTtlMs,
      sessionId: record.sessionId || undefined,
      grantId: record.grantId || undefined,
      now,
    });
    const refresh = await this.tokenService.issueToken({
      clientId: client.id,
      principalAccountId: record.principalAccountId,
      scopes: record.scopes,
      tokenType: "refresh",
      ttlMs: config.refreshTokenTtlMs,
      sessionId: record.sessionId || undefined,
      grantId: record.grantId || undefined,
      now,
    });
    await this.codeRepository.flush();

    return {
      accessToken: issued.token,
      refreshToken: refresh.token,
      expiresAt: issued.entity.expiresAt,
      scopes: [...record.scopes],
      client,
      sessionId: record.sessionId || null,
      grantId: record.grantId || null,
    };
  }

  async exchangeRefreshToken(input: {
    refreshToken: string;
    clientId?: string;
    scopes?: ReadonlyArray<AgentGatewayScope>;
    now?: number;
  }): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
    scopes: AgentGatewayScope[];
  }> {
    const result = await this.tokenService.rotateRefreshToken({
      refreshToken: input.refreshToken,
      clientId: input.clientId,
      scopes: input.scopes,
      now: input.now,
    });
    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresAt: result.access.expiresAt,
      scopes: [...(result.access.scopes || [])],
    };
  }

  async revokeToken(input: { token: string; clientId?: string; now?: number }): Promise<void> {
    await this.tokenService.revokeRawToken(input.token, input.clientId, input.now ?? Date.now());
  }
}
