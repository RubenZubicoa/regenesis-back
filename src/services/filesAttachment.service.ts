import { ObjectId } from "mongodb";

import type {
  CreateFilesAttachmentInput,
  FilesAttachment,
  FilesAttachmentField,
  UpdateFilesAttachmentInput,
} from "../entities/FilesAttachment";
import { FILES_ATTACHMENT_FIELDS } from "../entities/FilesAttachment";
import { deleteFromS3, deleteManyFromS3, replaceS3Object, resolveFileAttachment } from "../libs/s3";
import * as clientRepository from "../repositories/client.repository";
import * as filesAttachmentRepository from "../repositories/filesAttachment.repository";

export type FilesAttachmentFiles = Partial<Record<FilesAttachmentField, Express.Multer.File>>;

function parseObjectId(value: unknown, field: string): ObjectId {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && ObjectId.isValid(value)) {
    return new ObjectId(value);
  }
  throw Object.assign(new Error(`Id de ${field} inválido`), { status: 400 });
}

async function assertClientExists(clientId: ObjectId) {
  const client = await clientRepository.findClientById(clientId.toHexString());
  if (!client) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 400 });
  }
  return client;
}

export function parseFilesAttachmentField(value: unknown): FilesAttachmentField {
  const raw = String(value ?? "").trim();
  const normalized = raw === "worlout" ? "workout" : raw;
  if ((FILES_ATTACHMENT_FIELDS as readonly string[]).includes(normalized)) {
    return normalized as FilesAttachmentField;
  }
  throw Object.assign(
    new Error(`property debe ser uno de: ${FILES_ATTACHMENT_FIELDS.join(", ")}`),
    { status: 400 },
  );
}

function pickField(
  record: FilesAttachment,
  field: FilesAttachmentField,
): Pick<FilesAttachment, FilesAttachmentField> {
  return { [field]: record[field] } as Pick<FilesAttachment, FilesAttachmentField>;
}

async function resolveFieldUrl(
  files: FilesAttachmentFiles | undefined,
  body: Record<string, unknown>,
  field: FilesAttachmentField,
): Promise<string | undefined> {
  const fallback = body[field] ?? (field === "workout" ? body.worlout : undefined);
  return resolveFileAttachment(files?.[field], fallback);
}

/** GET /api/files-attachments?clientId=... */
export async function listFilesAttachments(clientId?: string) {
  if (!clientId) {
    throw Object.assign(new Error("El parámetro clientId es obligatorio"), { status: 400 });
  }
  const record = await getFilesAttachmentByClientId(clientId);
  return record ? [record] : [];
}

export async function getFilesAttachmentByClientId(clientId: string) {
  if (!ObjectId.isValid(clientId)) {
    throw Object.assign(new Error("Id de cliente inválido"), { status: 400 });
  }

  const client = await clientRepository.findClientById(clientId);
  if (!client) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }

  return filesAttachmentRepository.findFilesAttachmentByClientId(clientId);
}

export async function getFilesAttachmentById(id: string) {
  const record = await filesAttachmentRepository.findFilesAttachmentById(id);
  if (!record) {
    throw Object.assign(new Error("Adjuntos no encontrados"), { status: 404 });
  }
  return record;
}

export async function getFilesAttachmentFieldById(id: string, property: unknown) {
  const field = parseFilesAttachmentField(property);
  const record = await getFilesAttachmentById(id);
  const value = record[field];
  if (!value) {
    throw Object.assign(new Error(`No hay archivo para ${field}`), { status: 404 });
  }
  return pickField(record, field);
}

export async function getFilesAttachmentFieldByClientId(clientId: string, property: unknown) {
  const field = parseFilesAttachmentField(property);
  const record = await getFilesAttachmentByClientId(clientId);
  if (!record) {
    throw Object.assign(new Error("Adjuntos no encontrados"), { status: 404 });
  }
  const value = record[field];
  if (!value) {
    throw Object.assign(new Error(`No hay archivo para ${field}`), { status: 404 });
  }
  return pickField(record, field);
}

export async function createFilesAttachment(
  body: Record<string, unknown>,
  files?: FilesAttachmentFiles,
) {
  const clientId = parseObjectId(body.clientId, "cliente");
  await assertClientExists(clientId);

  const existing = await filesAttachmentRepository.findFilesAttachmentByClientId(
    clientId.toHexString(),
  );
  if (existing) {
    throw Object.assign(new Error("El cliente ya tiene archivos adjuntos"), { status: 409 });
  }

  const [meal, workout, shoppingList] = await Promise.all([
    resolveFieldUrl(files, body, "meal"),
    resolveFieldUrl(files, body, "workout"),
    resolveFieldUrl(files, body, "shoppingList"),
  ]);

  if (!meal && !workout && !shoppingList) {
    throw Object.assign(
      new Error("Debes adjuntar al menos un archivo (meal, workout o shoppingList)"),
      { status: 400 },
    );
  }

  const now = new Date();
  const payload: CreateFilesAttachmentInput = {
    clientId,
    meal: meal ?? "",
    workout: workout ?? "",
    shoppingList: shoppingList ?? "",
    createdAt: now,
    updatedAt: now,
  };

  return filesAttachmentRepository.insertFilesAttachment(payload);
}

export async function updateFilesAttachment(
  id: string,
  body: Record<string, unknown>,
  files?: FilesAttachmentFiles,
) {
  const current = await filesAttachmentRepository.findFilesAttachmentById(id);
  if (!current) {
    throw Object.assign(new Error("Adjuntos no encontrados"), { status: 404 });
  }

  const update: UpdateFilesAttachmentInput = {};

  if (body.clientId !== undefined) {
    const clientId = parseObjectId(body.clientId, "cliente");
    await assertClientExists(clientId);
    const existing = await filesAttachmentRepository.findFilesAttachmentByClientId(
      clientId.toHexString(),
    );
    if (existing && existing._id.toHexString() !== id) {
      throw Object.assign(new Error("El cliente ya tiene archivos adjuntos"), { status: 409 });
    }
    update.clientId = clientId;
  }

  const [meal, workout, shoppingList] = await Promise.all([
    resolveFieldUrl(files, body, "meal"),
    resolveFieldUrl(files, body, "workout"),
    resolveFieldUrl(files, body, "shoppingList"),
  ]);

  if (meal !== undefined) update.meal = meal;
  if (workout !== undefined) update.workout = workout;
  if (shoppingList !== undefined) update.shoppingList = shoppingList;

  if (Object.keys(update).length === 0) {
    return current;
  }

  const updated = await filesAttachmentRepository.updateFilesAttachmentById(id, update);
  if (!updated) {
    throw Object.assign(new Error("Adjuntos no encontrados"), { status: 404 });
  }

  await Promise.all([
    meal !== undefined ? replaceS3Object(current.meal, meal) : Promise.resolve(),
    workout !== undefined ? replaceS3Object(current.workout, workout) : Promise.resolve(),
    shoppingList !== undefined
      ? replaceS3Object(current.shoppingList, shoppingList)
      : Promise.resolve(),
  ]);

  return updated;
}

export async function deleteFilesAttachmentField(id: string, property: unknown) {
  const field = parseFilesAttachmentField(property);
  const current = await getFilesAttachmentById(id);

  const updated = await filesAttachmentRepository.updateFilesAttachmentById(id, {
    [field]: "",
  });
  if (!updated) {
    throw Object.assign(new Error("Adjuntos no encontrados"), { status: 404 });
  }
  await deleteFromS3(current[field]);
  return updated;
}

export async function deleteFilesAttachment(id: string) {
  const current = await filesAttachmentRepository.findFilesAttachmentById(id);
  if (!current) {
    throw Object.assign(new Error("Adjuntos no encontrados"), { status: 404 });
  }

  const deleted = await filesAttachmentRepository.deleteFilesAttachmentById(id);
  if (!deleted) {
    throw Object.assign(new Error("Adjuntos no encontrados"), { status: 404 });
  }

  await deleteManyFromS3([current.meal, current.workout, current.shoppingList]);
}
