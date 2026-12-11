import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import type {JSONSchema} from "vscode-json-languageservice";
import {getManifestSchema, getSchemaURL} from "../../utils/ui5Manifest.js";
import {InvalidInputError} from "../../utils.js";
import type {SuggestionsResult} from "./schema.js";

export default async function loadSchema(manifestVersion: string, schemaPath?: string): Promise<{
	schema: JSONSchema;
	schemaSource: SuggestionsResult["schemaSource"];
}> {
	let schema: object;
	let schemaSource: SuggestionsResult["schemaSource"];
	if (schemaPath !== undefined) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(await readFile(schemaPath, "utf8"));
		} catch (error) {
			throw new InvalidInputError(
				`Could not read local schema '${schemaPath}': ` +
				(error instanceof Error ? error.message : String(error)),
				{cause: error}
			);
		}
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			throw new InvalidInputError("Local schema must be a JSON schema object.");
		}
		schema = parsed;
		schemaSource = {kind: "local", uri: pathToFileURL(schemaPath).href};
		const versions = (schema as JSONSchema).properties?._version;
		if (versions && typeof versions === "object" && Array.isArray(versions.enum) &&
			!versions.enum.includes(manifestVersion)) {
			throw new InvalidInputError(`Local schema does not accept manifest version '${manifestVersion}'.`);
		}
	} else {
		schema = await getManifestSchema(manifestVersion);
		schemaSource = {kind: "published", uri: getSchemaURL(manifestVersion)};
	}
	return {schema: structuredClone(schema), schemaSource};
}
