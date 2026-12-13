import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";

/** The off-site backup bucket (a different provider than the hosting). */
export interface OffsiteStore {
  putFile(key: string, file: string, contentType?: string): Promise<void>;
  putBuffer(key: string, body: Buffer, contentType?: string): Promise<void>;
  size(key: string): Promise<number | null>;
  download(key: string, file: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
  delete(key: string): Promise<void>;
}

export class S3OffsiteStore implements OffsiteStore {
  private client: S3Client;
  constructor(private bucket: string, cfg: { endpoint?: string; region: string; accessKeyId: string; secretAccessKey: string }) {
    this.client = new S3Client({
      endpoint: cfg.endpoint || undefined,
      region: cfg.region,
      forcePathStyle: !!cfg.endpoint,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
  }
  private async upload(key: string, body: Readable | Buffer, contentType: string) {
    await new Upload({ client: this.client, params: { Bucket: this.bucket, Key: key, Body: body, ContentType: contentType } }).done();
  }
  putFile(key: string, file: string, contentType = "application/octet-stream") {
    return this.upload(key, createReadStream(file), contentType);
  }
  putBuffer(key: string, body: Buffer, contentType = "application/octet-stream") {
    return this.upload(key, body, contentType);
  }
  async size(key: string) {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return r.ContentLength ?? 0;
    } catch {
      return null;
    }
  }
  async download(key: string, file: string) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    await pipeline(r.Body as Readable, createWriteStream(file));
  }
  async list(prefix: string) {
    const out: string[] = [];
    let token: string | undefined;
    do {
      const r = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents ?? []) if (o.Key) out.push(o.Key);
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/** Filesystem store, used by tests and for local dry runs (BACKUP_LOCAL_DIR). */
export class LocalOffsiteStore implements OffsiteStore {
  constructor(private root: string) {}
  private p(key: string) {
    const f = path.resolve(this.root, key);
    if (!f.startsWith(path.resolve(this.root))) throw new Error("bad key");
    return f;
  }
  async putFile(key: string, file: string) {
    await mkdir(path.dirname(this.p(key)), { recursive: true });
    await pipeline(createReadStream(file), createWriteStream(this.p(key)));
  }
  async putBuffer(key: string, body: Buffer) {
    await mkdir(path.dirname(this.p(key)), { recursive: true });
    await pipeline(Readable.from(body), createWriteStream(this.p(key)));
  }
  async size(key: string) {
    try {
      return (await stat(this.p(key))).size;
    } catch {
      return null;
    }
  }
  async download(key: string, file: string) {
    await pipeline(createReadStream(this.p(key)), createWriteStream(file));
  }
  async list(prefix: string) {
    const out: string[] = [];
    const walk = async (dir: string) => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else out.push(path.relative(this.root, full).split(path.sep).join("/"));
      }
    };
    await walk(path.resolve(this.root));
    return out.filter((k) => k.startsWith(prefix)).sort();
  }
  async delete(key: string) {
    await rm(this.p(key), { force: true });
  }
}

/** Off-site store from env: BACKUP_S3_* in production, BACKUP_LOCAL_DIR for dry runs. */
export function offsiteFromEnv(env = process.env): OffsiteStore | null {
  if (env.BACKUP_S3_BUCKET && env.BACKUP_S3_ACCESS_KEY_ID && env.BACKUP_S3_SECRET_ACCESS_KEY) {
    return new S3OffsiteStore(env.BACKUP_S3_BUCKET, {
      endpoint: env.BACKUP_S3_ENDPOINT,
      region: env.BACKUP_S3_REGION || "auto",
      accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID,
      secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY,
    });
  }
  if (env.BACKUP_LOCAL_DIR) return new LocalOffsiteStore(env.BACKUP_LOCAL_DIR);
  return null;
}
