import type { NextFunction, Request, Response } from "express";

import type { FilesAttachmentField } from "../entities/FilesAttachment";
import * as filesAttachmentService from "../services/filesAttachment.service";

type HttpError = Error & { status?: number };

function getErrorStatus(err: unknown): number {
  if (err && typeof err === "object" && "status" in err) {
    const status = (err as HttpError).status;
    if (typeof status === "number") return status;
  }
  return 500;
}

function sendServiceError(err: unknown, res: Response, next: NextFunction) {
  const status = getErrorStatus(err);
  if (status < 500) {
    return res.status(status).json({ message: (err as Error).message });
  }
  next(err);
}

function filesFromRequest(req: Request) {
  const uploaded = req.files as Record<string, Express.Multer.File[]> | undefined;
  return {
    meal: uploaded?.meal?.[0],
    workout: uploaded?.workout?.[0] ?? uploaded?.worlout?.[0],
    shoppingList: uploaded?.shoppingList?.[0],
  } satisfies Partial<Record<FilesAttachmentField, Express.Multer.File>>;
}

function propertyFromRequest(req: Request) {
  return req.params.property ?? req.query.property;
}

/** GET /api/files-attachments?clientId=... */
export async function listFilesAttachments(req: Request, res: Response, next: NextFunction) {
  try {
    const clientId = typeof req.query.clientId === "string" ? req.query.clientId : undefined;
    const property = typeof req.query.property === "string" ? req.query.property : undefined;
    if (clientId && property) {
      const field = await filesAttachmentService.getFilesAttachmentFieldByClientId(
        clientId,
        property,
      );
      return res.json(field);
    }
    const records = await filesAttachmentService.listFilesAttachments(clientId);
    res.json(records);
  } catch (err) {
    sendServiceError(err, res, next);
  }
}

/** GET /api/files-attachments/client/:clientId */
export async function getByClient(req: Request, res: Response, next: NextFunction) {
  try {
    const property = propertyFromRequest(req);
    if (property) {
      const field = await filesAttachmentService.getFilesAttachmentFieldByClientId(
        req.params.clientId as string,
        property,
      );
      return res.json(field);
    }
    const record = await filesAttachmentService.getFilesAttachmentByClientId(
      req.params.clientId as string,
    );
    if (!record) {
      return res.status(404).json({ message: "Adjuntos no encontrados" });
    }
    res.json(record);
  } catch (err) {
    sendServiceError(err, res, next);
  }
}

/** GET /api/files-attachments/:id */
export async function getById(req: Request, res: Response, next: NextFunction) {
  try {
    const property = propertyFromRequest(req);
    if (property) {
      const field = await filesAttachmentService.getFilesAttachmentFieldById(
        req.params.id as string,
        property,
      );
      return res.json(field);
    }
    const record = await filesAttachmentService.getFilesAttachmentById(req.params.id as string);
    res.json(record);
  } catch (err) {
    sendServiceError(err, res, next);
  }
}

export async function createFilesAttachment(req: Request, res: Response, next: NextFunction) {
  try {
    const record = await filesAttachmentService.createFilesAttachment(
      req.body ?? {},
      filesFromRequest(req),
    );
    res.status(201).json(record);
  } catch (err) {
    sendServiceError(err, res, next);
  }
}

export async function updateFilesAttachment(req: Request, res: Response, next: NextFunction) {
  try {
    const record = await filesAttachmentService.updateFilesAttachment(
      req.params.id as string,
      req.body ?? {},
      filesFromRequest(req),
    );
    res.json(record);
  } catch (err) {
    sendServiceError(err, res, next);
  }
}

export async function deleteFilesAttachmentField(req: Request, res: Response, next: NextFunction) {
  try {
    const record = await filesAttachmentService.deleteFilesAttachmentField(
      req.params.id as string,
      req.params.property,
    );
    res.json(record);
  } catch (err) {
    sendServiceError(err, res, next);
  }
}

export async function deleteFilesAttachment(req: Request, res: Response, next: NextFunction) {
  try {
    await filesAttachmentService.deleteFilesAttachment(req.params.id as string);
    res.status(204).send();
  } catch (err) {
    sendServiceError(err, res, next);
  }
}
