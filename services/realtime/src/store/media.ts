/**
 * Media storage: S3 with presigned URLs when MEDIA_BUCKET is set, otherwise
 * the local disk under .data/media served by the dev server at /v1/media/*.
 */
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { mkdirSync, existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { config } from "../config";

export interface MediaStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getUrl(key: string, expiresSec?: number): Promise<string>;
  getUploadUrl(key: string, contentType: string, expiresSec?: number): Promise<{ url: string; headers: Record<string, string> }>;
  get(key: string): Promise<Uint8Array | null>;
}

export class S3Media implements MediaStore {
  private readonly s3: S3Client;
  constructor(private readonly bucket: string, region: string) {
    this.s3 = new S3Client({ region });
  }
  async put(key: string, bytes: Uint8Array, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: contentType }));
  }
  getUrl(key: string, expiresSec = 3600) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: expiresSec });
  }
  async getUploadUrl(key: string, contentType: string, expiresSec = 600) {
    const url = await getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }), { expiresIn: expiresSec });
    return { url, headers: { "Content-Type": contentType } };
  }
  async get(key: string) {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return r.Body ? new Uint8Array(await r.Body.transformToByteArray()) : null;
    } catch {
      return null;
    }
  }
}

export class LocalMedia implements MediaStore {
  constructor(private readonly root: string, private readonly publicBase: string) {}
  path(key: string) {
    const p = normalize(join(this.root, key));
    if (!p.startsWith(normalize(this.root))) throw new Error("bad key");
    return p;
  }
  async put(key: string, bytes: Uint8Array) {
    const p = this.path(key);
    mkdirSync(dirname(p), { recursive: true });
    await Bun.write(p, bytes);
  }
  async getUrl(key: string) {
    return `${this.publicBase}/v1/media/${key}`;
  }
  async getUploadUrl(key: string, contentType: string) {
    return { url: `${this.publicBase}/v1/media/${key}`, headers: { "Content-Type": contentType } };
  }
  async get(key: string) {
    const p = this.path(key);
    return existsSync(p) ? new Uint8Array(await Bun.file(p).arrayBuffer()) : null;
  }
}

export function makeMedia(): MediaStore {
  if (config.mediaBucket) return new S3Media(config.mediaBucket, config.awsRegion);
  return new LocalMedia(join(import.meta.dir, "../../.data/media"), process.env.PUBLIC_BASE_URL ?? `http://localhost:${config.port}`);
}
