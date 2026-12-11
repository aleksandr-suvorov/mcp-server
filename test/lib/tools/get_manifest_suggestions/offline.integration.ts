import anyTest, {type TestFn, type ExecutionContext} from "ava";
import esmock from "esmock";
import sinon from "sinon";
import {readFile} from "node:fs/promises";
import {fileURLToPath, pathToFileURL} from "node:url";
import {TextDocument} from "vscode-languageserver-textdocument";
import type {SuggestionsResult} from "../../../../src/tools/get_manifest_suggestions/schema.js";

const test = anyTest as TestFn<{
	getSuggestions: typeof import("../../../../src/tools/get_manifest_suggestions/getSuggestions.js").default;
	fetch: sinon.SinonStub;
}>;
const fixtures = new URL("../../../fixtures/manifest_suggestions/", import.meta.url);
const validationFixtures = new URL("../../../fixtures/manifest_validation/", import.meta.url);
const adaptiveSchema = JSON.parse(await readFile(new URL("adaptive-card.json", validationFixtures), "utf8"));
const oldSchema = JSON.parse(await readFile(new URL("schema-1.49.0.json", validationFixtures), "utf8"));
const classes = [
	"sap.ui.model.json.JSONModel", "sap.ui.model.xml.XMLModel", "sap.ui.model.resource.ResourceModel",
	"sap.ui.model.odata.v2.ODataModel", "sap.ui.model.odata.v4.ODataModel",
];
const locales = [
	"", "zh_CN", "th", "ko", "ro", "sl", "hr", "ms", "uk", "ar", "iw", "cs", "de", "en", "fr", "el",
	"hu", "it", "ja", "da", "pl", "zh_TW", "nl", "no", "pt", "sk", "ru", "es", "tr", "fi", "sv", "bg",
	"sh", "kk", "vi",
];

test.beforeEach(async (t) => {
	t.context.fetch = sinon.stub().rejects(new Error("Unexpected fetch (offline test)"));
	t.context.fetch.withArgs("https://adaptivecards.io/schemas/adaptive-card.json").resolves(adaptiveSchema);
	t.context.getSuggestions = (await esmock("../../../../src/tools/get_manifest_suggestions/getSuggestions.js", {}, {
		"../../../../src/utils/cdnHelper.js": {fetchCdn: t.context.fetch},
	})).default;
});

async function complete(t: ExecutionContext<{
	getSuggestions: typeof import("../../../../src/tools/get_manifest_suggestions/getSuggestions.js").default;
}>, text: string, name: string) {
	const offset = text.indexOf("|");
	const document = TextDocument.create("file:///manifest.json", "json", 1, text.replace("|", ""));
	const result = await t.context.getSuggestions({
		manifestContent: document.getText(), position: document.positionAt(offset),
		manifestVersion: name === "schema_cil.json" ? "1.28.1" : "1.92.0",
		schemaPath: fileURLToPath(new URL(name, fixtures)), maxResults: 200,
	});
	t.deepEqual(result.schemaSource, {kind: "local", uri: new URL(name, fixtures).href});
	t.deepEqual(result.warnings, []);
	return {document, result};
}

function applied(document: TextDocument, item: SuggestionsResult["items"][number]): unknown {
	if (!item.textEdit || !("range" in item.textEdit) || (item.insertTextFormat === 2 &&
		/\$\d|\$\{/.test(item.textEdit.newText))) {
		return undefined;
	}
	return JSON.parse(TextDocument.applyEdits(document, [item.textEdit, ...(item.additionalTextEdits ?? [])]));
}

function at(value: unknown, keys: string[]): unknown {
	for (const key of keys) {
		value = (value as Record<string, unknown>)[key];
	}
	return value;
}

for (const name of ["schema.json", "schema_cil.json"]) {
	for (const model of ["i18n", "custom", ""]) {
		test(name + " inserts every model class for " + JSON.stringify(model), async (t) => {
			const text = JSON.stringify({"sap.ui5": {models: {[model]: {type: "CURSOR"}}, sibling: "keep"}})
				.replace("\"CURSOR\"", "|");
			const {document, result} = await complete(t, text, name);
			const values = result.items.map((item) => applied(document, item))
				.filter((value) => value !== undefined);
			const insertedClasses = values.map((value) => at(value, ["sap.ui5", "models", model, "type"]));
			t.deepEqual(insertedClasses.sort(), [...classes].sort());
			t.true(values.every((value) => at(value, ["sap.ui5", "sibling"]) === "keep"));
			const settings = await complete(t, JSON.stringify({"sap.ui5": {models: {[model]: {settings: "CURSOR"}}}})
				.replace("\"CURSOR\"", "{|}"), name);
			const properties = ["bundleName", "bundleUrl", "supportedLocales", "fallbackLocale", "defaultBindingMode"];
			for (const property of properties) {
				t.true(settings.result.items.some((item) => item.label === property), property);
			}
			t.true(settings.result.items.some((item) =>
				item.insertTextFormat === 2 && item.textEdit?.newText.includes("$1")));
		});
	}
	for (const bundle of ["bundleName", "bundleUrl"]) {
		const scopes = [
			["sap.app", "i18n"],
			...["i18n", "custom", ""].map((model) => ["sap.ui5", "models", model, "settings"]),
			...(name === "schema.json" ? [["sap.ui5", "library", "i18n"]] : []),
		];
		for (const scope of scopes) {
			test(name + " inserts locales throughout " + scope.join(".") + " with " + bundle, async (t) => {
				const cases = [
					{value: {[bundle]: "app.i18n", fallbackLocale: "CURSOR"}, path: ["fallbackLocale"]},
					{value: {[bundle]: "app.i18n", supportedLocales: ["CURSOR"]}, path: ["supportedLocales", "0"]},
					{value: {[bundle]: "app.i18n", enhanceWith: [{[bundle]: "extra", fallbackLocale: "CURSOR"}]},
						path: ["enhanceWith", "0", "fallbackLocale"]},
					{value: {[bundle]: "app.i18n", enhanceWith: [{[bundle]: "extra", supportedLocales: ["CURSOR"]}]},
						path: ["enhanceWith", "0", "supportedLocales", "0"]},
					{value: {[bundle]: "app.i18n",
						terminologies: {custom: {[bundle]: "extra", supportedLocales: ["CURSOR"]}}},
					path: ["terminologies", "custom", "supportedLocales", "0"]},
				];
				for (const {value, path} of cases) {
					const fixture = scope.reduceRight<unknown>((child, key) => ({[key]: child}), value);
					const text = JSON.stringify(fixture).replace("\"CURSOR\"", "|");
					const {document, result} = await complete(t, text, name);
					const values = result.items.map((item) => applied(document, item))
						.filter((value) => value !== undefined);
					t.deepEqual(values.map((value) => at(value, [...scope, ...path])).sort(), [...locales].sort());
				}
			});
		}
	}
	test(name + " replaces library property names and preserves neighboring entries", async (t) => {
		const {document, result} = await complete(t,
			"{\"sap.ui5\":{\"dependencies\":{\"libs\":{\"sap.|\":{},\"my.custom.lib\":{\"lazy\":true}}}}}", name);
		for (const library of ["sap.ui.core", "sap.m", "sap.ui.layout"]) {
			const item = result.items.find((item) => item.label === library);
			t.truthy(item);
			if (item) {
				const value = applied(document, item);
				t.deepEqual(at(value, ["sap.ui5", "dependencies", "libs", library]), {});
				t.deepEqual(at(value, ["sap.ui5", "dependencies", "libs", "my.custom.lib"]), {lazy: true});
			}
		}
		const settings = await complete(t, "{\"sap.ui5\":{\"dependencies\":{\"libs\":{\"sap.m\":{|}}}}}", name);
		for (const property of ["lazy", "minVersion"]) {
			t.true(settings.result.items.some((item) => item.label === property));
		}
	});
}

test("full standard schema reports unavailable Adaptive Cards without losing model completions", async (t) => {
	t.context.fetch.withArgs("https://adaptivecards.io/schemas/adaptive-card.json").rejects(new Error("Offline"));
	const result = await t.context.getSuggestions({
		manifestContent: "{\"sap.ui5\":{\"models\":{\"\":{\"type\":}}}}", position: {line: 0, character: 33},
		manifestVersion: "1.92.0", schemaPath: fileURLToPath(new URL("schema.json", fixtures)), maxResults: 100,
	});
	t.is(result.items.length, 5);
	t.true(result.isIncomplete);
	t.is(result.warnings.length, 1);
	t.true(result.warnings[0].includes("https://adaptivecards.io/schemas/adaptive-card.json"));
});

test("published mode fetches the requested v1/v2 URI and leaves cached schema unchanged", async (t) => {
	const schema = JSON.parse(await readFile(new URL("schema.json", fixtures), "utf8"));
	const original = structuredClone(schema);
	for (const version of ["1.92.0", "2.14.0"]) {
		const uri = "https://raw.githubusercontent.com/UI5/manifest/v" + version + "/schema.json";
		t.context.fetch.withArgs(uri).resolves(schema);
		const result = await t.context.getSuggestions({
			manifestContent: "{\"sap.ui5\":{\"models\":{\"\":{\"type\":}}}}", position: {line: 0, character: 33},
			manifestVersion: version, maxResults: 100,
		});
		t.deepEqual(result.schemaSource, {kind: "published", uri});
		t.is(result.items.length, 5);
		t.true(t.context.fetch.calledWithExactly(uri));
	}
	t.deepEqual(schema, original);
});

test("Draft-07 schemas provide their existing completions without the new examples", async (t) => {
	t.context.fetch.withArgs("https://raw.githubusercontent.com/UI5/manifest/v1.49.0/schema.json").resolves(oldSchema);
	const text = "{\"_version\":\"1.49.0\",\"sap.app\":{}}";
	const result = await t.context.getSuggestions({
		manifestContent: text, position: {line: 0, character: text.length - 2}, maxResults: 200,
	});
	t.true(result.items.some((item) => item.label === "title"));
	t.deepEqual(result.warnings, []);
	t.is(result.manifestVersion, "1.49.0");
});

test("local document $schema can explicitly select the same normalized source", async (t) => {
	const path = fileURLToPath(new URL("schema_cil.json", fixtures));
	const text = JSON.stringify({"$schema": pathToFileURL(path).href, "sap.ui5": {models: {"": {type: "CURSOR"}}}});
	const {result} = await complete(t, text.replace("\"CURSOR\"", "|"), "schema_cil.json");
	t.is(result.items.length, 5);
});
