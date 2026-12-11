import {z} from "zod";

const positionSchema = z.object({
	line: z.number().int().nonnegative(),
	character: z.number().int().nonnegative(),
});
const rangeSchema = z.object({start: positionSchema, end: positionSchema});
const textEditSchema = z.object({range: rangeSchema, newText: z.string()});
const insertReplaceEditSchema = z.object({
	newText: z.string(), insert: rangeSchema, replace: rangeSchema,
});

export const inputSchema = {
	manifestContent: z.string().describe("Current manifest JSON text; may be incomplete."),
	position: positionSchema.describe("Zero-based cursor position; character counts UTF-16 units."),
	manifestVersion: z.string().optional().describe(
		"Manifest semantic version to use when _version is absent or unusable; must agree with a valid _version."
	),
	schemaPath: z.string().optional().describe(
		"Absolute path to a flattened built schema for explicit local preview; no automatic schema discovery."
	),
	maxResults: z.number().int().min(1).max(200).default(100).describe("Maximum suggestions to return (1–200)."),
};

export const outputSchema = {
	manifestVersion: z.string().describe("Selected manifest version."),
	schemaSource: z.object({kind: z.enum(["published", "local"]), uri: z.string()})
		.describe("Schema used for suggestions; local preview does not change validation's schema source."),
	items: z.array(z.object({
		label: z.string(),
		kind: z.number().int().optional(),
		detail: z.string().optional(),
		documentation: z.string().optional(),
		sortText: z.string().optional(),
		filterText: z.string().optional(),
		insertText: z.string().optional(),
		insertTextFormat: z.union([z.literal(1), z.literal(2)]),
		textEdit: z.union([textEditSchema, insertReplaceEditSchema]).optional(),
		additionalTextEdits: z.array(textEditSchema).optional(),
	})).describe("Advisory completion edits for the exact submitted text; format 2 requires snippet expansion."),
	isIncomplete: z.boolean().describe("Results are incomplete due to engine state, truncation or reference failures."),
	warnings: z.array(z.string()).describe("Partial-result conditions, including unavailable schema references."),
};

export type SuggestionsInput = z.infer<z.ZodObject<typeof inputSchema>>;
export type SuggestionsResult = z.infer<z.ZodObject<typeof outputSchema>>;
