import { Injectable, Logger } from "@nestjs/common";
import type { BrowserWindow as ElectronBrowserWindow, NativeImage } from "electron";
import { serverConfig } from "@main/config";
import { getElectronServerLifecycle } from "@main/electron/electron-server-lifecycle";

const RENDER_READY_TIMEOUT_MS = 20_000;
const LAYOUT_STABLE_TIMEOUT_MS = 15_000;
const FONT_READY_TIMEOUT_MS = 5_000;
const FONT_SETTLE_MS = 2_000;
const RENDER_SETTLE_MS = 1_000;
const POLL_INTERVAL_MS = 250;
const STABLE_SAMPLE_COUNT = 3;
const MAX_CAPTURE_HEIGHT = 4_096;
const FONT_PROBE_ID = "__agent_preview_font_probe";


export const AGENT_PREVIEW_MAX_BASE64_BYTES = 4 * 1024 * 1024;
const PREVIEW_SCALE_STEPS = [1, 0.75, 0.5, 0.35] as const;
const PREVIEW_JPEG_QUALITY = 78;
const PREVIEW_JPEG_MAX_WIDTH = 1_024;

export type AgentAppPreviewCaptureInput = {
  appId: string;
  pageId: string;
  renderToken: string;
  viewport: "desktop" | "mobile";
};

export type AgentAppPreviewEncodedImage = {
  base64: string;
  mimeType: "image/png" | "image/jpeg";
  format: "png" | "jpeg";
  width: number;
  height: number;
  
  bytes: number;
  downscaled?: boolean;
  scale?: number;
};

export type AgentAppPreviewCaptureResult = AgentAppPreviewEncodedImage & {
  fileName: string;
};

export const encodeAgentPreviewImage = (
  image: NativeImage,
  maxBase64Bytes = AGENT_PREVIEW_MAX_BASE64_BYTES,
): AgentAppPreviewEncodedImage => {
  const original = image.getSize();
  for (const scale of PREVIEW_SCALE_STEPS) {
    const scaled = scale === 1
      ? image
      : image.resize({
        width: Math.max(1, Math.round(original.width * scale)),
        quality: "good",
      });
    const buffer = scaled.toPNG();
    const base64 = buffer.toString("base64");
    if (base64.length <= maxBase64Bytes) {
      const size = scaled.getSize();
      return {
        base64,
        mimeType: "image/png",
        format: "png",
        width: size.width,
        height: size.height,
        bytes: buffer.length,
        ...(scale < 1 ? { downscaled: true, scale } : {}),
      };
    }
  }
  const jpegTarget = image.resize({
    width: Math.min(original.width, PREVIEW_JPEG_MAX_WIDTH),
    quality: "good",
  });
  const jpeg = jpegTarget.toJPEG(PREVIEW_JPEG_QUALITY);
  const jpegBase64 = jpeg.toString("base64");
  if (jpegBase64.length <= maxBase64Bytes) {
    const size = jpegTarget.getSize();
    return {
      base64: jpegBase64,
      mimeType: "image/jpeg",
      format: "jpeg",
      width: size.width,
      height: size.height,
      bytes: jpeg.length,
      downscaled: true,
      scale: original.width ? size.width / original.width : 1,
    };
  }
  throw new Error(
    `预览截图超过 ${Math.round(maxBase64Bytes / 1024 / 1024)}MB 上限，请缩小视口或拆分页面。`,
  );
};

type PreviewRenderState = {
  ready?: boolean;
  error?: string;
};

type PreviewLayoutSnapshot = {
  widgets: number;
  mounted: number;
  height: number;
};


@Injectable()
export class AgentAppPreviewCaptureService {
  private readonly logger = new Logger(AgentAppPreviewCaptureService.name);

  async capture(input: AgentAppPreviewCaptureInput): Promise<AgentAppPreviewCaptureResult> {
    const { BrowserWindow } = await import("electron");
    const width = input.viewport === "mobile" ? 420 : 1_440;
    const initialHeight = input.viewport === "mobile" ? 900 : 1_000;
    
    
    const browserWindow = new BrowserWindow({
      show: true,
      x: -10_000,
      y: 0,
      
      frame: false,
      skipTaskbar: true,
      focusable: false,
      useContentSize: true,
      width,
      height: initialHeight,
      webPreferences: {
        backgroundThrottling: false,
      },
    });
    try {
      this.prewarmFonts(browserWindow);
      await browserWindow.loadURL(this.buildPreviewUrl(input));
      await this.waitForRenderReady(browserWindow);
      const height = await this.waitForStableLayout(browserWindow, initialHeight);
      browserWindow.setContentSize(width, height);
      await this.delay(RENDER_SETTLE_MS);
      await this.waitForFonts(browserWindow);
      const encoded = encodeAgentPreviewImage(await browserWindow.webContents.capturePage());
      const fileName = `app-preview-${input.appId}-${Date.now()}.${encoded.format}`;
      return { fileName, ...encoded };
    } catch (error) {
      this.logger.warn(`capture app preview failed: ${input.appId}/${input.pageId}`, error);
      throw error;
    } finally {
      browserWindow.destroy();
    }
  }

  private buildPreviewUrl(input: AgentAppPreviewCaptureInput): string {
    const query = [
      `renderToken=${encodeURIComponent(input.renderToken)}`,
      `viewport=${input.viewport}`,
    ].join("&");
    return `${this.resolveWorkbenchBaseUrl()}/#/preview/page/${encodeURIComponent(input.appId)}/${encodeURIComponent(input.pageId)}?${query}`;
  }

  private resolveWorkbenchBaseUrl(): string {
    const started = getElectronServerLifecycle()?.getStartedServer?.();
    const port = Number(started?.port) || serverConfig.listen;
    if (port) {
      const protocol = started?.mode || (serverConfig.protocol === "https" ? "https" : "http");
      return `${protocol}://127.0.0.1:${port}`;
    }
    const devServerUrl = String(process.env.DEV_SERVER_URL || "").trim();
    if (devServerUrl) {
      return devServerUrl.replace(/\/+$/, "");
    }
    return "http://127.0.0.1:16666";
  }

  private async waitForRenderReady(browserWindow: ElectronBrowserWindow): Promise<void> {
    const deadline = Date.now() + RENDER_READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const state = await browserWindow.webContents
        .executeJavaScript("window.__agentPreviewRenderState || null")
        .catch(() => null) as PreviewRenderState | null;
      if (state?.error) {
        throw new Error(String(state.error));
      }
      if (state?.ready) return;
      await this.delay(POLL_INTERVAL_MS);
    }
    throw new Error("等待预览渲染超时。");
  }

  
  private async waitForStableLayout(
    browserWindow: ElectronBrowserWindow,
    fallback: number,
  ): Promise<number> {
    const deadline = Date.now() + LAYOUT_STABLE_TIMEOUT_MS;
    let fingerprint = "";
    let stableSamples = 0;
    let settledHeight = 0;
    while (Date.now() < deadline) {
      const snapshot = await browserWindow.webContents.executeJavaScript(`
        (() => {
          window.scrollTo(0, 0);
          const widgets = Array.from(document.querySelectorAll(".b2widget"));
          const mounted = widgets.filter(node => node.childElementCount > 0).length;
          const bottom = widgets.reduce((max, node) => {
            const rect = node.getBoundingClientRect();
            return rect.height > 0 ? Math.max(max, rect.bottom + window.scrollY) : max;
          }, 0);
          const height = Math.max(
            document.body?.scrollHeight || 0,
            document.documentElement?.scrollHeight || 0,
            document.querySelector(".nocode-viewer")?.scrollHeight || 0,
            bottom
          );
          return { widgets: widgets.length, mounted, height };
        })()
      `).catch(() => null) as PreviewLayoutSnapshot | null;
      if (snapshot && snapshot.widgets > 0 && snapshot.height > 0) {
        settledHeight = Math.max(settledHeight, snapshot.height);
        const next = `${snapshot.widgets}|${snapshot.mounted}|${snapshot.height}`;
        stableSamples = next === fingerprint ? stableSamples + 1 : 0;
        fingerprint = next;
        if (snapshot.mounted >= snapshot.widgets && stableSamples >= STABLE_SAMPLE_COUNT) {
          return Math.min(MAX_CAPTURE_HEIGHT, Math.max(fallback, Math.ceil(settledHeight) + 8));
        }
      }
      await this.delay(POLL_INTERVAL_MS);
    }
    if (settledHeight > 0) {
      return Math.min(MAX_CAPTURE_HEIGHT, Math.max(fallback, Math.ceil(settledHeight) + 8));
    }
    throw new Error("等待预览布局超时。");
  }

  
  private prewarmFonts(browserWindow: ElectronBrowserWindow): void {
    browserWindow.webContents.once("dom-ready", () => {
      void browserWindow.webContents.executeJavaScript(`
        (() => {
          if (document.getElementById("${FONT_PROBE_ID}")) return;
          const probe = document.createElement("span");
          probe.id = "${FONT_PROBE_ID}";
          probe.textContent = "0123456789";
          probe.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none;font-size:30px;font-family:lcd";
          document.body.appendChild(probe);
        })()
      `).catch(() => null);
    });
  }

  private async waitForFonts(browserWindow: ElectronBrowserWindow): Promise<void> {
    const deadline = Date.now() + FONT_READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const loaded = await browserWindow.webContents.executeJavaScript(`
        Array.from(document.fonts).some(face =>
          face.family.replace(/["']/g, "") === "lcd" && face.status === "loaded"
        )
      `).catch(() => false) as boolean;
      if (loaded) {
        
        await this.delay(FONT_SETTLE_MS);
        await this.repaintCardText(browserWindow);
        return;
      }
      await this.delay(POLL_INTERVAL_MS);
    }
  }

  
  private async repaintCardText(browserWindow: ElectronBrowserWindow): Promise<void> {
    await browserWindow.webContents.executeJavaScript(`
      (() => {
        const nodes = Array.from(document.querySelectorAll(".card-text"));
        const parents = nodes.map(node => node.parentElement).filter(Boolean);
        parents.forEach(parent => { parent.style.display = "none"; });
        void document.body.offsetHeight;
        return new Promise(resolve => requestAnimationFrame(() => {
          parents.forEach(parent => { parent.style.display = ""; });
          resolve(true);
        }));
      })()
    `).catch(() => null);
    await this.delay(RENDER_SETTLE_MS);
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
