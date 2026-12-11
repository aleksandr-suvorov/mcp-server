import semver from "semver";
import {getLanguageService, type ASTNode, type CompletionItem, type PropertyASTNode} from "vscode-json-languageservice";
import {TextDocument} from "vscode-languageserver-textdocument";
import {fetchCdn} from "../../utils/cdnHelper.js";
import {InvalidInputError} from "../../utils.js";
import loadSchema from "./loadSchema.js";
import type {SuggestionsInput, SuggestionsResult} from "./schema.js";

function rootField(root: ASTNode | undefined, name: string): PropertyASTNode | undefined {
	if (root?.type !== "object") {
		return undefined;
	}
	const properties = root.properties.filter((property) => property.keyNode.value === name);
	if (properties.length > 1) {
		throw new InvalidInputError("Duplicate '" + name + "' properties are ambiguous; keep only one.");
	}
	return properties[0];
}

function completeString(node: ASTNode | undefined, text: string): string | undefined {
	if (node?.type !== "string" || !text.slice(node.offset, node.offset + node.length).endsWith("\"")) {
		return undefined;
	}
	return node.value;
}

function normalizeItem(item: CompletionItem): SuggestionsResult["items"][number] {
	return {
		label: item.label,
		kind: item.kind,
		detail: item.detail,
		documentation: typeof item.documentation === "string" ? item.documentation : item.documentation?.value,
		sortText: item.sortText,
		filterText: item.filterText,
		insertText: item.insertText,
		insertTextFormat: item.insertTextFormat ?? 1,
		textEdit: item.textEdit,
		additionalTextEdits: item.additionalTextEdits,
	};
}

// Only references declared by the selected schema and its fetched graph may be loaded.
function collectReferences(schema: unknown, base: string, allowed: Set<string>): void {
	if (!schema || typeof schema !== "object") {
		return;
	}
	for (const [key, value] of Object.entries(schema)) {
		if (key === "$ref" && typeof value === "string") {
			try {
				allowed.add(new URL(value, base).href.split("#")[0]);
			} catch (_) {
				// The language service reports malformed references; there is no URI to authorize.
			}
		} else if (value && typeof value === "object") {
			collectReferences(value, base, allowed);
		}
	}
}

export default async function getSuggestions(input: SuggestionsInput): Promise<SuggestionsResult> {
	const {manifestContent, position, maxResults} = input;
	const lines = manifestContent.split(/\r\n|\r|\n/);
	if (!Number.isInteger(position.line) || !Number.isInteger(position.character) ||
		position.line < 0 || position.character < 0 || position.line >= lines.length ||
		position.character > lines[position.line].length) {
		throw new InvalidInputError("Cursor position is outside manifestContent; use zero-based UTF-16 coordinates.");
	}
	const document = TextDocument.create("file:///ui5-mcp/manifest.json", "json", 1, manifestContent);
	const warnings = new Set<string>();
	const allowed = new Set<string>();
	const requests = new Map<string, Promise<string>>();
	const service = getLanguageService({
		workspaceContext: {resolveRelativePath: (relative, resource) => new URL(relative, resource).href},
		schemaRequestService: (uri) => {
			const reference = uri.split("#")[0];
			const cached = requests.get(reference);
			if (cached) {
				return cached;
			}
			const request = (async () => {
				try {
					if (!allowed.has(reference) || !/^https?:\/\//i.test(reference)) {
						throw new Error("Only HTTP(S) references from the selected schema can be loaded; " +
							"local preview requires a flattened schema.");
					}
					const schema = await fetchCdn(reference);
					collectReferences(schema, reference, allowed);
					return JSON.stringify(schema);
				} catch (error) {
					warnings.add("Could not resolve schema reference '" + reference + "': " +
						(error instanceof Error ? error.message : String(error)));
					throw error;
				}
			})();
			requests.set(reference, request);
			return request;
		},
	});
	const jsonDocument = service.parseJSONDocument(document);
	if (jsonDocument.root && jsonDocument.root.type !== "object") {
		throw new InvalidInputError("Manifest root must be an object (or an empty draft).");
	}
	const embedded = completeString(rootField(jsonDocument.root, "_version")?.valueNode, manifestContent);
	const embeddedVersion = embedded === undefined ? null : semver.valid(embedded);
	const explicitVersion = input.manifestVersion === undefined ? null : semver.valid(input.manifestVersion);
	if (input.manifestVersion !== undefined && !explicitVersion) {
		throw new InvalidInputError("manifestVersion must be a valid semantic version.");
	}
	if (explicitVersion && embeddedVersion && explicitVersion !== embeddedVersion) {
		throw new InvalidInputError("manifestVersion conflicts with _version; supply the same manifest version.");
	}
	const manifestVersion = explicitVersion ?? embeddedVersion;
	if (!manifestVersion) {
		throw new InvalidInputError("Supply manifestVersion when the draft has no usable _version.");
	}
	// Detect duplicates before loading the root schema, including unfinished $schema fields.
	const schemaField = rootField(jsonDocument.root, "$schema");
	const {schema, schemaSource} = await loadSchema(manifestVersion, input.schemaPath);
	if (schemaField) {
		const declared = completeString(schemaField.valueNode, manifestContent);
		let resolved: string | undefined;
		try {
			resolved = declared === undefined ? undefined : new URL(declared, document.uri).href;
		} catch (_) {
			resolved = undefined;
		}
		if (resolved !== schemaSource.uri) {
			throw new InvalidInputError("Document $schema conflicts with the selected schema; " +
				"align it with schemaSource.uri or remove it from the submitted draft.");
		}
	}
	collectReferences(schema, schemaSource.uri, allowed);
	service.configure({schemas: [{uri: schemaSource.uri, fileMatch: [document.uri], schema}]});
	const completion = await service.doComplete(document, position, jsonDocument);
	const items = (completion?.items ?? []).map(normalizeItem);
	return {
		manifestVersion,
		schemaSource,
		items: items.slice(0, maxResults),
		isIncomplete: (completion?.isIncomplete ?? false) || items.length > maxResults || warnings.size > 0,
		warnings: [...warnings],
	};
}
