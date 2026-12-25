import { test } from "node:test";
import assert from "node:assert/strict";
import { validateInput } from "../src/tools/types.ts";
import type { JsonSchema } from "../src/core/types.ts";

const schema: JsonSchema = {
  type: "object",
  properties: { path: { type: "string" }, n: { type: "number" }, o: { type: "object" } },
  required: ["path"],
  additionalProperties: false,
};

test("validateInput names an unknown field that every object inherits", () => {
  for (const key of ["constructor", "toString", "__proto__"]) {
    assert.equal(validateInput(schema, JSON.parse(`{"path":"a","${key}":1}`)), `unknown field "${key}"`);
  }
  const open: JsonSchema = { ...schema, additionalProperties: true };
  assert.equal(validateInput(open, JSON.parse('{"path":"a","constructor":1}')), null);
});

test("validateInput does not count an inherited field as given", () => {
  assert.match(validateInput({ type: "object", properties: {}, required: ["constructor"] }, {}) ?? "", /missing required field/);
  assert.match(validateInput(schema, JSON.parse('{"__proto__":{"path":"a"}}')) ?? "", /missing required field "path"/);
});

test("validateInput refuses a number that is not finite and an array for an object", () => {
  // JSON.parse turns 1e999 into Infinity.
  assert.equal(validateInput(schema, JSON.parse('{"path":"a","n":1e999}')), 'field "n" must be number');
  assert.equal(validateInput(schema, { path: "a", o: [] }), 'field "o" must be object');
  assert.equal(validateInput(schema, { path: "a", n: 1.5, o: {} }), null);
});
