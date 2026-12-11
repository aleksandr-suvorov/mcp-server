import test from "ava";
import esmock from "esmock";
import sinon from "sinon";
import {pathToFileURL} from "node:url";
import {getSchemaURL} from "../../../../src/utils/ui5Manifest.js";

test("published loading selects the exact version and returns a deep clone", async (t) => {
	const original = {type: "object", properties: {value: {examples: ["original"]}}};
	const fetchSchema = sinon.stub().resolves(original);
	const loadSchema = (await esmock("../../../../src/tools/get_manifest_suggestions/loadSchema.js", {
		"../../../../src/utils/ui5Manifest.js": {getManifestSchema: fetchSchema},
	})).default;
	for (const version of ["1.92.0", "2.14.0"]) {
		const result = await loadSchema(version);
		t.deepEqual(result.schemaSource, {kind: "published", uri: getSchemaURL(version)});
		result.schema.properties.value.examples.push("mutation");
	}
	t.deepEqual(fetchSchema.args, [["1.92.0"], ["2.14.0"]]);
	t.deepEqual(original.properties.value.examples, ["original"]);
});

test("local schema is reread and accepts its own CIL version range", async (t) => {
	const readFile = sinon.stub();
	readFile.onFirstCall().resolves("{\"properties\":{\"_version\":{\"enum\":[\"1.28.1\"]}},\"title\":\"first\"}");
	readFile.onSecondCall().resolves("{\"title\":\"rebuilt\"}");
	const fetchSchema = sinon.stub().rejects(new Error("Unexpected published request"));
	const loadSchema = (await esmock("../../../../src/tools/get_manifest_suggestions/loadSchema.js", {
		"node:fs/promises": {readFile},
		"../../../../src/utils/ui5Manifest.js": {getManifestSchema: fetchSchema},
	})).default;
	const path = "/preview/schema cil.json";
	t.is((await loadSchema("1.28.1", path)).schema.title, "first");
	const result = await loadSchema("1.28.1", path);
	t.is(result.schema.title, "rebuilt");
	t.deepEqual(result.schemaSource, {kind: "local", uri: pathToFileURL(path).href});
	t.is(readFile.callCount, 2);
	t.false(fetchSchema.called);
});

test("local loading rejects unreadable, malformed, non-object and incompatible schemas", async (t) => {
	const readFile = sinon.stub();
	const loadSchema = (await esmock("../../../../src/tools/get_manifest_suggestions/loadSchema.js", {
		"node:fs/promises": {readFile},
	})).default;
	readFile.rejects(new Error("ENOENT"));
	await t.throwsAsync(() => loadSchema("1.92.0", "/missing.json"), {message: /ENOENT/});
	for (const content of ["{", "[]", "null", "42", "true"]) {
		readFile.resolves(content);
		await t.throwsAsync(() => loadSchema("1.92.0", "/schema.json"));
	}
	readFile.resolves("{\"properties\":{\"_version\":{\"enum\":[\"1.28.1\"]}}}");
	await t.throwsAsync(() => loadSchema("1.92.0", "/schema.json"), {message: /does not accept/});
});
