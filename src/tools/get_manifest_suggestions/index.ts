import type Context from "../../Context.js";
import type {RegisterTool} from "../../registerTools.js";
import getSuggestions from "./getSuggestions.js";
import {inputSchema, outputSchema} from "./schema.js";

export default function registerTool(registerTool: RegisterTool, context: Context) {
	registerTool("get_manifest_suggestions", {
		title: "Manifest Suggestions",
		description: "Provides advisory schema completions for current manifest text and a cursor, including drafts. " +
			"Preserve the returned edits and expand snippets (insertTextFormat 2). " +
			"Run run_manifest_validation after applying edits. Local schema preview is explicit per request.",
		annotations: {title: "Manifest Suggestions", readOnlyHint: true},
		inputSchema,
		outputSchema,
	}, async (input) => {
		const schemaPath = input.schemaPath === undefined ? undefined : await context.normalizePath(input.schemaPath);
		const result = await getSuggestions({...input, schemaPath});
		return {
			content: [{type: "text", text: JSON.stringify(result)}],
			structuredContent: result,
		};
	});
}
