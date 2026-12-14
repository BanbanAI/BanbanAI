import { Injectable } from "@nestjs/common";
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
  private readonly entries = new Map<string, AgentTempFileEntry>();

  issue(
    accountId: string,
    filePath: string,
    fileName: string,
    ttlMs = AGENT_GATEWAY_TEMP_FILE_TTL_MS,
  ) {
    const now = Date.now();
    this.cleanup(now);
    const token = randomBytes(24).toString("base64url");
    const expiresAt = now + ttlMs;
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

  resolve(token: string, accountId: string) {
    const entry = this.entries.get(String(token || ""));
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
