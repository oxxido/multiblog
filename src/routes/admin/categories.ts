import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  type CategoryDetail,
  createCategory,
  deleteCategory,
  getCategory,
  listCategories,
  updateCategory,
} from "../../modules/taxonomy/categories.js";
import { listActiveSpaceOptions } from "../../modules/taxonomy/spaces.js";
import { formErrorMessage, isUniqueViolation, PICK_MESSAGE, REQUIRED_MESSAGE, slugField, submittedText } from "./formErrors.js";

const categoryFormSchema = z.object({
  slug: slugField,
  name: z.string().min(1, REQUIRED_MESSAGE),
  description: z.string().trim().transform((value) => (value.length > 0 ? value : null)),
});

const newCategoryFormSchema = categoryFormSchema.extend({ spaceId: z.uuid(PICK_MESSAGE) });

const idParamSchema = z.object({ id: z.uuid() });

const CATEGORY_FIELD_LABELS = { spaceId: "Espacio", slug: "Slug", name: "Nombre", description: "Descripción" };

const DUPLICATE_MESSAGE = "Ya existe una categoría con ese slug en ese espacio";

function categoryValues(category: CategoryDetail): Record<string, string> {
  return { slug: category.slug, name: category.name, description: category.description ?? "" };
}

// Vuelve a mostrar el formulario con lo que se envió y el motivo del rechazo,
// en lugar de una pantalla con el error crudo.
async function renderWithError(
  request: FastifyRequest,
  reply: FastifyReply,
  category: CategoryDetail | null,
  action: string,
  error: string,
): Promise<void> {
  const spaceOptions = category ? null : await listActiveSpaceOptions();
  await reply
    .code(400)
    .view("admin/categories/form.eta", { category, spaceOptions, action, values: submittedText(request.body), error });
}

export default function categoryRoutes(fastify: FastifyInstance): void {
  fastify.get("/", async (_request, reply) => {
    const items = await listCategories();
    await reply.view("admin/categories/list.eta", { items });
  });

  fastify.get("/new", async (_request, reply) => {
    const spaceOptions = await listActiveSpaceOptions();
    await reply.view("admin/categories/form.eta", {
      category: null,
      spaceOptions,
      action: "/admin/categorias",
      values: {},
      error: null,
    });
  });

  fastify.post("/", async (request, reply) => {
    const action = "/admin/categorias";
    const parsed = newCategoryFormSchema.safeParse(request.body);
    if (!parsed.success) {
      return renderWithError(request, reply, null, action, formErrorMessage(parsed.error, CATEGORY_FIELD_LABELS));
    }

    const { spaceId, ...input } = parsed.data;

    try {
      await createCategory(spaceId, input);
      return await reply.redirect("/admin/categorias");
    } catch (error) {
      if (isUniqueViolation(error)) {
        return renderWithError(request, reply, null, action, DUPLICATE_MESSAGE);
      }
      throw error;
    }
  });

  fastify.get<{ Params: { id: string } }>("/:id", async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const category = await getCategory(id);

    if (!category) {
      return reply.code(404).send();
    }

    await reply.view("admin/categories/form.eta", {
      category,
      spaceOptions: null,
      action: `/admin/categorias/${id}`,
      values: categoryValues(category),
      error: null,
    });
  });

  fastify.post<{ Params: { id: string } }>("/:id", async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const action = `/admin/categorias/${id}`;
    const parsed = categoryFormSchema.safeParse(request.body);
    if (!parsed.success) {
      const category = await getCategory(id);
      return renderWithError(request, reply, category, action, formErrorMessage(parsed.error, CATEGORY_FIELD_LABELS));
    }

    try {
      await updateCategory(id, parsed.data);
      return await reply.redirect(action);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const category = await getCategory(id);
        return renderWithError(request, reply, category, action, DUPLICATE_MESSAGE);
      }
      throw error;
    }
  });

  fastify.post<{ Params: { id: string } }>("/:id/delete", async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    await deleteCategory(id);
    return reply.redirect("/admin/categorias");
  });
}
