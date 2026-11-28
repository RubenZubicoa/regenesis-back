import { ObjectId } from "mongodb";

export const FILES_ATTACHMENT_COLLECTION = "FilesAttachment";

export const FILES_ATTACHMENT_FIELDS = ["meal", "workout", "shoppingList"] as const;
export type FilesAttachmentField = (typeof FILES_ATTACHMENT_FIELDS)[number];

export interface FilesAttachment {
  _id: ObjectId;
  clientId: ObjectId;
  /** URL del adjunto de comidas en S3. */
  meal: string;
  /** URL del adjunto de entrenamiento en S3. */
  workout: string;
  /** URL del adjunto de lista de la compra en S3. */
  shoppingList: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CreateFilesAttachmentInput = Omit<FilesAttachment, "_id">;
export type UpdateFilesAttachmentInput = Partial<
  Omit<FilesAttachment, "_id" | "createdAt">
>;
