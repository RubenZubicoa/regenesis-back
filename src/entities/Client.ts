import { ObjectId } from "mongodb";

import { getCurrentWeek, getTotalWeeks } from "../utils/programProgress";

export const CLIENT_COLLECTION = "Client";

export interface Client {
  _id: ObjectId;
  name: string;
  fullName: string;
  email: string;
  telefono?: string;
  contraseña: string;
  goal: string;
  coach: string;
  plan?: string;
  /** Referencia al `_id` del programa en la colección Program. */
  program: ObjectId;
  startDate: string;
  endDate: string;
  week: number;
  totalWeeks: number;
  /** Si el cliente puede usar la app. */
  isActive: boolean;
  avatar: string;
}

/** Datos para crear un cliente (sin `_id`). */
export type CreateClientInput = Omit<Client, "_id">;

/** Datos parciales para actualizar un cliente. */
export type UpdateClientInput = Partial<CreateClientInput>;

/** Cliente sin contraseña, para respuestas de la API. */
export type ClientPublic = Omit<Client, "contraseña">;

/** Serializa el cliente ocultando la contraseña y calculando semana actual. */
export function toPublicClient(client: Client): ClientPublic {
  const { contraseña: _password, ...rest } = client;
  const publicClient: ClientPublic = {
    ...rest,
    isActive: rest.isActive !== false,
  };
  const hasDates = Boolean(publicClient.startDate && publicClient.endDate);
  if (!hasDates) return publicClient;

  return {
    ...publicClient,
    totalWeeks: getTotalWeeks(publicClient.startDate, publicClient.endDate),
    week: getCurrentWeek(publicClient.startDate, publicClient.endDate),
  };
}
