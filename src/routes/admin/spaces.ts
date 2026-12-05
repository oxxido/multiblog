import type { FastifyReply, FastifyRequest, FastifyInstance } from "fastify";
import { z } from "zod";
import {
  archiveSpace,
  createSpace,
  getSpace,
  listSpaces,
  type SpaceDetail,
  unarchiveSpace,
  updateSpace,
} from "../../modules/taxonomy/spaces.js";
import { resolveCoverImage } from "../../modules/media/media.js";
import {
  formErrorMessage,
  isUniqueViolation,
  PICK_MESSAGE,
  REQUIRED_MESSAGE,
  slugField,
  submittedText,
  validUuidOrNull,
} from "./formErrors.js";

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const coverMediaIdField = z.preprocess(
  (value) => (typeof value === "string" && value.trim().length > 0 ? value : null),
  z.uuid(PICK_MESSAGE).nullable(),
);

const spaceFormSchema = z.object({
  slug: slugField,
  subdomain: slugField,
  name: z.string().min(1, REQUIRED_MESSAGE),
  description: z.string().trim().transform((value) => (value.length > 0 ? value : null)),
  accentColor: z
    .string()
    .trim()
    .regex(HEX_COLOR_PATTERN, "color inválido (se espera #rrggbb)")
    .or(z.literal(""))
    .transform((value) => (value.length > 0 ? value : null)),
  coverMediaId: coverMediaIdField,
});

const idParamSchema = z.object({ id: z.uuid() });

const SPACE_FIELD_LABELS = {
  slug: "Slug",
  subdomain: "Subdominio",
  name: "Nombre",
  description: "Descripción",
  accentColor: "Color de acento",
  coverMediaId: "Portada",
};

const DUPLICATE_MESSAGE = "El slug o el subdominio ya están en uso";

function spaceValues(space: SpaceDetail | null): Record<string, string> {
  if (!space) {
    return {};
  }
  return {
    slug: space.slug,
    subdomain: space.subdomain,
    name: space.name,
    description: space.description ?? "",
    accentColor: space.accentColor ?? "",
    coverMediaId: space.coverMediaId ?? "",
  };
}

// Vuelve a mostrar el formulario con lo que se envió y el motivo del rechazo,
// en lugar de una pantalla con el error crudo.
async function renderWithError(
  request: FastifyRequest,
  reply: FastifyReply,
  space: SpaceDetail | null,
  action: string,
  error: string,
): Promise<void> {
  const values = submittedText(request.body);
  const cover = await resolveCoverImage(validUuidOrNull(values.coverMediaId));
  await reply.code(400).view("admin/spaces/form.eta", { space, cover, action, values, error });
}

export default function spaceRoutes(fastify: FastifyInstance): void {
  fastify.get("/", async (_request, reply) => {
    const items = await listSpaces();
    await reply.view("admin/spaces/list.eta", { items });
  });

  fastify.get("/new", async (_request, reply) => {
    await reply.view("admin/spaces/form.eta", { space: null, cover: null, action: "/admin/espacios", values: {}, error: null });
  });

  fastify.post("/", async (request, reply) => {
    const action = "/admin/espacios";
    const parsed = spaceFormSchema.safeParse(request.body);
    if (!parsed.success) {
      return renderWithError(request, reply, null, action, formErrorMessage(parsed.error, SPACE_FIELD_LABELS));
    }

    try {
      const { id } = await createSpace(parsed.data);
      return await reply.redirect(`/admin/espacios/${id}`);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return renderWithError(request, reply, null, action, DUPLICATE_MESSAGE);
      }
      throw error;
    }
  });

  fastify.get<{ Params: { id: string } }>("/:id", async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const space = await getSpace(id);

    if (!space) {
      return reply.code(404).send();
    }

    const cover = await resolveCoverImage(space.coverMediaId);
    await reply.view("admin/spaces/form.eta", {
      space,
      cover,
      action: `/admin/espacios/${id}`,
      values: spaceValues(space),
      error: null,
    });
  });

  fastify.post<{ Params: { id: string } }>("/:id", async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const action = `/admin/espacios/${id}`;
    const parsed = spaceFormSchema.safeParse(request.body);
    if (!parsed.success) {
      const space = await getSpace(id);
      return renderWithError(request, reply, space, action, formErrorMessage(parsed.error, SPACE_FIELD_LABELS));
    }

    try {
      await updateSpace(id, parsed.data);
      return await reply.redirect(action);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const space = await getSpace(id);
        return renderWithError(request, reply, space, action, DUPLICATE_MESSAGE);
      }
      throw error;
    }
  });

  fastify.post<{ Params: { id: string } }>("/:id/archive", async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    await archiveSpace(id);
    return reply.redirect("/admin/espacios");
  });

  fastify.post<{ Params: { id: string } }>("/:id/unarchive", async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    await unarchiveSpace(id);
    return reply.redirect("/admin/espacios");
  });
}
