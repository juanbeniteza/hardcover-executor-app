// Validate every GraphQL document in app/hardcover.ts against Hardcover's
// published schema. Usage: node scripts/validate-graphql.mjs [schema.graphql]
// Without an argument the schema is downloaded to .cache/schema.graphql.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSchema, parse, validate, OperationTypeNode } from "graphql";
import { ALL_DOCUMENTS } from "../app/hardcover.ts";

const SCHEMA_URL = "https://raw.githubusercontent.com/hardcoverapp/hardcover-docs/main/schema.graphql";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cached = join(root, ".cache", "schema.graphql");

async function loadSchemaText() {
  const arg = process.argv[2];
  if (arg) return readFile(arg, "utf8");
  if (!existsSync(cached)) {
    const response = await fetch(SCHEMA_URL);
    if (!response.ok) throw new Error(`Schema download failed: HTTP ${response.status}`);
    await mkdir(dirname(cached), { recursive: true });
    await writeFile(cached, await response.text());
  }
  return readFile(cached, "utf8");
}

const schema = buildSchema(await loadSchemaText());
let failed = 0;
for (const [name, source] of Object.entries(ALL_DOCUMENTS)) {
  const document = parse(source);
  const errors = [...validate(schema, document)];
  for (const def of document.definitions) {
    if (def.kind === "OperationDefinition" && def.operation !== OperationTypeNode.QUERY)
      errors.push(new Error(`${def.operation} operations are not allowed (read-only app)`));
  }
  if (errors.length === 0) console.log(`ok   ${name}`);
  else {
    failed += 1;
    console.log(`FAIL ${name}`);
    for (const e of errors) console.log(`     ${e.message}`);
  }
}
console.log(`\n${Object.keys(ALL_DOCUMENTS).length - failed}/${Object.keys(ALL_DOCUMENTS).length} documents valid`);
process.exit(failed === 0 ? 0 : 1);
