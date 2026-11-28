import { Router } from "express";

import * as filesAttachmentController from "../controllers/filesAttachment.controller";
import { uploadFilesAttachment } from "../middlewares/upload.middleware";

const filesAttachmentRoutes = Router();

filesAttachmentRoutes.get("/", filesAttachmentController.listFilesAttachments);
filesAttachmentRoutes.get(
  "/client/:clientId/:property",
  filesAttachmentController.getByClient,
);
filesAttachmentRoutes.get("/client/:clientId", filesAttachmentController.getByClient);
filesAttachmentRoutes.get("/:id/:property", filesAttachmentController.getById);
filesAttachmentRoutes.get("/:id", filesAttachmentController.getById);
filesAttachmentRoutes.post(
  "/",
  uploadFilesAttachment,
  filesAttachmentController.createFilesAttachment,
);
filesAttachmentRoutes.put(
  "/:id",
  uploadFilesAttachment,
  filesAttachmentController.updateFilesAttachment,
);
filesAttachmentRoutes.delete(
  "/:id/:property",
  filesAttachmentController.deleteFilesAttachmentField,
);
filesAttachmentRoutes.delete("/:id", filesAttachmentController.deleteFilesAttachment);

export default filesAttachmentRoutes;
