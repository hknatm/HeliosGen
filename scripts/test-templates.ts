import assert from "node:assert/strict";
import { WORKFLOW_TEMPLATES, findTemplate, validateTemplate } from "../lib/templates";

assert.ok(WORKFLOW_TEMPLATES.length >= 3, "ships several starter workflows");
assert.equal(new Set(WORKFLOW_TEMPLATES.map((t) => t.id)).size, WORKFLOW_TEMPLATES.length, "template ids are unique");

for (const template of WORKFLOW_TEMPLATES) {
  assert.ok(template.name.trim() && template.description.trim(), `${template.id} has a name and description`);
  const built = template.build();
  assert.deepEqual(validateTemplate(built), [], `${template.id} is internally consistent`);
  assert.ok(built.nodes.some((n) => n.type === "noteNode"), `${template.id} explains itself with a note`);
  assert.ok(built.edges.length > 0, `${template.id} has connections`);
  assert.ok(built.nodes.every((n) => n.data.status === "idle" || n.type === "noteNode"), `${template.id} starts idle`);

  // No media: templates must work on any server without hosted assets.
  assert.ok(!JSON.stringify(built).match(/https?:\/\//), `${template.id} contains no remote URLs`);

  // Each call returns fresh objects, so editing one workflow never changes the template.
  const again = template.build();
  assert.notEqual(again.nodes[0], built.nodes[0], `${template.id} builds fresh nodes each time`);
}

// The checker itself must catch real mistakes.
const broken = WORKFLOW_TEMPLATES[0].build();
broken.edges[0] = { ...broken.edges[0], targetHandle: "nope" };
assert.ok(validateTemplate(broken).some((p) => /unknown handle/.test(p)), "flags an unknown target handle");
const dangling = WORKFLOW_TEMPLATES[0].build();
dangling.edges[0] = { ...dangling.edges[0], source: "ghost" };
assert.ok(validateTemplate(dangling).some((p) => /missing node/.test(p)), "flags an edge to a missing node");

assert.equal(findTemplate("text-to-image")?.name, "Text to image");
assert.equal(findTemplate("nope"), undefined);

console.log("template tests passed");
