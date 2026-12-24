import { createHash } from "crypto";
import { createReadStream } from "fs";
import { mkdir, rm, stat, writeFile } from "fs/promises";
import os from "os";
import path from "path";
import { unique } from "@common/utils/unique";
import { AGENT_GATEWAY_IMPORT_STAGING_DIR_NAME } from "./agent-gateway.constants";
import { AgentGatewayError } from "./agent-gateway.error";

export type AgentStagedUpload = {
  fileName: string;
  size: number;
  fileMd5: string;
  stagedPath: string;
};


export const decodeAgentUploadBase64 = (
  value: unknown,
  maxBytes: number,
  label: string,
): Buffer => {
  const text = typeof value === "string" ? value.replace(/^data:[^;]*;base64,/, "").trim() : "";
  if (!text) {
    throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}不能为空。`);
  }
  const buffer = Buffer.from(text, "base64");
  if (!buffer.length) {
    throw new AgentGatewayError("WRITE_PAYLOAD_INVALID", `${label}不是有效的 Base64 内容。`);
  }
  if (buffer.length > maxBytes) {
    throw new AgentGatewayError(
      "BATCH_LIMIT_EXCEEDED",
      `${label}超过 ${Math.floor(maxBytes / 1024 / 1024)} MB 上限。`,
    );
  }
  return buffer;
};


export const stageAgentUpload = async (
  fileName: string,
  buffer: Buffer,
): Promise<AgentStagedUpload> => {
  const safeName = path.basename(fileName).replace(/[\\/:*?"<>|]/g, "_") || "upload.bin";
  const dir = path.join(os.tmpdir(), AGENT_GATEWAY_IMPORT_STAGING_DIR_NAME, unique(16));
  await mkdir(dir, { recursive: true });
  const stagedPath = path.join(dir, safeName);
  await writeFile(stagedPath, buffer);
  return {
    fileName: safeName,
    size: buffer.length,
    fileMd5: createHash("md5").update(buffer).digest("hex"),
    stagedPath,
  };
};

export const removeStagedAgentUpload = async (stagedPath: string): Promise<void> => {
  if (!stagedPath) return;
  await rm(path.dirname(stagedPath), { recursive: true, force: true }).catch(() => null);
};


export const verifyAgentStagedUpload = async (
  stagedPath: string,
  expected: { size: number; fileMd5: string },
  label: string,
): Promise<void> => {
  const info = await stat(stagedPath).catch(() => null);
  if (!info?.isFile()) {
    throw new AgentGatewayError("WRITE_TARGET_NOT_FOUND", `${label}已失效，请重新上传。`);
  }
  if (info.size !== expected.size) {
    throw new AgentGatewayError("WRITE_VERIFY_FAILED", `${label}大小与申请不一致，请重新上传。`);
  }
  const hash = createHash("md5");
  await new Promise<void>((resolve, reject) => {
    createReadStream(stagedPath)
      .on("data", chunk => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve());
  });
  if (hash.digest("hex") !== expected.fileMd5) {
    throw new AgentGatewayError("WRITE_VERIFY_FAILED", `${label}内容已变化，请重新上传。`);
  }
};
