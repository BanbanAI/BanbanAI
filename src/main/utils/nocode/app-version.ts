import { Logger } from "@nestjs/common";
import { getAllPages } from "@common/utils";
import { NocodeBody } from "@common/types/nocode";
import { SignContext } from "@main/modules/nocode/Interceptors/sign.Interceptor";
import { md5Salt } from "@main/utils";
import { existsSync } from "fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "fs/promises";
import md5 from "md5";
import { join } from "path";
import { clearNocodeBodyCache } from "./index";

const logger = new Logger("nocodeAppVersion");

export const MAX_NOCODE_APP_VERSIONS = 20;
const VERSIONS_DIR = "versions";
const PAGES_DIR = "pages";
const MAIN_JSON_FILENAME = "main.json";
const MAIN_SIGN_FILENAME = "main.json.sign";
const META_FILENAME = "meta.json";

export type NocodeAppVersionSource =
  | "create_app"
  | "update_app"
  | "activate_flow"
  | "rollback_app";

export type NocodeAppVersionMeta = {
  version: number;
  sign: string;
  createdAt: number;
  source: NocodeAppVersionSource;
  runId?: string | null;
  summary?: string | null;
  formCount: number;
  pageCount: number;
  pageIds: string[];
  pageSigns: Record<string, string>;
};

export type NocodeAppVersionSnapshot = {
  meta: NocodeAppVersionMeta;
  mainContent: string;
  pageContents: Record<string, string>;
};

export type NocodeLiveVersionState = {
  sign: string;
  pageSigns: Record<string, string>;
  body: NocodeBody;
};

export type CreateNocodeAppVersionSnapshotInput = {
  source: NocodeAppVersionSource;
  summary?: string | null;
  runId?: string | null;
  now?: number;
};

const getAppDir = (nocodesDir: string, nocodeId: string) => join(nocodesDir, nocodeId);
const getVersionsRoot = (nocodesDir: string, nocodeId: string) => (
  join(getAppDir(nocodesDir, nocodeId), VERSIONS_DIR)
);
const getVersionDir = (nocodesDir: string, nocodeId: string, version: number) => (
  join(getVersionsRoot(nocodesDir, nocodeId), `v${String(version).padStart(6, "0")}`)
);

const readTextIfExists = async (path: string): Promise<string | null> => {
  if (!existsSync(path)) {
    return null;
  }
  return await readFile(path, "utf-8");
};

const readSignFile = async (dir: string): Promise<string> => (
  String(await readTextIfExists(join(dir, MAIN_SIGN_FILENAME)) || "").trim()
);

const ensureMainSign = async (dir: string, content: string): Promise<string> => {
  const expected = md5(md5Salt + content);
  if (await readSignFile(dir) !== expected) {
    await writeFile(join(dir, MAIN_SIGN_FILENAME), expected, "utf-8");
  }
  return expected;
};

const isSameSignatureRecord = (
  left: Record<string, string> | undefined,
  right: Record<string, string> | undefined,
) => {
  const leftKeys = Object.keys(left || {});
  const rightKeys = Object.keys(right || {});
  return leftKeys.length === rightKeys.length
    && leftKeys.every(key => left?.[key] && left[key] === right?.[key]);
};

const assertSignMatches = (content: string, sign: string, label: string) => {
  if (!sign || md5(md5Salt + content) !== sign) {
    throw new Error(`${label} ${MAIN_JSON_FILENAME} 与签名不一致，无法作为版本使用。`);
  }
};

export async function readNocodeLiveVersionState(
  nocodesDir: string,
  nocodeId: string,
): Promise<NocodeLiveVersionState> {
  const appDir = getAppDir(nocodesDir, nocodeId);
  const raw = await readTextIfExists(join(appDir, MAIN_JSON_FILENAME));
  if (!raw) {
    throw new Error(`应用 ${nocodeId} 缺少 ${MAIN_JSON_FILENAME}。`);
  }
  const sign = await ensureMainSign(appDir, raw);
  const body = JSON.parse(raw) as NocodeBody;
  const pageIds = getAllPages(body.structure || []).map(page => page.id);
  const pageSigns: Record<string, string> = {};
  for (const pageId of pageIds) {
    const pageDir = join(appDir, PAGES_DIR, pageId);
    const pageContent = await readTextIfExists(join(pageDir, MAIN_JSON_FILENAME));
    if (!pageContent) {
      continue;
    }
    pageSigns[pageId] = await ensureMainSign(pageDir, pageContent);
  }
  return { sign, pageSigns, body };
}

export async function readNocodePageSigns(
  nocodesDir: string,
  nocodeId: string,
  pageIds: string[],
): Promise<Record<string, string>> {
  const pagesDir = join(getAppDir(nocodesDir, nocodeId), PAGES_DIR);
  const signs: Record<string, string> = {};
  for (const pageId of pageIds) {
    const pageSign = await readSignFile(join(pagesDir, pageId));
    if (pageSign) {
      signs[pageId] = pageSign;
    }
  }
  return signs;
}

export async function listNocodeAppVersionMetas(
  nocodesDir: string,
  nocodeId: string,
): Promise<NocodeAppVersionMeta[]> {
  const versionsRoot = getVersionsRoot(nocodesDir, nocodeId);
  const dirs = await readdir(versionsRoot, { withFileTypes: true }).catch(() => []);
  const metas: NocodeAppVersionMeta[] = [];
  for (const dir of dirs) {
    if (!dir.isDirectory() || !/^v\d+$/.test(dir.name)) {
      continue;
    }
    try {
      const meta = JSON.parse(
        await readFile(join(versionsRoot, dir.name, META_FILENAME), "utf-8"),
      ) as NocodeAppVersionMeta;
      if (Number.isInteger(meta?.version) && meta.version > 0 && meta.sign) {
        metas.push(meta);
      }
    } catch (error) {
      logger.warn(`read app version meta failed: ${join(versionsRoot, dir.name)}`, error);
    }
  }
  return metas.sort((left, right) => right.version - left.version);
}

export async function createNocodeAppVersionSnapshot(
  nocodesDir: string,
  nocodeId: string,
  input: CreateNocodeAppVersionSnapshotInput,
): Promise<NocodeAppVersionMeta> {
  const appDir = getAppDir(nocodesDir, nocodeId);
  const mainContent = await readTextIfExists(join(appDir, MAIN_JSON_FILENAME));
  if (!mainContent) {
    throw new Error(`应用 ${nocodeId} 缺少 ${MAIN_JSON_FILENAME}，无法创建版本快照。`);
  }
  const sign = await ensureMainSign(appDir, mainContent);
  assertSignMatches(mainContent, sign, `应用 ${nocodeId}`);
  const body = JSON.parse(mainContent) as NocodeBody;
  const pageIds = getAllPages(body.structure || []).map(page => page.id);
  const pageSigns: Record<string, string> = {};
  const pageIdsWithFiles: string[] = [];
  for (const pageId of pageIds) {
    const pageDir = join(appDir, PAGES_DIR, pageId);
    const pageContent = await readTextIfExists(join(pageDir, MAIN_JSON_FILENAME));
    if (!pageContent) {
      continue;
    }
    const pageSign = await ensureMainSign(pageDir, pageContent);
    assertSignMatches(pageContent, pageSign, `应用 ${nocodeId} 页面 ${pageId}`);
    pageSigns[pageId] = pageSign;
    pageIdsWithFiles.push(pageId);
  }

  const metas = await listNocodeAppVersionMetas(nocodesDir, nocodeId);
  const latest = metas[0];
  if (latest && latest.sign === sign
    && isSameSignatureRecord(latest.pageSigns, pageSigns)) {
    return latest;
  }
  const version = (latest?.version || 0) + 1;
  const versionDir = getVersionDir(nocodesDir, nocodeId, version);
  const meta: NocodeAppVersionMeta = {
    version,
    sign,
    createdAt: input.now ?? Date.now(),
    source: input.source,
    runId: input.runId || null,
    summary: input.summary ? String(input.summary).slice(0, 2000) : null,
    formCount: body.formData?.tables?.length || 0,
    pageCount: pageIdsWithFiles.length,
    pageIds: pageIdsWithFiles,
    pageSigns,
  };

  try {
    await mkdir(versionDir, { recursive: true });
    await cp(join(appDir, MAIN_JSON_FILENAME), join(versionDir, MAIN_JSON_FILENAME));
    await cp(join(appDir, MAIN_SIGN_FILENAME), join(versionDir, MAIN_SIGN_FILENAME));
    for (const pageId of pageIdsWithFiles) {
      const snapshotPageDir = join(versionDir, "projects", pageId);
      await mkdir(snapshotPageDir, { recursive: true });
      await cp(
        join(appDir, PAGES_DIR, pageId, MAIN_JSON_FILENAME),
        join(snapshotPageDir, MAIN_JSON_FILENAME),
      );
      await cp(
        join(appDir, PAGES_DIR, pageId, MAIN_SIGN_FILENAME),
        join(snapshotPageDir, MAIN_SIGN_FILENAME),
      );
    }
    await writeFile(join(versionDir, META_FILENAME), JSON.stringify(meta), "utf-8");
  } catch (error) {
    await rm(versionDir, { recursive: true, force: true }).catch(() => null);
    throw error;
  }

  const stale = metas
    .map(item => item.version)
    .concat(version)
    .sort((left, right) => right - left)
    .slice(MAX_NOCODE_APP_VERSIONS);
  for (const staleVersion of stale) {
    await rm(getVersionDir(nocodesDir, nocodeId, staleVersion), {
      recursive: true,
      force: true,
    }).catch(error => logger.warn(`remove stale app version failed: ${staleVersion}`, error));
  }

  return meta;
}

export async function readNocodeAppVersion(
  nocodesDir: string,
  nocodeId: string,
  version: number,
): Promise<NocodeAppVersionSnapshot> {
  const versionDir = getVersionDir(nocodesDir, nocodeId, version);
  let meta: NocodeAppVersionMeta;
  try {
    meta = JSON.parse(await readFile(join(versionDir, META_FILENAME), "utf-8"));
  } catch {
    throw new Error(`应用 ${nocodeId} 的版本 v${version} 不存在。`);
  }
  const mainContent = await readFile(join(versionDir, MAIN_JSON_FILENAME), "utf-8");
  const sign = await readSignFile(versionDir);
  if (sign !== meta.sign) {
    throw new Error(`应用 ${nocodeId} 的版本 v${version} 签名不匹配。`);
  }
  assertSignMatches(mainContent, sign, `应用 ${nocodeId} 的版本 v${version}`);

  const pageContents: Record<string, string> = {};
  for (const pageId of meta.pageIds || []) {
    const pageDir = join(versionDir, "projects", pageId);
    const pageContent = await readTextIfExists(join(pageDir, MAIN_JSON_FILENAME));
    if (!pageContent) {
      throw new Error(`应用 ${nocodeId} 的版本 v${version} 缺少页面 ${pageId}。`);
    }
    assertSignMatches(pageContent, meta.pageSigns?.[pageId] || "", `应用 ${nocodeId} 的版本 v${version} 页面 ${pageId}`);
    pageContents[pageId] = pageContent;
  }
  return { meta, mainContent, pageContents };
}

export type RestoreNocodeAppVersionResult = {
  version: number;
  sign: string;
  previousSign: string;
  pageIds: string[];
};

export async function restoreNocodeAppVersion(
  nocodesDir: string,
  nocodeId: string,
  version: number,
): Promise<RestoreNocodeAppVersionResult> {
  const snapshot = await readNocodeAppVersion(nocodesDir, nocodeId, version);
  const appDir = getAppDir(nocodesDir, nocodeId);
  const previousSign = await readSignFile(appDir);

  await mkdir(appDir, { recursive: true });
  await writeFile(join(appDir, MAIN_JSON_FILENAME), snapshot.mainContent, "utf-8");
  await writeFile(join(appDir, MAIN_SIGN_FILENAME), snapshot.meta.sign, "utf-8");
  for (const pageId of snapshot.meta.pageIds || []) {
    const pageDir = join(appDir, PAGES_DIR, pageId);
    await mkdir(pageDir, { recursive: true });
    await writeFile(
      join(pageDir, MAIN_JSON_FILENAME),
      snapshot.pageContents[pageId],
      "utf-8",
    );
    await writeFile(
      join(pageDir, MAIN_SIGN_FILENAME),
      snapshot.meta.pageSigns[pageId],
      "utf-8",
    );
  }
  clearNocodeBodyCache(appDir);
  SignContext.set(snapshot.meta.sign);

  return {
    version,
    sign: snapshot.meta.sign,
    previousSign,
    pageIds: [...(snapshot.meta.pageIds || [])],
  };
}
