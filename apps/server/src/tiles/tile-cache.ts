import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

export const DEFAULT_TTL_MS = 30 * 24 * 3600 * 1000;
export const USER_AGENT =
  "MeshTerm/0.1 (self-hosted Meshtastic client; +https://github.com/fireshaper/MeshTerm)";
const MAX_ZOOM = 19;
/** OpenStreetMap's tile policy: keep parallel requests to the tile servers low. */
export const MAX_UPSTREAM_CONCURRENCY = 2;

export interface TileCacheOptions {
  /** Cache root, e.g. `<data>/tiles`. Tiles live at `<dir>/<z>/<x>/<y>.png`. */
  dir: string;
  /** Upstream URL template with `{z}`, `{x}`, `{y}`. */
  upstream: string;
  maxBytes: number;
  ttlMs?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Upstream requests in flight at once; more wait in a queue. Default 2. */
  maxConcurrent?: number;
  /** Highest zoom the upstream has (OpenTopoMap: 17). Default 19. */
  maxZoom?: number;
}

export interface Tile {
  body: Buffer;
  contentType: string;
  /** `hit` (fresh from disk), `miss` (fetched now), `stale` (upstream failed, old copy served). */
  source: "hit" | "miss" | "stale";
}

export class TileError extends Error {
  constructor(
    readonly status: 400 | 502,
    message: string,
  ) {
    super(message);
    this.name = "TileError";
  }
}

interface Entry {
  size: number;
  /** Expiry is also stored as the file's mtime, so it survives restarts. */
  expiresAt: number;
  lastUsed: number;
}

/**
 * Proxy + on-disk LRU cache for map tiles. Keeps the browser on `img-src 'self'`,
 * works offline for tiles seen before, and spares the upstream (OpenStreetMap's tile
 * policy asks for caching and an identifying User-Agent).
 */
export class TileCache {
  private readonly entries = new Map<string, Entry>();
  private totalBytes = 0;
  private loaded: Promise<void> | null = null;
  private readonly inFlight = new Map<string, Promise<Tile>>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly fetchImpl: typeof fetch;
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly options: TileCacheOptions) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.now = options.now ?? Date.now;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  get sizeBytes(): number {
    return this.totalBytes;
  }

  /** Throws `TileError` 400 for coordinates outside the zoom level, 502 when upstream fails with nothing cached. */
  async get(z: number, x: number, y: number): Promise<Tile> {
    validate(z, x, y, this.options.maxZoom ?? MAX_ZOOM);
    await this.load();
    const key = `${z}/${x}/${y}`;
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const work = this.fetchOrServe(key, z, x, y).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, work);
    return work;
  }

  private async fetchOrServe(key: string, z: number, x: number, y: number): Promise<Tile> {
    const entry = this.entries.get(key);
    const file = this.fileFor(key);
    if (entry && entry.expiresAt > this.now()) {
      const cached = await this.read(key, entry);
      if (cached) return { body: cached, contentType: "image/png", source: "hit" };
    }

    let response: Response;
    let body: Buffer;
    await this.slot();
    try {
      response = await this.fetchImpl(this.urlFor(z, x, y), {
        headers: { "user-agent": USER_AGENT, accept: "image/png,image/*" },
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
      if (!response.ok) {
        return await this.staleOr(key, `tile upstream answered ${response.status}`);
      }
      body = Buffer.from(await response.arrayBuffer());
    } catch (err) {
      return await this.staleOr(key, `tile upstream unreachable: ${String(err)}`);
    } finally {
      this.release();
    }
    const contentType = response.headers.get("content-type") ?? "image/png";
    const ttl = cacheTtl(
      response.headers.get("cache-control"),
      this.ttlMs,
      response.headers.get("expires"),
      this.now(),
    );
    // A full or read-only disk must not cost the browser a tile we already have.
    if (ttl > 0) await this.store(key, file, body, this.now() + ttl).catch(() => undefined);
    return { body, contentType, source: "miss" };
  }

  /** Waits until fewer than `maxConcurrent` upstream requests are running. */
  private slot(): Promise<void> {
    if (this.active < (this.options.maxConcurrent ?? MAX_UPSTREAM_CONCURRENCY)) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active++;
        resolve();
      });
    });
  }

  private release(): void {
    this.active--;
    this.queue.shift()?.();
  }

  /** A cached file, or null when it's gone (e.g. someone emptied the folder): then forget it. */
  private async read(key: string, entry: Entry): Promise<Buffer | null> {
    try {
      const body = await readFile(this.fileFor(key));
      entry.lastUsed = this.now();
      return body;
    } catch {
      if (this.entries.get(key) === entry) {
        this.entries.delete(key);
        this.totalBytes -= entry.size;
      }
      return null;
    }
  }

  private async staleOr(key: string, message: string): Promise<Tile> {
    const entry = this.entries.get(key);
    const body = entry ? await this.read(key, entry) : null;
    if (body) return { body, contentType: "image/png", source: "stale" };
    throw new TileError(502, message);
  }

  private async store(key: string, file: string, body: Buffer, expiresAt: number): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body);
    await utimes(file, expiresAt / 1000, expiresAt / 1000);
    const old = this.entries.get(key);
    if (old) this.totalBytes -= old.size;
    this.entries.set(key, { size: body.length, expiresAt, lastUsed: this.now() });
    this.totalBytes += body.length;
    await this.evict(key);
  }

  /** Drops least recently used tiles until under the cap (never the one just stored). */
  private async evict(keep: string): Promise<void> {
    if (this.totalBytes <= this.options.maxBytes) return;
    const byAge = [...this.entries].sort(([, a], [, b]) => a.lastUsed - b.lastUsed);
    for (const [key, entry] of byAge) {
      if (this.totalBytes <= this.options.maxBytes) break;
      if (key === keep) continue;
      this.entries.delete(key);
      this.totalBytes -= entry.size;
      await rm(this.fileFor(key), { force: true });
    }
  }

  /** Indexes what is already on disk, once. Older expiry counts as less recently used. */
  private load(): Promise<void> {
    this.loaded ??= (async () => {
      await mkdir(this.options.dir, { recursive: true });
      for (const file of await walk(this.options.dir)) {
        const key = relative(this.options.dir, file)
          .split(sep)
          .join("/")
          .replace(/\.png$/, "");
        if (!/^\d+\/\d+\/\d+$/.test(key)) continue;
        const s = await stat(file);
        this.entries.set(key, { size: s.size, expiresAt: s.mtimeMs, lastUsed: s.mtimeMs });
        this.totalBytes += s.size;
      }
    })();
    return this.loaded;
  }

  private fileFor(key: string): string {
    return join(this.options.dir, ...key.split("/")) + ".png";
  }

  private urlFor(z: number, x: number, y: number): string {
    return this.options.upstream
      .replace("{z}", String(z))
      .replace("{x}", String(x))
      .replace("{y}", String(y));
  }
}

function validate(z: number, x: number, y: number, maxZoom: number): void {
  const ok =
    Number.isInteger(z) && z >= 0 && z <= maxZoom && Number.isInteger(x) && Number.isInteger(y);
  const max = 2 ** z;
  if (!ok || x < 0 || y < 0 || x >= max || y >= max) {
    throw new TileError(400, `no tile ${z}/${x}/${y}`);
  }
}

/**
 * Our TTL, shortened by what upstream says: `max-age`, else `Expires` (relative to
 * `now`); 0 for `no-store`/`no-cache` or an `Expires` in the past.
 */
export function cacheTtl(
  cacheControl: string | null,
  ttlMs: number,
  expires: string | null = null,
  now = Date.now(),
): number {
  const directives = (cacheControl ?? "").toLowerCase();
  if (/\bno-store\b|\bno-cache\b/.test(directives)) return 0;
  const maxAge = /\bmax-age=(\d+)/.exec(directives)?.[1];
  if (maxAge !== undefined) return Math.min(ttlMs, Number(maxAge) * 1000);
  if (expires) {
    const at = Date.parse(expires);
    if (!Number.isNaN(at)) return Math.max(0, Math.min(ttlMs, at - now));
  }
  return ttlMs;
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}
