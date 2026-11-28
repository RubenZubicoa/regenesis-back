import fs from "fs";

import {
  DEFAULT_PROGRESS_IMAGE_POSE,
  PROGRESS_IMAGE_POSES,
  type ProgressImage,
  type ProgressImagePose,
} from "../entities/ProgressImage";
import { deleteFromS3, replaceS3Object, signS3Url, uploadProgressPhotoToS3 } from "../libs/s3";
import * as clientRepository from "../repositories/client.repository";
import * as progressImageRepository from "../repositories/progressImage.repository";

function parseCreatedAt(value: unknown, fallback: Date): Date {
  if (value === undefined || value === null || String(value).trim() === "") {
    return fallback;
  }

  const raw = String(value).trim();
  const day = raw.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw Object.assign(new Error("createdAt debe ser una fecha válida (YYYY-MM-DD)"), {
      status: 400,
    });
  }

  const date = new Date(`${day}T12:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw Object.assign(new Error("createdAt debe ser una fecha válida (YYYY-MM-DD)"), {
      status: 400,
    });
  }
  return date;
}

function parsePose(value: unknown): ProgressImagePose {
  if (value === undefined || value === null || String(value).trim() === "") {
    return DEFAULT_PROGRESS_IMAGE_POSE;
  }

  const pose = String(value).trim();
  if ((PROGRESS_IMAGE_POSES as readonly string[]).includes(pose)) {
    return pose as ProgressImagePose;
  }

  throw Object.assign(
    new Error(`pose debe ser uno de: ${PROGRESS_IMAGE_POSES.join(", ")}`),
    { status: 400 },
  );
}

function withDefaultPose<T extends ProgressImage>(image: T): T {
  return {
    ...image,
    pose: image.pose ?? DEFAULT_PROGRESS_IMAGE_POSE,
  };
}

async function withSignedImage<T extends ProgressImage>(image: T): Promise<T> {
  const withPose = withDefaultPose(image);
  return {
    ...withPose,
    image: withPose.image ? await signS3Url(withPose.image) : withPose.image,
  };
}

async function assertClientExists(clientId: string) {
  const client = await clientRepository.findClientById(clientId);
  if (!client) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }
  return client;
}

/** Elimina el archivo temporal de disco en segundo plano (no bloquea). */
function cleanTempFile(path?: string) {
  if (!path) return;
  fs.unlink(path, () => undefined);
}

/** Lista todas las imágenes de progreso de un cliente. */
export async function listImagesByClient(clientId: string) {
  if (!clientId?.trim()) {
    throw Object.assign(new Error("clientId es obligatorio"), { status: 400 });
  }
  await assertClientExists(clientId);
  const images = await progressImageRepository.findImagesByClient(clientId);
  return Promise.all(images.map(withSignedImage));
}

export async function getImageById(id: string) {
  const image = await progressImageRepository.findImageById(id);
  if (!image) {
    throw Object.assign(new Error("Imagen no encontrada"), { status: 404 });
  }
  return withSignedImage(image);
}

/**
 * Sube una imagen a S3 y guarda la URL en la base de datos.
 * Requiere que el middleware de multer haya procesado el fichero antes.
 */
export async function uploadProgressImage(
  clientId: string,
  file: Express.Multer.File,
  poseInput?: unknown,
  createdAtInput?: unknown,
) {
  if (!clientId?.trim()) {
    cleanTempFile(file?.path);
    throw Object.assign(new Error("clientId es obligatorio"), { status: 400 });
  }

  await assertClientExists(clientId);

  const secureUrl = await uploadProgressPhotoToS3(file).catch((err: unknown) => {
    cleanTempFile(file?.path);
    throw Object.assign(
      new Error(`Error al subir la imagen: ${err instanceof Error ? err.message : err}`),
      { status: 502 },
    );
  });

  cleanTempFile(file?.path);

  if (!secureUrl) {
    throw Object.assign(new Error("S3 no devolvió una URL"), { status: 502 });
  }

  const now = new Date();
  const takenAt = parseCreatedAt(createdAtInput, now);
  const created = await progressImageRepository.insertImage({
    clientId,
    image: secureUrl,
    pose: parsePose(poseInput),
    date: takenAt.toISOString().slice(0, 10),
    createdAt: takenAt,
    updatedAt: now,
  });
  return withSignedImage(created);
}

export async function updateProgressImage(
  id: string,
  input: { pose?: unknown; file?: Express.Multer.File; createdAt?: unknown },
) {
  const current = await progressImageRepository.findImageById(id);
  if (!current) {
    throw Object.assign(new Error("Imagen no encontrada"), { status: 404 });
  }
  const hasPose = input.pose != null && String(input.pose).trim() !== "";
  const hasDate = input.createdAt != null && String(input.createdAt).trim() !== "";
  if (!input.file && !hasPose && !hasDate) {
    return withSignedImage(current);
  }

  const patch: {
    image?: string;
    pose?: ProgressImagePose;
    date?: string;
    createdAt?: Date;
    updatedAt: Date;
  } = { updatedAt: new Date() };

  if (hasPose) {
    patch.pose = parsePose(input.pose);
  }

  if (hasDate) {
    const takenAt = parseCreatedAt(input.createdAt, current.createdAt);
    patch.createdAt = takenAt;
    patch.date = takenAt.toISOString().slice(0, 10);
  }

  if (input.file) {
    const secureUrl = await uploadProgressPhotoToS3(input.file).catch((err: unknown) => {
      cleanTempFile(input.file?.path);
      throw Object.assign(
        new Error(`Error al subir la imagen: ${err instanceof Error ? err.message : err}`),
        { status: 502 },
      );
    });
    cleanTempFile(input.file.path);
    if (!secureUrl) {
      throw Object.assign(new Error("S3 no devolvió una URL"), { status: 502 });
    }
    patch.image = secureUrl;
  }

  const updated = await progressImageRepository.updateImageById(id, patch);
  if (!updated) {
    throw Object.assign(new Error("Imagen no encontrada"), { status: 404 });
  }
  if (patch.image) {
    await replaceS3Object(current.image, patch.image);
  }
  return withSignedImage(updated);
}

export async function deleteProgressImage(id: string) {
  const current = await progressImageRepository.findImageById(id);
  if (!current) {
    throw Object.assign(new Error("Imagen no encontrada"), { status: 404 });
  }
  const deleted = await progressImageRepository.deleteImageById(id);
  if (!deleted) {
    throw Object.assign(new Error("Imagen no encontrada"), { status: 404 });
  }
  await deleteFromS3(current.image);
}
