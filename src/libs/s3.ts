import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import fs from "fs";
import https from "https";
import path from "path";

import { compressImageFile } from "./imageCompressor";

export type S3FolderKind = "photos" | "files" | "progress";

function getS3Config() {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID || process.env.AWS_CLAVE_ACCESS_KEY;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY || process.env.AWS_CLAVE_SECRET_KEY;
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
  const bucket =
    process.env.AWS_BUCKET_NAME || process.env.AWS_S3_BUCKET || process.env.AWS_BUCKET;

  if (!accessKeyId || !secretAccessKey || !region || !bucket) {
    throw new Error(
      "Faltan variables de entorno de AWS S3 (AWS_CLAVE_ACCESS_KEY, AWS_CLAVE_SECRET_KEY, AWS_DEFAULT_REGION, AWS_BUCKET_NAME)",
    );
  }

  return {
    accessKeyId: accessKeyId.trim(),
    secretAccessKey: secretAccessKey.trim(),
    region: region.trim(),
    bucket: bucket.trim(),
  };
}

function getFolder(kind: S3FolderKind): string {
  const envName =
    kind === "photos"
      ? "AWS_BUCKET_PHOTOS_FOLDER"
      : kind === "progress"
        ? "AWS_BUCKET_PROGRESS_FOLDER"
        : "AWS_BUCKET_FILES_FOLDER";
  const folder = process.env[envName];

  if (!folder?.trim()) {
    throw new Error(`Falta ${envName}`);
  }

  return folder.trim().replace(/^\/+|\/+$/g, "");
}

function allowInsecureTls() {
  const value = process.env.AWS_S3_ALLOW_INSECURE_TLS ?? "";
  return value === "true" || value === "1";
}

function createS3Client() {
  const { accessKeyId, secretAccessKey, region } = getS3Config();
  return new S3Client({
    region,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    ...(allowInsecureTls()
      ? {
          requestHandler: new NodeHttpHandler({
            httpsAgent: new https.Agent({ rejectUnauthorized: false }),
          }),
        }
      : {}),
  });
}

function publicUrl(bucket: string, region: string, key: string) {
  const encodedKey = encodeURIComponent(key).replace(/%2F/g, "/");
  return `https://${bucket}.s3.${region}.amazonaws.com/${encodedKey}`;
}

function s3FileName(file: Express.Multer.File): string {
  const original = path.basename(file.originalname || file.filename || "archivo");
  const parsed = path.parse(original);
  const compressedExt = path.extname(file.filename || "");
  const ext = compressedExt || parsed.ext;
  const name =
    (parsed.name || "archivo")
      .replace(/[\u0000-\u001f<>:"|?*\\/]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 150) || "archivo";
  const normalizedExt = ext ? (ext.startsWith(".") ? ext : `.${ext}`) : "";
  return `${name}${normalizedExt}`;
}

function extractS3Key(url: string, bucket: string, region: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const pathname = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    const virtualHosts = [
      `${bucket}.s3.${region}.amazonaws.com`.toLowerCase(),
      `${bucket}.s3.amazonaws.com`.toLowerCase(),
    ];
    if (virtualHosts.includes(host)) return pathname || null;
    if (host === `s3.${region}.amazonaws.com`.toLowerCase() && pathname.startsWith(`${bucket}/`)) {
      return pathname.slice(bucket.length + 1) || null;
    }
    return null;
  } catch {
    return null;
  }
}

function isCloudinaryUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "cloudinary.com" || host.endsWith(".cloudinary.com");
  } catch {
    return url.toLowerCase().includes("cloudinary.com");
  }
}

/** Borra un objeto de este bucket. Si es Cloudinary, avisa y no interrumpe el borrado. */
export async function deleteFromS3(url?: string | null): Promise<void> {
  if (!url?.trim()) return;
  const trimmed = url.trim();

  if (isCloudinaryUrl(trimmed)) {
    console.warn(
      `[S3] El archivo está en Cloudinary y no se puede borrar en AWS. Se continúa con el borrado en base de datos: ${trimmed}`,
    );
    return;
  }

  const { bucket, region } = getS3Config();
  const key = extractS3Key(trimmed, bucket, region);
  if (!key) return;

  await createS3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export async function deleteManyFromS3(urls: Array<string | null | undefined>): Promise<void> {
  const unique = [...new Set(urls.map((url) => url?.trim()).filter(Boolean))] as string[];
  await Promise.all(unique.map((url) => deleteFromS3(url)));
}

/** Si la URL anterior es de S3 y ha cambiado, la elimina. */
export async function replaceS3Object(
  previous?: string | null,
  next?: string | null,
): Promise<void> {
  if (!previous?.trim() || previous.trim() === (next ?? "").trim()) return;
  await deleteFromS3(previous);
}

/** Firma una URL de S3 privada (fotos de progreso). En Mongo se guarda la URL sin firmar. */
export async function signS3Url(url?: string | null, expiresIn = 60 * 60 * 24 * 6): Promise<string> {
  if (!url?.trim()) return "";
  const { bucket, region } = getS3Config();
  const key = extractS3Key(url.trim(), bucket, region);
  if (!key) return url;

  return getSignedUrl(
    createS3Client(),
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn },
  );
}

/** Sube un fichero de multer a S3 y devuelve la URL permanente del objeto. */
export async function uploadToS3(file: Express.Multer.File, kind: S3FolderKind) {
  const prepared = kind === "files" ? file : await compressImageFile(file);
  const { bucket, region } = getS3Config();
  const folder = getFolder(kind);
  const objectName = s3FileName(prepared);
  const key = `${folder}/${objectName}`;
  const body = fs.createReadStream(prepared.path);

  await createS3Client().send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: prepared.mimetype,
      ContentDisposition: `inline; filename="${objectName.replace(/"/g, "")}"`,
    }),
  );

  return publicUrl(bucket, region, key);
}

export async function uploadProgressPhotoToS3(file: Express.Multer.File) {
  return uploadToS3(file, "progress");
}

export async function uploadImageToS3(file: Express.Multer.File) {
  return uploadToS3(file, "photos");
}

export async function uploadGeneralFileToS3(file: Express.Multer.File) {
  return uploadToS3(file, "files");
}

/** Sube el adjunto a S3 o usa una URL ya enviada en el body. */
export async function resolveFileAttachment(
  file?: Express.Multer.File,
  fallback?: unknown,
): Promise<string | undefined> {
  if (file) {
    try {
      const url = await uploadGeneralFileToS3(file);
      if (!url) {
        throw Object.assign(new Error("S3 no devolvió una URL"), { status: 502 });
      }
      return url;
    } catch (err) {
      throw Object.assign(
        new Error(`Error al subir el archivo: ${err instanceof Error ? err.message : err}`),
        { status: 502 },
      );
    } finally {
      if (file.path) fs.unlink(file.path, () => undefined);
    }
  }

  if (typeof fallback === "string") {
    return fallback.trim();
  }
  return undefined;
}
