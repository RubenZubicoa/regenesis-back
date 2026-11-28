import { ObjectId, type Collection, type Filter, type WithId } from "mongodb";

import { database } from "../db/database";
import {
  FILES_ATTACHMENT_COLLECTION,
  type CreateFilesAttachmentInput,
  type FilesAttachment,
  type UpdateFilesAttachmentInput,
} from "../entities/FilesAttachment";

function collection(): Collection<FilesAttachment> {
  return database.collection<FilesAttachment>(FILES_ATTACHMENT_COLLECTION);
}

export async function findAllFilesAttachments(
  filter: Filter<FilesAttachment> = {},
): Promise<WithId<FilesAttachment>[]> {
  return collection().find(filter).toArray();
}

export async function findFilesAttachmentByClientId(
  clientId: string,
): Promise<WithId<FilesAttachment> | null> {
  if (!ObjectId.isValid(clientId)) return null;
  const oid = new ObjectId(clientId);
  return collection().findOne({
    $or: [{ clientId: oid }, { clientId: clientId as unknown as ObjectId }],
  });
}

export async function findFilesAttachmentById(
  id: string,
): Promise<WithId<FilesAttachment> | null> {
  if (!ObjectId.isValid(id)) return null;
  return collection().findOne({ _id: new ObjectId(id) });
}

export async function insertFilesAttachment(
  data: CreateFilesAttachmentInput,
): Promise<WithId<FilesAttachment>> {
  const now = new Date();
  const doc: FilesAttachment = {
    ...data,
    _id: new ObjectId(),
    clientId:
      data.clientId instanceof ObjectId ? data.clientId : new ObjectId(String(data.clientId)),
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
  };
  await collection().insertOne(doc);
  return doc;
}

export async function updateFilesAttachmentById(
  id: string,
  data: UpdateFilesAttachmentInput,
): Promise<WithId<FilesAttachment> | null> {
  if (!ObjectId.isValid(id)) return null;

  const update: UpdateFilesAttachmentInput = { ...data, updatedAt: new Date() };
  if (update.clientId !== undefined && !(update.clientId instanceof ObjectId)) {
    update.clientId = new ObjectId(String(update.clientId));
  }

  const result = await collection().findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: update },
    { returnDocument: "after" },
  );

  return result ?? null;
}

export async function deleteFilesAttachmentById(id: string): Promise<boolean> {
  if (!ObjectId.isValid(id)) return false;
  const result = await collection().deleteOne({ _id: new ObjectId(id) });
  return result.deletedCount === 1;
}
