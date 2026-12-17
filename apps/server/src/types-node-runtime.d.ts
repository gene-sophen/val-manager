// Minimal ambient declarations for Node.js 26 built-ins so workspace typechecking
// runs cleanly without external @types/node runtime dependencies.

interface ImportMeta {
  url: string;
}

declare var process: {
  env: Record<string, string | undefined>;
  argv: string[];
  cwd(): string;
  exit(code?: number): never;
  on(event: string, listener: (...args: any[]) => void): any;
};

declare var console: {
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  info(...args: unknown[]): void;
  debug(...args: unknown[]): void;
};

declare var performance: {
  now(): number;
};

interface NodeTimer {
  ref?(): this;
  unref?(): this;
}

declare function setTimeout(callback: (...args: any[]) => void, ms?: number, ...args: any[]): NodeTimer;
declare function clearTimeout(timeoutId: NodeTimer | undefined): void;
declare function setInterval(callback: (...args: any[]) => void, ms?: number, ...args: any[]): NodeTimer;
declare function clearInterval(intervalId: NodeTimer | undefined): void;

declare class URL {
  href: string;
  origin: string;
  protocol: string;
  host: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
  hash: string;
  searchParams: {
    get(name: string): string | null;
    has(name: string): boolean;
    entries(): IterableIterator<[string, string]>;
  };
  constructor(input: string, base?: string | URL);
  toString(): string;
}

interface Buffer extends Uint8Array {
  toString(encoding?: string, start?: number, end?: number): string;
}

interface BufferConstructor {
  from(input: string | Uint8Array | Buffer | ArrayBufferView, encoding?: string): Buffer;
  alloc(size: number): Buffer;
  concat(list: ReadonlyArray<Uint8Array | Buffer>, totalLength?: number): Buffer;
  byteLength(str: string | Uint8Array | Buffer, encoding?: string): number;
  isBuffer(obj: unknown): obj is Buffer;
}
declare var Buffer: BufferConstructor;

declare module 'node:fs' {
  export interface Stats {
    size: number;
    mtimeMs: number;
    isFile(): boolean;
    isDirectory(): boolean;
  }
  export interface ReadStream {
    pipe<T>(dest: T): T;
    on(event: string, listener: (...args: any[]) => void): this;
    destroy(error?: Error): this;
  }
  export function existsSync(p: string): boolean;
  export function statSync(p: string): Stats;
  export function realpathSync(p: string): string;
  export function readFileSync(p: string, encoding: 'utf8' | 'utf-8'): string;
  export function readFileSync(p: string): Buffer;
  export function writeFileSync(p: string, data: string | Uint8Array, encoding?: string): void;
  export function mkdirSync(p: string, options?: { recursive?: boolean }): string | undefined;
  export function readdirSync(p: string): string[];
  export function rmSync(p: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function mkdtempSync(prefix: string): string;
  export function createReadStream(p: string): ReadStream;
  const fsDefault: {
    existsSync: typeof existsSync;
    statSync: typeof statSync;
    realpathSync: typeof realpathSync;
    readFileSync: typeof readFileSync;
    writeFileSync: typeof writeFileSync;
    mkdirSync: typeof mkdirSync;
    readdirSync: typeof readdirSync;
    rmSync: typeof rmSync;
    mkdtempSync: typeof mkdtempSync;
    createReadStream: typeof createReadStream;
  };
  export default fsDefault;
}

declare module 'node:path' {
  export const sep: string;
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string, ext?: string): string;
  export function extname(p: string): string;
  const pathDefault: {
    sep: typeof sep;
    join: typeof join;
    resolve: typeof resolve;
    dirname: typeof dirname;
    basename: typeof basename;
    extname: typeof extname;
  };
  export default pathDefault;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
  export function pathToFileURL(path: string): URL;
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string | Uint8Array | Buffer): this;
    digest(encoding: 'hex' | 'base64' | 'base64url'): string;
    digest(): Buffer;
  }
  export interface Hmac {
    update(data: string | Uint8Array | Buffer): this;
    digest(encoding: 'hex' | 'base64' | 'base64url'): string;
    digest(): Buffer;
  }
  export interface ScryptOptions {
    N?: number;
    r?: number;
    p?: number;
    maxmem?: number;
  }
  export function randomUUID(): string;
  export function randomBytes(size: number): Buffer;
  export function createHash(algorithm: string): Hash;
  export function createHmac(algorithm: string, key: string | Uint8Array | Buffer): Hmac;
  export function timingSafeEqual(a: Uint8Array | Buffer, b: Uint8Array | Buffer): boolean;
  export function scryptSync(password: string | Uint8Array, salt: string | Uint8Array, keylen: number, options?: ScryptOptions): Buffer;
  export function scrypt(
    password: string | Uint8Array,
    salt: string | Uint8Array,
    keylen: number,
    options: ScryptOptions,
    callback: (err: Error | null, derivedKey: Buffer) => void
  ): void;
  const cryptoDefault: {
    randomUUID: typeof randomUUID;
    randomBytes: typeof randomBytes;
    createHash: typeof createHash;
    createHmac: typeof createHmac;
    timingSafeEqual: typeof timingSafeEqual;
    scryptSync: typeof scryptSync;
    scrypt: typeof scrypt;
  };
  export default cryptoDefault;
}

declare module 'node:http' {
  namespace http {
    export interface IncomingHttpHeaders {
      [header: string]: string | string[] | undefined;
    }
    export interface IncomingMessage extends AsyncIterable<Buffer | string> {
      method?: string;
      url?: string;
      headers: IncomingHttpHeaders;
      socket: {
        remoteAddress?: string;
      };
    }
    export interface ServerResponse {
      headersSent: boolean;
      setHeader(name: string, value: string | number | readonly string[]): void;
      getHeader(name: string): string | number | string[] | undefined;
      writeHead(statusCode: number, headers?: Record<string, string | number>): this;
      write(chunk: Buffer | string): boolean;
      end(chunk?: Buffer | string): this;
      destroy?(error?: Error): this;
    }
    export interface Server {
      listen(port?: number, hostname?: string, listeningListener?: () => void): this;
      close(callback?: (err?: Error) => void): this;
      closeIdleConnections?(): void;
      address(): string | { port: number; address: string; family: string } | null;
    }
    export function createServer(requestListener: (req: IncomingMessage, res: ServerResponse) => void): Server;
  }
  export = http;
}

declare module 'node:stream' {
  export class Readable {
    static from(iterable: Iterable<any> | AsyncIterable<any>): Readable;
  }
}

declare module 'node:sqlite' {
  export interface StatementResultingChanges {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  }
  export interface StatementSync {
    run(...params: unknown[]): StatementResultingChanges;
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Array<Record<string, unknown>>;
  }
  export class DatabaseSync {
    constructor(location: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}

declare module 'node:worker_threads' {
  export interface MessagePort {
    on(event: 'message', listener: (value: any) => void): this;
    postMessage(value: any): void;
  }
  export const parentPort: MessagePort | null;
  export class Worker {
    constructor(filename: string | URL);
    on(event: 'message', listener: (value: any) => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    on(event: 'exit', listener: (exitCode: number) => void): this;
    postMessage(value: any): void;
    terminate(): Promise<number>;
  }
}
