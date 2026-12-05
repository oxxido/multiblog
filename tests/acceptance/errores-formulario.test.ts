import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BASE_DOMAIN ??= "localhost";
process.env.DATABASE_URL ??= "postgres://multiblog:dev@localhost:5433/multiblog";
process.env.OPENROUTER_API_KEY ??= "sk-test-not-a-real-key";

const { buildApp } = await import("../../src/app.js");
const { db, closeDb } = await import("../../src/db/client.js");
const { deleteSpacesByPrefix } = await import("../helpers/cleanup.js");
const { users } = await import("../../src/db/schema.js");
const { hashPassword } = await import("../../src/modules/auth/password.js");

after(async () => {
  await deleteSpacesByPrefix(db, "espacio-errores-");
  await closeDb();
});

const ADMIN_EMAIL = "errores-formulario@example.com";
const ADMIN_PASSWORD = "errores-formulario-password";

function form(fields: Record<string, string>, cookie: string): { headers: Record<string, string>; payload: string } {
  return {
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
    payload: new URLSearchParams(fields).toString(),
  };
}

type App = Awaited<ReturnType<typeof buildApp>>;

async function login(app: App): Promise<string> {
  const passwordHash = hashPassword(ADMIN_PASSWORD);
  await db.insert(users).values({ email: ADMIN_EMAIL, passwordHash }).onConflictDoUpdate({ target: users.email, set: { passwordHash } });
  const response = await app.inject({
    method: "POST",
    url: "/admin/login",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: new URLSearchParams({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).toString(),
  });
  assert.equal(response.statusCode, 302);
  const sessionCookie = response.cookies.find((cookie) => cookie.name === "session");
  assert.ok(sessionCookie);
  return `session=${sessionCookie.value}`;
}

async function createSpace(app: App, cookie: string): Promise<{ spaceId: string; spaceSlug: string }> {
  const spaceSlug = `espacio-errores-${randomUUID().slice(0, 8)}`;
  const response = await app.inject({
    method: "POST",
    url: "/admin/espacios",
    ...form({ slug: spaceSlug, subdomain: spaceSlug, name: "Espacio errores", description: "", accentColor: "" }, cookie),
  });
  const spaceId = response.headers.location?.toString().split("/").pop();
  assert.ok(spaceId);
  return { spaceId, spaceSlug };
}

function assertErrorBanner(body: string, pattern: RegExp): void {
  assert.match(body, /class="banner banner-error"/);
  assert.match(body, pattern);
  assert.doesNotMatch(body, /"code":|"origin":|invalid_format/);
}

test("un slug con mayúsculas al crear un post vuelve al formulario con el aviso y lo escrito", async () => {
  const app = await buildApp();
  const cookie = await login(app);
  const { spaceId } = await createSpace(app, cookie);

  const response = await app.inject({
    method: "POST",
    url: "/admin/posts",
    ...form({ spaceId, slug: "IA", title: "Sobre la IA", excerpt: "Un extracto" }, cookie),
  });
  assert.equal(response.statusCode, 400);
  assert.match(response.headers["content-type"]?.toString() ?? "", /text\/html/);
  assertErrorBanner(response.body, /Slug: sólo admite minúsculas/);
  assert.match(response.body, /name="slug"[^>]*value="IA"/);
  assert.match(response.body, /name="title"[^>]*value="Sobre la IA"/);
  assert.match(response.body, />Un extracto<\/textarea>/);
  assert.match(response.body, new RegExp(`value="${spaceId}" selected`));

  await app.close();
});

test("un slug repetido al crear un post se avisa en el formulario, no como error del servidor", async () => {
  const app = await buildApp();
  const cookie = await login(app);
  const { spaceId } = await createSpace(app, cookie);

  const fields = { spaceId, slug: "repetido", title: "Uno", excerpt: "" };
  const first = await app.inject({ method: "POST", url: "/admin/posts", ...form(fields, cookie) });
  assert.equal(first.statusCode, 302);

  const second = await app.inject({ method: "POST", url: "/admin/posts", ...form({ ...fields, title: "Dos" }, cookie) });
  assert.equal(second.statusCode, 400);
  assertErrorBanner(second.body, /Slug: ya lo usa/);

  await app.close();
});

test("el editor recibe el motivo del rechazo en texto legible para su recuadro rojo", async () => {
  const app = await buildApp();
  const cookie = await login(app);
  const { spaceId } = await createSpace(app, cookie);

  const created = await app.inject({ method: "POST", url: "/admin/posts", ...form({ spaceId, slug: "otro", title: "Otro", excerpt: "" }, cookie) });
  const postId = created.headers.location?.toString().split("/").pop();
  assert.ok(postId);
  await app.inject({ method: "POST", url: "/admin/posts", ...form({ spaceId, slug: "ocupado", title: "Ocupado", excerpt: "" }, cookie) });

  const base = { spaceId, title: "Otro", excerpt: "", bodyMd: "Hola", tags: "", coverMediaId: "" };

  const invalid = await app.inject({ method: "POST", url: `/admin/posts/${postId}`, ...form({ ...base, slug: "IA" }, cookie) });
  assert.equal(invalid.statusCode, 400);
  assert.match(invalid.body, /^Slug: sólo admite minúsculas/);
  assert.doesNotMatch(invalid.body, /[{[]/);

  const duplicate = await app.inject({ method: "POST", url: `/admin/posts/${postId}`, ...form({ ...base, slug: "ocupado" }, cookie) });
  assert.equal(duplicate.statusCode, 400);
  assert.match(duplicate.body, /^Slug: ya lo usa/);

  await app.close();
});

test("programar con una fecha pasada vuelve al editor con el aviso", async () => {
  const app = await buildApp();
  const cookie = await login(app);
  const { spaceId } = await createSpace(app, cookie);

  const created = await app.inject({ method: "POST", url: "/admin/posts", ...form({ spaceId, slug: "programado", title: "Programado", excerpt: "" }, cookie) });
  const postId = created.headers.location?.toString().split("/").pop();
  assert.ok(postId);

  const response = await app.inject({ method: "POST", url: `/admin/posts/${postId}/schedule`, ...form({ publishAt: "2000-01-01T10:00" }, cookie) });
  assert.equal(response.statusCode, 302);
  const location = response.headers.location?.toString() ?? "";
  assert.match(location, new RegExp(`^/admin/posts/${postId}\\?error=`));

  const editor = await app.inject({ method: "GET", url: location, headers: { cookie } });
  assert.equal(editor.statusCode, 200);
  assertErrorBanner(editor.body, /La fecha de programación debe ser futura/);

  await app.close();
});

test("espacios y categorías con un slug inválido vuelven al formulario con el aviso y lo escrito", async () => {
  const app = await buildApp();
  const cookie = await login(app);
  const { spaceId, spaceSlug } = await createSpace(app, cookie);

  const space = await app.inject({
    method: "POST",
    url: `/admin/espacios/${spaceId}`,
    ...form({ slug: "Con Espacios", subdomain: spaceSlug, name: "Nombre nuevo", description: "", accentColor: "#a1b2c3" }, cookie),
  });
  assert.equal(space.statusCode, 400);
  assertErrorBanner(space.body, /Slug: sólo admite minúsculas/);
  assert.match(space.body, /name="name"[^>]*value="Nombre nuevo"/);
  assert.match(space.body, /Archivar/);

  const duplicateSpace = await app.inject({
    method: "POST",
    url: "/admin/espacios",
    ...form({ slug: spaceSlug, subdomain: spaceSlug, name: "Copia", description: "", accentColor: "" }, cookie),
  });
  assert.equal(duplicateSpace.statusCode, 400);
  assertErrorBanner(duplicateSpace.body, /ya están en uso/);

  const category = await app.inject({
    method: "POST",
    url: "/admin/categorias",
    ...form({ spaceId, slug: "Mayúsculas", name: "Categoría", description: "" }, cookie),
  });
  assert.equal(category.statusCode, 400);
  assertErrorBanner(category.body, /Slug: sólo admite minúsculas/);
  assert.match(category.body, /name="name"[^>]*value="Categoría"/);

  await app.close();
});
