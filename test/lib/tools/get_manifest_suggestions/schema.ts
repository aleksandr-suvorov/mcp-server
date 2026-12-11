import test from "ava";
import {z} from "zod";
import {inputSchema, outputSchema} from "../../../../src/tools/get_manifest_suggestions/schema.js";

test("input accepts incomplete drafts and defaults the result limit", (t) => {
	const input = z.object(inputSchema).parse({manifestContent: "{", position: {line: 0, character: 1}});
	t.is(input.maxResults, 100);
});

test("input rejects invalid coordinates and limits", (t) => {
	for (const position of [{line: -1, character: 0}, {line: 0, character: 0.5}]) {
		t.false(z.object(inputSchema).safeParse({manifestContent: "", position}).success);
	}
	for (const maxResults of [0, 201, 1.5]) {
		t.false(z.object(inputSchema).safeParse({
			manifestContent: "", position: {line: 0, character: 0}, maxResults,
		}).success);
	}
});

test("output supports ordinary and insert/replace edits and requires snippet format", (t) => {
	const range = {start: {line: 0, character: 0}, end: {line: 0, character: 1}};
	const result = {
		manifestVersion: "1.92.0", schemaSource: {kind: "local", uri: "file:///schema.json"},
		items: [
			{label: "value", insertTextFormat: 1, textEdit: {range, newText: "value"}},
			{label: "snippet", insertTextFormat: 2,
				textEdit: {insert: range, replace: range, newText: "$1"}, additionalTextEdits: [{range, newText: ""}]},
		],
		isIncomplete: false, warnings: [],
	};
	t.true(z.object(outputSchema).safeParse(result).success);
	t.false(z.object(outputSchema).safeParse({...result, items: [{label: "value"}]}).success);
});
