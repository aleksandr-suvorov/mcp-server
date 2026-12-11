import anyTest, {type TestFn} from "ava";
import esmock from "esmock";
import sinon from "sinon";
import {TextDocument} from "vscode-languageserver-textdocument";
import {getLanguageService} from "vscode-json-languageservice";
import {getSchemaURL} from "../../../../src/utils/ui5Manifest.js";
import type {SuggestionsInput} from "../../../../src/tools/get_manifest_suggestions/schema.js";

const test = anyTest as TestFn<{
	getSuggestions: typeof import("../../../../src/tools/get_manifest_suggestions/getSuggestions.js").default;
	loadSchema: sinon.SinonStub;
	fetch: sinon.SinonStub;
}>;
const schema = {type: "object", properties: {
	value: {type: "string", examples: ["hello", "world"]}, setting: {type: "string"},
}};

test.beforeEach(async (t) => {
	t.context.loadSchema = sinon.stub().callsFake((version: string) => Promise.resolve({
		schema: structuredClone(schema), schemaSource: {kind: "published", uri: getSchemaURL(version)},
	}));
	t.context.fetch = sinon.stub().rejects(new Error("Network disabled"));
	t.context.getSuggestions = (await esmock("../../../../src/tools/get_manifest_suggestions/getSuggestions.js", {
		"../../../../src/tools/get_manifest_suggestions/loadSchema.js": {default: t.context.loadSchema},
		"../../../../src/utils/cdnHelper.js": {fetchCdn: t.context.fetch},
	})).default;
});

function input(text: string, overrides: Partial<SuggestionsInput> = {}): SuggestionsInput {
	const offset = text.indexOf("|");
	const manifestContent = offset < 0 ? text : text.replace("|", "");
	const document = TextDocument.create("file:///manifest.json", "json", 1, manifestContent);
	return {
		manifestContent, position: document.positionAt(offset < 0 ? text.length : offset),
		manifestVersion: "1.92.0", maxResults: 100, ...overrides,
	};
}

test("incomplete JSON, string replacements and CRLF/UTF-16 edits use the original text", async (t) => {
	for (const text of ["{\"value\":|}", "{\"value\":\"he|\"}",
		"{\"emoji\":\"😀\",\"value\":\"he|\"}", "{\r\n\"emoji\":\"😀\",\r\n\"value\":\"he|\"\r\n}",
		"{\n\"value\":|\n}", "{\"value\":|"]) {
		const request = input(text);
		const result = await t.context.getSuggestions(request);
		const item = result.items.find((item) => item.label === "\"hello\"");
		t.truthy(item?.textEdit);
		if (item?.textEdit && "range" in item.textEdit) {
			const document = TextDocument.create("file:///manifest.json", "json", 1, request.manifestContent);
			const applied = TextDocument.applyEdits(document, [item.textEdit]);
			t.true(applied.includes("\"value\":\"hello\""));
			if (text.includes("😀")) {
				t.true(applied.includes("\"emoji\":\"😀\""));
			}
		}
	}
});

test("coordinates reject clamping and accept empty drafts and end-of-file", async (t) => {
	for (const [text, position] of [
		["", {line: 1, character: 0}], ["{}", {line: 0, character: 3}],
		["{}\r\n", {line: 0, character: 3}], ["{}\n", {line: 1, character: 1}],
		["{}", {line: -1, character: 0}], ["{}", {line: 0, character: 0.5}],
	] as const) {
		await t.throwsAsync(() => t.context.getSuggestions(input(text, {position})), {message: /outside/});
	}
	for (const text of ["", "{", "{}", "{}\r\n", "{}\n"]) {
		await t.notThrowsAsync(() => t.context.getSuggestions(input(text)));
	}
});

test("explicit and embedded versions select exactly and never choose latest", async (t) => {
	for (const text of ["{\"_version\":\"2.14.0\",|}", "{\"_version\":\"2.14.0\", \"value\":|}"]) {
		const result = await t.context.getSuggestions(input(text, {manifestVersion: undefined}));
		t.is(result.manifestVersion, "2.14.0");
	}
	for (const value of ["\"invalid\"", "null", "42", ""]) {
		const result = await t.context.getSuggestions(input("{\"_version\":" + value + ",\"value\":|}"));
		t.is(result.manifestVersion, "1.92.0");
	}
	for (const text of ["{\"value\":|}", "{\"_version\":\"bad\",|}", "{\"_version\":\"1.92.0"]) {
		await t.throwsAsync(() => t.context.getSuggestions(input(text, {manifestVersion: undefined})), {
			message: /Supply manifestVersion/,
		});
	}
	await t.throwsAsync(() => t.context.getSuggestions(input("{\"_version\":\"2.14.0\",|}")), {
		message: /conflicts with _version/,
	});
	await t.throwsAsync(() => t.context.getSuggestions(input("{|}", {manifestVersion: "invalid"})), {
		message: /valid semantic version/,
	});
});

test("non-object roots and duplicate version/schema fields fail before schema loading", async (t) => {
	for (const text of ["[]", "null", "42", "\"text\"", "{\"_version\":\"1.92.0\",\"_version\":|}",
		"{\"$schema\":\"one\",\"$schema\":|}"]) {
		await t.throwsAsync(() => t.context.getSuggestions(input(text)));
	}
	t.false(t.context.loadSchema.called);
});

test("document $schema must match the chosen source; arbitrary document URLs are never fetched", async (t) => {
	const uri = getSchemaURL("1.92.0");
	await t.notThrowsAsync(() => t.context.getSuggestions(input("{\"$schema\":\"" + uri + "\",\"value\":|}")));
	for (const field of ["\"https://other.invalid/schema.json\"", "\"relative.json\"", "null", ""]) {
		await t.throwsAsync(() => t.context.getSuggestions(input("{\"$schema\":" + field + ",\"value\":|}")), {
			message: /align it/,
		});
	}
	t.false(t.context.fetch.called);
});

test("snippet format, display metadata and truncation are preserved; empty results are valid", async (t) => {
	const properties = await t.context.getSuggestions(input("{|}"));
	const setting = properties.items.find((item) => item.label === "setting");
	t.is(setting?.insertTextFormat, 2);
	t.true(setting?.textEdit?.newText.includes("$1"));
	const unlimited = await t.context.getSuggestions(input("{\"value\":|}"));
	const limited = await t.context.getSuggestions(input("{\"value\":|}", {maxResults: 1}));
	t.deepEqual(limited.items, unlimited.items.slice(0, 1));
	t.true(limited.isIncomplete);
	t.false(unlimited.isIncomplete);
	t.is((await t.context.getSuggestions(input("{\"unknown\":true|}"))).items.length, 0);
});

test("reference failures preserve suggestions and mark incompleteness; local files are not read", async (t) => {
	for (const ref of ["https://ref.invalid/schema.json", "file:///other/schema.json"]) {
		t.context.loadSchema.resolves({schema: {...schema, allOf: [{$ref: ref}]},
			schemaSource: {kind: "published", uri: getSchemaURL("1.92.0")}});
		const result = await t.context.getSuggestions(input("{\"value\":|}"));
		t.true(result.items.some((item) => item.label === "\"hello\""));
		t.true(result.isIncomplete);
		t.is(result.warnings.length, 1);
		t.true(result.warnings[0].includes(ref));
	}
	t.deepEqual(t.context.fetch.args, [["https://ref.invalid/schema.json"]]);
});

test("relative and transitive HTTP references are resolved and memoized per request", async (t) => {
	t.context.loadSchema.resolves({schema: {allOf: [{$ref: "extra.json"}, {$ref: "extra.json"}]},
		schemaSource: {kind: "published", uri: "https://ref.invalid/root.json"}});
	t.context.fetch.withArgs("https://ref.invalid/extra.json").resolves({$ref: "nested.json"});
	t.context.fetch.withArgs("https://ref.invalid/nested.json").resolves(schema);
	const result = await t.context.getSuggestions(input("{\"value\":|}"));
	t.true(result.items.some((item) => item.label === "\"hello\""));
	t.deepEqual(result.warnings, []);
	t.deepEqual(t.context.fetch.args, [["https://ref.invalid/extra.json"], ["https://ref.invalid/nested.json"]]);
});

test("concurrent versions remain isolated and completion does not mutate cached source schemas", async (t) => {
	const schemas = new Map<string, object>([["1.92.0", schema], ["2.14.0", {type: "object", properties: {
		value: {type: "string", examples: ["second"]},
	}}]]);
	const originals = structuredClone(schemas);
	t.context.loadSchema.callsFake((version: string) => Promise.resolve({
		schema: structuredClone(schemas.get(version)), schemaSource: {kind: "published", uri: getSchemaURL(version)},
	}));
	const [first, second] = await Promise.all([
		t.context.getSuggestions(input("{\"value\":|}")),
		t.context.getSuggestions(input("{\"value\":|}", {manifestVersion: "2.14.0"})),
	]);
	t.true(first.items.some((item) => item.label === "\"hello\""));
	t.false(first.items.some((item) => item.label === "\"second\""));
	t.true(second.items.some((item) => item.label === "\"second\""));
	t.deepEqual(schemas, originals);
});

test("root schema failure is a tool error", async (t) => {
	t.context.loadSchema.rejects(new Error("Root schema unavailable"));
	await t.throwsAsync(() => t.context.getSuggestions(input("{|}")), {message: "Root schema unavailable"});
});

test("normalization retains insert/replace and additional edits, snippets and display metadata", async (t) => {
	const range = {start: {line: 0, character: 0}, end: {line: 0, character: 1}};
	const item = {
		label: "value", kind: 1, detail: "display detail", documentation: {kind: "markdown", value: "description"},
		sortText: "01", filterText: "v", insertText: "$1", insertTextFormat: 2,
		textEdit: {insert: range, replace: range, newText: "$1"},
		additionalTextEdits: [{range, newText: "other"}], command: {title: "omit", command: "omit"}, data: {omit: true},
	};
	const getSuggestions = (await esmock("../../../../src/tools/get_manifest_suggestions/getSuggestions.js", {
		"../../../../src/tools/get_manifest_suggestions/loadSchema.js": {default: t.context.loadSchema},
		"vscode-json-languageservice": {getLanguageService: () => ({
			...getLanguageService({}), doComplete: sinon.stub().resolves({items: [item], isIncomplete: true}),
		})},
	})).default;
	const result = await getSuggestions(input("{|}"));
	t.deepEqual(result.items[0], {
		label: item.label, kind: item.kind, detail: item.detail, documentation: "description", sortText: item.sortText,
		filterText: item.filterText, insertText: item.insertText, insertTextFormat: item.insertTextFormat,
		textEdit: item.textEdit, additionalTextEdits: item.additionalTextEdits,
	});
	t.true(result.isIncomplete);
});

test("a null engine completion returns an empty complete result", async (t) => {
	const getSuggestions = (await esmock("../../../../src/tools/get_manifest_suggestions/getSuggestions.js", {
		"../../../../src/tools/get_manifest_suggestions/loadSchema.js": {default: t.context.loadSchema},
		"vscode-json-languageservice": {getLanguageService: () => ({
			...getLanguageService({}), doComplete: sinon.stub().resolves(null),
		})},
	})).default;
	const result = await getSuggestions(input("{|}"));
	t.deepEqual(result.items, []);
	t.false(result.isIncomplete);
});
