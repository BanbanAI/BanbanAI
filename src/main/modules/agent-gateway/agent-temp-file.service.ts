import { Injectable } from "@nestjs/common";
import { EntityManager } from "@mikro-orm/core";
import { AgentQuotaReceipt } from "./entities";
import { join } from "path";
import { tmpdir } from "os";
import { randomBytes } from "crypto";
import { existsSync, statSync } from "fs";
import { AGENT_GATEWAY_TEMP_FILE_TTL_MS } from "./agent-gateway.constants";
import { AgentGatewayError } from "./agent-gateway.error";

type AgentTempFileEntry = {
  accountId: string;
  filePath: string;
  fileName: string;
  expiresAt: number;
};


@Injectable()
export class AgentTempFileService {
  constructor(private readonly em: EntityManager) {}

  private readonly entries = new Map<string, AgentTempFileEntry>();

  issue(
    accountId: string,
    filePath: string,
    fileName: string,
    ttlMs = AGENT_GATEWAY_TEMP_FILE_TTL_MS,
    delivery?: { token: string; expiresAt: number },
  ) {
    const now = Date.now();
    this.cleanup(now);
    const token = delivery?.token || randomBytes(24).toString("base64url");
    const expiresAt = delivery?.expiresAt ?? now + ttlMs;
    this.entries.set(token, {
      accountId: String(accountId || ""),
      filePath,
      fileName,
      expiresAt,
    });
    return {
      token,
      expiresAt,
      path: `/agent/v1/files/${token}`,
    };
  }

  async resolve(token: string, accountId: string) {
    let entry = this.entries.get(String(token || ""));
    if (!entry && accountId && /^[a-f0-9]{32}$/.test(token)) {
      const saved = await this.em.fork().findOne(AgentQuotaReceipt, {
        accountId, deliveryToken: token, deliveryExpiresAt: { $gt: Date.now() },
      });
      if (saved) entry = { accountId, fileName: saved.deliveryName, expiresAt: saved.deliveryExpiresAt,
        filePath: join(tmpdir(), "static", `${token}.xlsx`) };
    }
    if (!entry
      || entry.expiresAt <= Date.now()
      || !accountId
      || entry.accountId !== accountId
      || !existsSync(entry.filePath)) {
      throw new AgentGatewayError("TEMP_FILE_NOT_FOUND", "下载链接不存在、已过期或不属于当前账号。");
    }
    return {
      filePath: entry.filePath,
      fileName: entry.fileName,
      size: statSync(entry.filePath).size,
    };
  }

  private cleanup(now: number) {
    for (const [token, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(token);
    }
  }
}
