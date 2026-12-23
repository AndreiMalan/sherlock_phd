import { defineConfig } from "drizzle-kit";

/** drizzle-kit config: generates SQL migrations from the schema into ./drizzle. */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
});
