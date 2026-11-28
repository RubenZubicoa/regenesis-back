import fs from "fs";
import path from "path";
import multer from "multer";

const UPLOAD_DIR = '/tmp';

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    const name = `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
    cb(null, name);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (_req, file, cb) => {
    const allowed =
      file.mimetype.startsWith("image/") || file.mimetype === "application/octet-stream";
    if (allowed) {
      cb(null, true);
    } else {
      cb(new Error("Solo se permiten imágenes"));
    }
  },
});

/** Adjuntos genéricos (PDF, docs, imágenes…) para `fileAttachment`. */
export const uploadAttachment = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
});

export default upload;
