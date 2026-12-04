// Validate every GraphQL document in app/hardcover.ts against Hardcover's
// published schema. Queries are always allowed; a mutation must be one of
// APPROVED_MUTATIONS (by operation name) and touch only its listed root fields.
// Subscriptions are refused. Usage: node scripts/validate-graphql.mjs [schema.graphql]
// Without an argument the schema is downloaded to .cache/schema.graphql.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSchema, parse, validate, OperationTypeNode } from "graphql";
import { ALL_DOCUMENTS, APPROVED_MUTATIONS } from "../app/hardcover.ts";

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
    if (def.kind !== "OperationDefinition" || def.operation === OperationTypeNode.QUERY) continue;
    const opName = def.name?.value;
    const allowed = def.operation === OperationTypeNode.MUTATION && opName ? APPROVED_MUTATIONS[opName] : undefined;
    if (allowed === undefined) {
      errors.push(new Error(`${def.operation} ${opName ?? "(anonymous)"} is not an approved write`));
      continue;
    }
    for (const sel of def.selectionSet.selections) {
      const field = sel.kind === "Field" ? sel.name.value : `(${sel.kind})`;
      if (!allowed.includes(field)) errors.push(new Error(`${opName} may not call ${field}; allowed: ${allowed.join(", ")}`));
    }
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
