import { dirname } from "path";
import { Script } from "vm";
import { setFlagsFromString } from "v8";
import Module from "module";

// bytenode 2.1.0 的字节码加载核心（MIT），内联以避免社区版引入运行时依赖。
const MAGIC_NUMBER = Buffer.from([0xde, 0xc0]);
const ZERO_LENGTH_EXTERNAL_REFERENCE_TABLE = Buffer.alloc(2);
const HEADER_LENGTH = 24;

try {
  setFlagsFromString("--no-lazy");
  setFlagsFromString("--no-flush-bytecode");
} catch {
}

const compileCode = (javascriptCode: string): Buffer => {
  const script = new Script(javascriptCode, { produceCachedData: true });
  const buffer = (script as unknown as { createCachedData?: () => Buffer }).createCachedData
    ? (script as unknown as { createCachedData: () => Buffer }).createCachedData()
    : (script as unknown as { cachedData: Buffer }).cachedData;
  return buffer;
};

const isBytecode = (buffer: Buffer): boolean => Buffer.isBuffer(buffer)
  && !buffer.subarray(0, 2).equals(ZERO_LENGTH_EXTERNAL_REFERENCE_TABLE)
  && buffer.subarray(2, 4).equals(MAGIC_NUMBER);

const readSourceHash = (buffer: Buffer): number => {
  if (buffer.length < 12) throw new Error("Invalid bytecode buffer: header is incomplete.");
  return buffer.readUInt32LE(8);
};

const patchRuntimeHeader = (bytecode: Buffer, dummy: Buffer): void => {
  if (bytecode.length < HEADER_LENGTH || dummy.length < HEADER_LENGTH) {
    throw new Error("Invalid bytecode buffer: header is incomplete.");
  }
  dummy.copy(bytecode, 12, 12, 16);
};

export const loadAgentBytecodeModule = (
  input: Buffer,
  filename: string,
  parent: NodeModule | undefined,
): void => {
  if (!isBytecode(input)) throw new Error("Invalid bytecode buffer");
  const bytecode = Buffer.from(input);
  patchRuntimeHeader(bytecode, compileCode("\"ಠ_ಠ\""));
  const length = readSourceHash(bytecode);
  const dummyCode = length > 1 ? `"${"\u200b".repeat(length - 2)}"` : "";
  const script = new Script(dummyCode, { cachedData: bytecode, filename });
  if ((script as unknown as { cachedDataRejected?: boolean }).cachedDataRejected) {
    throw new Error("Invalid or incompatible cached data (cachedDataRejected)");
  }
  const compiledWrapper = script.runInThisContext({ filename, displayErrors: true }) as (
    ...args: unknown[]
  ) => unknown;
  const fileModule = new Module(filename, parent);
  fileModule.filename = filename;
  (fileModule as unknown as { paths: string[] }).paths =
    (Module as unknown as { _nodeModulePaths(dir: string): string[] })._nodeModulePaths(dirname(filename));
  compiledWrapper.call(
    fileModule.exports,
    fileModule.exports,
    fileModule.require.bind(fileModule),
    fileModule,
    filename,
    dirname(filename),
    process,
    global,
  );
};