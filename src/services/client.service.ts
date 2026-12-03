import { ObjectId } from "mongodb";
import fs from "fs";

import type { CreateClientInput, UpdateClientInput } from "../entities/Client";
import { toPublicClient } from "../entities/Client";
import { comparePassword, hashPassword } from "../libs/bcrypt";
import { deleteFromS3, replaceS3Object, uploadImageToS3 } from "../libs/s3";
import { signToken } from "../libs/jwt";
import * as clientRepository from "../repositories/client.repository";
import * as programRepository from "../repositories/program.repository";
import * as renovationHistoryRepository from "../repositories/renovationHistory.repository";
import { getCurrentWeek, getTotalWeeks } from "../utils/programProgress";

const REQUIRED_FIELDS: (keyof CreateClientInput)[] = [
  "name",
  "fullName",
  "email",
  "contraseña",
  "goal",
  "coach",
  "program",
  "startDate",
  "endDate",
];

function isDuplicateEmailError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: number }).code === 11000,
  );
}

function pickPassword(body: Record<string, unknown>): string | undefined {
  const raw = body.contraseña ?? body.password ?? body.contrasena;
  if (typeof raw !== "string") return undefined;
  return raw;
}

function assertCreatePayload(body: Partial<CreateClientInput>): asserts body is CreateClientInput {
  const missing = REQUIRED_FIELDS.filter((field) => {
    const value = field === "contraseña" ? pickPassword(body as Record<string, unknown>) : body[field];
    return value === undefined || value === null || value === "";
  });

  if (missing.length > 0) {
    throw Object.assign(new Error(`Faltan campos obligatorios: ${missing.join(", ")}`), {
      status: 400,
    });
  }
}

function parseProgramId(value: unknown): ObjectId {
  if (value instanceof ObjectId) return value;
  if (typeof value === "string" && ObjectId.isValid(value)) {
    return new ObjectId(value);
  }
  throw Object.assign(new Error("Id de programa inválido"), { status: 400 });
}

async function assertProgramExists(programId: ObjectId) {
  const program = await programRepository.findProgramById(programId.toHexString());
  if (!program) {
    throw Object.assign(new Error("Programa no encontrado"), { status: 400 });
  }
  return program;
}

function parseBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0") return false;
  }
  return fallback;
}

function cleanTempFile(path?: string) {
  if (!path) return;
  fs.unlink(path, () => undefined);
}

/** Sube el fichero a S3 o usa una URL ya enviada en el body. */
async function resolveAvatarUrl(
  file?: Express.Multer.File,
  fallback?: unknown,
): Promise<string | undefined> {
  if (file) {
    try {
      const secureUrl = await uploadImageToS3(file);
      if (!secureUrl) {
        throw Object.assign(new Error("S3 no devolvió una URL"), { status: 502 });
      }
      return secureUrl;
    } catch (err) {
      throw Object.assign(
        new Error(`Error al subir la imagen: ${err instanceof Error ? err.message : err}`),
        { status: 502 },
      );
    } finally {
      cleanTempFile(file.path);
    }
  }

  if (typeof fallback === "string" && fallback.trim()) {
    return fallback.trim();
  }
  return undefined;
}

export async function listClients() {
  const clients = await clientRepository.findAllClients();
  return clients.map(toPublicClient);
}

export async function getClientById(id: string) {
  const client = await clientRepository.findClientById(id);
  if (!client) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }
  return toPublicClient(client);
}

export async function loginClient(email: string, contraseña: string) {
  if (!email?.trim() || !contraseña) {
    throw Object.assign(new Error("Introduce tu correo y contraseña"), { status: 400 });
  }

  const client = await clientRepository.findClientByEmail(email);
  if (!client || !(await comparePassword(contraseña, client.contraseña))) {
    throw Object.assign(new Error("Correo o contraseña incorrectos"), { status: 401 });
  }

  if (client.isActive === false) {
    throw Object.assign(new Error("Tu cuenta está desactivada"), { status: 403 });
  }

  return {
    token: signToken({
      sub: client._id.toHexString(),
      email: client.email,
      role: "client",
    }),
    client: toPublicClient(client),
  };
}

export async function createClient(
  body: Partial<CreateClientInput> & { program?: unknown } & Record<string, unknown>,
  file?: Express.Multer.File,
) {
  assertCreatePayload(body as Partial<CreateClientInput>);

  const email = String(body.email ?? "").trim().toLowerCase();
  const existing = await clientRepository.findClientByEmail(email);
  if (existing) {
    throw Object.assign(new Error("Ya existe un cliente con ese email"), { status: 409 });
  }

  const programId = parseProgramId(body.program);
  await assertProgramExists(programId);

  const avatar = (await resolveAvatarUrl(file, body.avatar)) ?? "";
  const password = pickPassword(body);

  const payload: CreateClientInput = {
    name: body.name!,
    fullName: body.fullName!,
    email,
    ...(typeof body.telefono === "string" && body.telefono.trim()
      ? { telefono: body.telefono.trim() }
      : {}),
    contraseña: await hashPassword(password!),
    goal: body.goal!,
    coach: body.coach!,
    ...(typeof body.plan === "string" && body.plan.trim() ? { plan: body.plan.trim() } : {}),
    program: programId,
    startDate: body.startDate!,
    endDate: body.endDate!,
    week: getCurrentWeek(body.startDate!, body.endDate!),
    totalWeeks: getTotalWeeks(body.startDate!, body.endDate!),
    isActive: parseBoolean(body.isActive, true),
    avatar,
  };

  try {
    const created = await clientRepository.insertClient(payload);
    return toPublicClient(created);
  } catch (err) {
    if (isDuplicateEmailError(err)) {
      throw Object.assign(new Error("Ya existe un cliente con ese email"), { status: 409 });
    }
    throw err;
  }
}

export async function updateClient(
  id: string,
  body: UpdateClientInput & { program?: unknown },
  file?: Express.Multer.File,
) {
  const current = await clientRepository.findClientById(id);
  if (!current) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }

  if (body.email && body.email.trim().toLowerCase() !== current.email) {
    const existing = await clientRepository.findClientByEmail(body.email);
    if (existing) {
      throw Object.assign(new Error("Ya existe un cliente con ese email"), { status: 409 });
    }
  }

  const update: UpdateClientInput = { ...body };
  delete update.avatar;
  delete (update as Record<string, unknown>).password;
  delete (update as Record<string, unknown>).contrasena;
  delete (update as Record<string, unknown>).phase;
  delete (update as Record<string, unknown>).totalPhases;
  const password = pickPassword(body as Record<string, unknown>);
  if (typeof password === "string" && password.length > 0) {
    update.contraseña = await hashPassword(password);
  } else {
    delete update.contraseña;
  }
  if (body.program !== undefined) {
    const programId = parseProgramId(body.program);
    await assertProgramExists(programId);
    update.program = programId;
  }
  if (body.isActive !== undefined) {
    update.isActive = parseBoolean(body.isActive, current.isActive !== false);
  }

  const nextStart = String(update.startDate ?? current.startDate);
  const nextEnd = String(update.endDate ?? current.endDate);
  update.week = getCurrentWeek(nextStart, nextEnd);
  update.totalWeeks = getTotalWeeks(nextStart, nextEnd);

  const avatar = await resolveAvatarUrl(file, body.avatar);
  if (avatar !== undefined) {
    update.avatar = avatar;
  }

  const updated = await clientRepository.updateClientById(id, update);
  if (!updated) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }
  if (avatar !== undefined) {
    await replaceS3Object(current.avatar, avatar);
  }
  return toPublicClient(updated);
}

export async function deleteClient(id: string) {
  const current = await clientRepository.findClientById(id);
  if (!current) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }
  const deleted = await clientRepository.deleteClientById(id);
  if (!deleted) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }
  await deleteFromS3(current.avatar);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function assertIsoDate(value: unknown, field: string): string {
  const date = String(value ?? "").trim();
  if (!ISO_DATE.test(date) || Number.isNaN(new Date(`${date}T00:00:00`).getTime())) {
    throw Object.assign(new Error(`${field} debe ser una fecha ISO (YYYY-MM-DD)`), {
      status: 400,
    });
  }
  return date;
}

function nowIso(): string {
  return new Date().toISOString();
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && String(value).trim() !== "";
}

/** Renueva el plan del cliente y guarda un registro en RenovationHistory. */
export async function renewClientPlan(
  id: string,
  body: Record<string, unknown>,
) {
  const current = await clientRepository.findClientById(id);
  if (!current) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }

  const update: UpdateClientInput = {};

  if (hasValue(body.startDate)) {
    update.startDate = assertIsoDate(body.startDate, "startDate");
  }
  if (hasValue(body.endDate)) {
    update.endDate = assertIsoDate(body.endDate, "endDate");
  }
  if (hasValue(body.plan)) {
    update.plan = String(body.plan).trim();
  }
  if (hasValue(body.program)) {
    const programId = parseProgramId(body.program);
    await assertProgramExists(programId);
    update.program = programId;
  }

  if (Object.keys(update).length === 0) {
    throw Object.assign(
      new Error("Debes indicar al menos un campo para renovar el plan (startDate, endDate, plan o program)"),
      { status: 400 },
    );
  }

  const startDate = update.startDate ?? current.startDate;
  const endDate = update.endDate ?? current.endDate;

  if (new Date(`${endDate}T00:00:00`) < new Date(`${startDate}T00:00:00`)) {
    throw Object.assign(new Error("endDate no puede ser anterior a startDate"), {
      status: 400,
    });
  }

  update.totalWeeks = getTotalWeeks(startDate, endDate);
  update.week = getCurrentWeek(startDate, endDate);

  const updated = await clientRepository.updateClientById(id, update);
  if (!updated) {
    throw Object.assign(new Error("Cliente no encontrado"), { status: 404 });
  }

  const timestamp = nowIso();
  const renovation = await renovationHistoryRepository.insertRenovationHistory({
    clientId: updated._id.toHexString(),
    startDate,
    endDate,
    totalWeeks: update.totalWeeks,
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  return {
    client: toPublicClient(updated),
    renovation,
  };
}

const LEGACY_PROGRAM_NAMES: Record<number, string> = {
  1: "Nutrición",
  2: "Entrenamiento",
  3: "Nutrición + Entrenamiento",
};

/** Si un cliente aún tiene `program` numérico (legado), lo sustituye por el ObjectId real. */
export async function migrateClientProgramRefs() {
  const clients = await clientRepository.findAllClients();

  for (const client of clients) {
    const rawProgram = client.program as unknown;
    if (rawProgram instanceof ObjectId) continue;
    if (typeof rawProgram === "string" && ObjectId.isValid(rawProgram)) {
      await clientRepository.updateClientById(client._id.toHexString(), {
        program: new ObjectId(rawProgram),
      });
      continue;
    }

    if (typeof rawProgram === "number") {
      const name = LEGACY_PROGRAM_NAMES[rawProgram];
      if (!name) continue;
      const program = await programRepository.findProgramByName(name);
      if (!program) continue;
      await clientRepository.updateClientById(client._id.toHexString(), {
        program: program._id,
      });
      console.log(`Cliente ${client.email}: program migrado a ${program._id.toHexString()}`);
    }
  }
}

/** Inserta un cliente de demo si la colección está vacía. */
export async function seedDemoClientIfEmpty() {
  const clients = await clientRepository.findAllClients();
  if (clients.length > 0) return;

  const program =
    (await programRepository.findProgramByName("Nutrición + Entrenamiento")) ??
    (await programRepository.findAllPrograms())[0];

  if (!program) {
    console.warn("No hay programas para asignar al cliente demo");
    return;
  }

  await createClient({
    name: "Rubén",
    fullName: "Rubén Zubicoa",
    email: "ruben.zubicoa@email.com",
    telefono: "+34 612 345 678",
    contraseña: "regenesis123",
    goal: "Recomposición corporal",
    coach: "Onatz Health Coach",
    plan: "Método Regenesis",
    program: program._id,
    startDate: "2026-06-11",
    endDate: "2026-09-03",
    week: 6,
    totalWeeks: 12,
    isActive: true,
    avatar:
      "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=200&h=200&fit=crop&crop=face",
  });

  console.log("Cliente demo creado (ruben.zubicoa@email.com / regenesis123)");
}
