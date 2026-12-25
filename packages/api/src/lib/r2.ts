import { AwsClient } from "aws4fetch";
import { ApiError } from "./errors";

/**
 * Private object storage for guest ID scans. Objects are never public: the
 * browser uploads with a short-lived presigned PUT and views with a
 * presigned GET issued only after the API's permission check.
 */
export type ObjectStorage = {
  presignPut: (key: string, contentType: string, expiresIn: number) => Promise<string>;
  presignGet: (key: string, expiresIn: number) => Promise<string>;
  /** Size in bytes and content type, or null when the object is missing. */
  head: (key: string) => Promise<{ size: number; contentType: string | null } | null>;
  /** Server-side upload (Resovia AI stores the receipt photo it read). */
  put?: (key: string, body: Uint8Array, contentType: string) => Promise<void>;
};

export const UPLOAD_URL_TTL_SECONDS = 300;
export const VIEW_URL_TTL_SECONDS = 300;

const createR2Storage = (env: {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}): ObjectStorage => {
  const client = new AwsClient({
    accessKeyId: env.accessKeyId,
    secretAccessKey: env.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  const urlFor = (key: string) =>
    `https://${env.accountId}.r2.cloudflarestorage.com/${env.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;

  const presign = async (
    method: "GET" | "PUT",
    key: string,
    expiresIn: number,
    contentType?: string,
  ) => {
    const url = new URL(urlFor(key));
    url.searchParams.set("X-Amz-Expires", String(expiresIn));
    const signed = await client.sign(
      new Request(url, { method, headers: contentType ? { "content-type": contentType } : {} }),
      { aws: { signQuery: true } },
    );
    return signed.url;
  };

  return {
    presignPut: (key, contentType, expiresIn) => presign("PUT", key, expiresIn, contentType),
    presignGet: (key, expiresIn) => presign("GET", key, expiresIn),
    put: async (key, body, contentType) => {
      const res = await client.fetch(urlFor(key), {
        method: "PUT",
        headers: { "content-type": contentType },
        body: Buffer.from(body),
      });
      if (!res.ok) throw new Error(`R2 PUT failed with ${res.status}`);
    },
    head: async (key) => {
      const res = await client.fetch(urlFor(key), { method: "HEAD" });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`R2 HEAD failed with ${res.status}`);
      return {
        size: Number(res.headers.get("content-length") ?? 0),
        contentType: res.headers.get("content-type"),
      };
    },
  };
};

let override: ObjectStorage | null = null;

/** Tests swap in an in-memory store. */
export const setObjectStorage = (storage: ObjectStorage | null) => {
  override = storage;
};

/** True when R2 keys are set (or a test store is in place). */
export const storageConfigured = () =>
  Boolean(
    override ||
    (process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_PRIVATE_BUCKET),
  );

export const getObjectStorage = (): ObjectStorage => {
  if (override) return override;
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PRIVATE_BUCKET } = process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_PRIVATE_BUCKET) {
    throw new ApiError(503, "storage_not_configured", "Document storage is not set up yet.");
  }
  return createR2Storage({
    accountId: R2_ACCOUNT_ID,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
    bucket: R2_PRIVATE_BUCKET,
  });
};
