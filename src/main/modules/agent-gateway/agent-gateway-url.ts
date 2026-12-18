import type { Request } from "express";
import { serverConfig } from "@main/config";
import { getElectronServerLifecycle } from "@main/electron/electron-server-lifecycle";
import { getLocalIp } from "@main/utils/net";

const firstValue = (value: unknown): string => {
  if (Array.isArray(value)) return String(value[0] ?? "");
  return value === undefined || value === null ? "" : String(value);
};

export const getGatewayBaseUrl = (req: Request): string => {
  const forwardedProto = firstValue(req.headers["x-forwarded-proto"]);
  const forwardedHost = firstValue(req.headers["x-forwarded-host"]);
  const protocol = forwardedProto || req.protocol || "http";
  const host = forwardedHost || req.get("host") || "127.0.0.1";
  return `${protocol}://${host}`;
};

const isVenRequest = (req: Request): boolean => {
  const origin = firstValue(req.headers.origin) || firstValue(req.headers.referer);
  return /^ven:\/\//i.test(origin);
};


export const isLocalGatewayRequest = (req: Request) => isVenRequest(req)
  || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(firstValue(req.headers["x-forwarded-host"]) || req.get("host") || "");

const getVenWorkbenchBaseUrl = (): string | undefined => {
  try {
    const started = getElectronServerLifecycle()?.getStartedServer?.();
    const port = Number(started?.port) || Number(serverConfig.listen) || 0;
    if (!port) return undefined;
    const protocol = started?.mode || (serverConfig.protocol === "https" ? "https" : "http");
    return `${protocol}://${getLocalIp()}:${port}`;
  } catch {
    return undefined;
  }
};


export const getGatewayPublicBaseUrl = (req: Request): string | undefined => {
  const configured = __IS_SERVER__
    ? String(serverConfig.baseURL || "").trim().replace(/\/+$/, "")
    : "";
  if (configured) return configured;
  if (isVenRequest(req)) return getVenWorkbenchBaseUrl();
  return getGatewayBaseUrl(req);
};


export const getGatewayOAuthBaseUrl = (req: Request): string => (
  getGatewayPublicBaseUrl(req) || getGatewayBaseUrl(req)
);
