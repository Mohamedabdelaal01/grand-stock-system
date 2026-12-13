import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

/** PDFs live in a private bucket; they are streamed only through authenticated route handlers. */
export interface StorageDriver {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Readable>;
  getBuffer(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  size(key: string): Promise<number | null>;
  delete(key: string): Promise<void>;
}

export class LocalDriver implements StorageDriver {
  constructor(private root: string) {}
  private p(key: string) {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root))) throw new Error("bad storage key");
    return full;
  }
  async put(key: string, body: Buffer) {
    const f = this.p(key);
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, body, { flag: "wx" });
  }
  async get(key: string) {
    return createReadStream(this.p(key));
  }
  async getBuffer(key: string) {
    return readFile(this.p(key));
  }
  async exists(key: string) {
    return existsSync(this.p(key));
  }
  async size(key: string) {
    try {
      return (await stat(this.p(key))).size;
    } catch {
      return null;
    }
  }
  async delete(key: string) {
    await rm(this.p(key), { force: true });
  }
}

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class S3Driver implements StorageDriver {
  private client: S3Client;
  constructor(private cfg: S3Config) {
    this.client = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
  }
  async put(key: string, body: Buffer, contentType: string) {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: body, ContentType: contentType, IfNoneMatch: "*" }),
    );
  }
  async get(key: string) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
    return r.Body as Readable;
  }
  async getBuffer(key: string) {
    const s = await this.get(key);
    const chunks: Buffer[] = [];
    for await (const c of s) chunks.push(Buffer.from(c as Buffer));
    return Buffer.concat(chunks);
  }
  async exists(key: string) {
    return (await this.size(key)) !== null;
  }
  async size(key: string) {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
      return r.ContentLength ?? 0;
    } catch {
      return null;
    }
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }
}

let primary: StorageDriver | null = null;

/** The primary storage selected by STORAGE_DRIVER (s3 in production, local in dev/test). */
export function storage(): StorageDriver {
  if (primary) return primary;
  if ((process.env.STORAGE_DRIVER ?? "local") === "s3") {
    const need = ["S3_ENDPOINT", "S3_REGION", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"];
    const miss = need.filter((k) => !process.env[k]);
    if (miss.length) throw new Error(`متغيرات التخزين ناقصة | Missing storage variables: ${miss.join(", ")}`);
    primary = new S3Driver({
      endpoint: process.env.S3_ENDPOINT!,
      region: process.env.S3_REGION!,
      bucket: process.env.S3_BUCKET!,
      accessKeyId: process.env.S3_ACCESS_KEY_ID!,
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
    });
  } else {
    primary = new LocalDriver(process.env.STORAGE_LOCAL_DIR ?? "./storage");
  }
  return primary;
}

export function setStorageForTests(d: StorageDriver | null) {
  primary = d;
}
