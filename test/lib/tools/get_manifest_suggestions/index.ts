import test from "ava";
import sinon from "sinon";
import esmock from "esmock";
import Context from "../../../../src/Context.js";
import {_processResponse} from "../../../../src/registerTools.js";
import {inputSchema, outputSchema} from "../../../../src/tools/get_manifest_suggestions/schema.js";

test("registration normalizes local paths and returns equivalent text and structured responses", async (t) => {
	const result = {
		manifestVersion: "1.92.0", schemaSource: {kind: "local", uri: "file:///resolved/schema.json"},
		items: [{label: "model", insertTextFormat: 2, insertText: "$1"}], isIncomplete: false, warnings: [],
	};
	const getSuggestions = sinon.stub().resolves(result);
	const register = (await esmock("../../../../src/tools/get_manifest_suggestions/index.js", {
		"../../../../src/tools/get_manifest_suggestions/getSuggestions.js": {default: getSuggestions},
	})).default;
	const registerTool = sinon.stub();
	const context = new Context();
	const normalize = sinon.stub(context, "normalizePath").resolves("/resolved/schema.json");
	register(registerTool, context);
	t.true(registerTool.calledOnce);
	const [name, config, handler] = registerTool.firstCall.args;
	t.is(name, "get_manifest_suggestions");
	t.is(config.title, "Manifest Suggestions");
	t.true(config.annotations.readOnlyHint);
	t.is(config.inputSchema, inputSchema);
	t.is(config.outputSchema, outputSchema);
	const input = {manifestContent: "{", position: {line: 0, character: 1}, schemaPath: "/link/schema.json"};
	const response = await handler(input);
	t.true(normalize.calledOnceWithExactly(input.schemaPath));
	t.deepEqual(getSuggestions.firstCall.args[0], {...input, schemaPath: "/resolved/schema.json"});
	for (const useStructuredContentInResponse of [true, false]) {
		const processed = _processResponse(response, {useStructuredContentInResponse, useResourcesInResponse: false});
		const content = processed.content[0];
		t.is(content.type, "text");
		if (content.type === "text") {
			t.deepEqual(JSON.parse(content.text), result);
		}
		t.deepEqual(processed.structuredContent, useStructuredContentInResponse ? result : undefined);
	}
	await handler({manifestContent: "", position: {line: 0, character: 0}});
	t.is(normalize.callCount, 1);
});

test("path normalization failures propagate and prevent completion", async (t) => {
	const getSuggestions = sinon.stub();
	const register = (await esmock("../../../../src/tools/get_manifest_suggestions/index.js", {
		"../../../../src/tools/get_manifest_suggestions/getSuggestions.js": {default: getSuggestions},
	})).default;
	const registerTool = sinon.stub();
	register(registerTool, new Context());
	await t.throwsAsync(() => registerTool.firstCall.args[2]({schemaPath: "relative.json"}), {
		message: /Path must be absolute/,
	});
	t.false(getSuggestions.called);
});
