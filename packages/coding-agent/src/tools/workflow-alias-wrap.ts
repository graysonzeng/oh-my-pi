/**
 * Production wrapper for workflow per-model toolAliases / argumentAliases
 * and catalog transformTools (schema drop / schemaLocator).
 *
 * createTools applies this so the embedded structured-subagent path exposes
 * model-facing parameter names (e.g. file_path) and reverse-maps execute args
 * to internal names (path). Kept out of workflow/tool-optimization so pure
 * workflow unit tests never load pi-ai/schema or pi_natives.
 */
import { formatToolCatalogSummary, toolSchemaLocator } from "../workflow/presentation-policy";
import { ToolError } from "./tool-errors";
import {
	type JsonSchemaObject,
	remapSchemaProperties,
	reverseArgumentAliases,
	type ToolDescriptor,
} from "../workflow/schema-enhancer";

/** Session slice used for alias wrap — avoids importing tools/index (cycle). */
export interface WorkflowAliasSession {
	workflowToolOptimization?: {
		toolAliases?: Record<string, string>;
		argumentAliases?: Record<string, Record<string, string>>;
		/** Catalog / alias transform applied after tools are built. */
		transformTools?: (tools: ToolDescriptor[]) => ToolDescriptor[];
		/** Full schemas for xd://tools expand after catalog stubbing. */
		presentationToolSchemas?: Map<string, unknown>;
		/** Role allowlist for expand refusal. */
		presentationAllowedTools?: readonly string[];
	};
}

/**
 * Open object schema when catalog mode drops full parameter docs from the wire.
 * Must allow additional properties so post-discovery calls (after `xd://tools/{name}`
 * expand) pass real args through validateToolArguments to execute. A closed
 * `additionalProperties: false` stub would strip args to {}.
 */
const CATALOG_STUB_PARAMETERS: JsonSchemaObject = {
	type: "object",
	properties: {},
	additionalProperties: true,
	description:
		"Schema omitted (catalog mode). Read full schema via schemaLocator (xd://tools/{name}), then call with real arguments.",
};

/**
 * Read a property from a tool through a Proxy trap.
 * Always use the real tool instance as Reflect's receiver so class private-field
 * getters (e.g. BashTool `#asyncEnabled`) keep a valid brand. Bind execute methods
 * to that same instance because calling an unbound method through the Proxy would
 * otherwise make the Proxy its `this` receiver and fail the private-field brand check.
 */
function getToolProp(target: object, prop: PropertyKey): unknown {
	const value = Reflect.get(target, prop, target);
	if (prop === "execute" && typeof value === "function") return value.bind(target);
	return value;
}

/**
 * Convert tool.parameters to a plain JSON Schema object for property remapping.
 * Supports plain JSON Schema and arktype (toJsonSchema). Does not import
 * toolWireSchema / pi-ai (keeps workflow test graph free of pi_natives).
 */
export function parametersToJsonSchema(parameters: unknown): JsonSchemaObject | undefined {
	// arktype schemas are callable functions (typeof === "function"), not plain objects.
	if (parameters == null) return undefined;
	if (typeof parameters !== "object" && typeof parameters !== "function") return undefined;

	const withToJson = parameters as { toJsonSchema?: (opts?: object) => unknown };
	if (typeof withToJson.toJsonSchema === "function") {
		try {
			// Call as method so arktype keeps `this` (destructure would lose it).
			const wire = withToJson.toJsonSchema({
				target: "draft-2020-12",
				fallback: (ctx: { base: unknown }) => ctx.base,
			});
			if (wire && typeof wire === "object") return wire as JsonSchemaObject;
		} catch {
			// fall through to plain-object check
		}
	}

	if (typeof parameters !== "object") return undefined;
	const rec = parameters as JsonSchemaObject;
	if (rec.type === "object" && rec.properties && typeof rec.properties === "object") {
		return structuredClone(rec);
	}

	return undefined;
}

/**
 * Remap tool.parameters property names for the model wire surface
 * (argumentAliases) and reverse-map execute args to internal names.
 * customWireName is set from toolAliases when the tool does not already expose one.
 *
 * Accepts AgentTool (and plain test doubles) via structural typing on name/parameters/execute.
 */
export function wrapAgentToolWithWorkflowAliases<T extends object>(tool: T, session: WorkflowAliasSession): T {
	const opt = session.workflowToolOptimization;
	if (!opt) return tool;

	const record = tool as {
		name: string;
		parameters: unknown;
		customWireName?: string;
		execute: (toolCallId: string, args: unknown, ...rest: unknown[]) => unknown;
	};
	if (typeof record.name !== "string" || typeof record.execute !== "function") return tool;

	const argAliases = opt.argumentAliases?.[record.name];
	const toolAlias = opt.toolAliases?.[record.name];
	if (!argAliases && !toolAlias) return tool;

	// Tool name only — many built-ins already implement customWireName via session.
	if (!argAliases) {
		const existing = record.customWireName;
		if (existing || !toolAlias) return tool;
		return new Proxy(tool, {
			get(target, prop) {
				if (prop === "customWireName") return toolAlias;
				return getToolProp(target, prop);
			},
		}) as T;
	}

	const baseSchema = parametersToJsonSchema(record.parameters);
	const remappedParameters =
		baseSchema !== undefined ? (remapSchemaProperties(baseSchema, argAliases) ?? baseSchema) : record.parameters;
	const profileSlice = { argumentAliases: opt.argumentAliases };
	const toolName = record.name;
	const execute = record.execute;

	return new Proxy(tool, {
		get(target, prop) {
			if (prop === "parameters") return remappedParameters;
			if (prop === "customWireName") {
				const existing = getToolProp(target, "customWireName");
				return existing ?? toolAlias;
			}
			if (prop === "execute") {
				return (toolCallId: string, args: unknown, ...rest: unknown[]) => {
					const raw =
						args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
					const internalArgs = reverseArgumentAliases(toolName, raw, profileSlice);
					return execute.call(target, toolCallId, internalArgs, ...rest);
				};
			}
			return getToolProp(target, prop);
		},
	}) as T;
}

/**
 * Apply session.workflowToolOptimization.transformTools to real AgentTool objects.
 * - Drops tools not present in transform output (allowlist / presentation filter).
 * - Catalog non-essential: replace parameters with stub schema, surface schemaLocator
 *   on description/summary so the model-facing wire does not ship full JSON schema.
 */
export function applyWorkflowTransformTools<T extends object>(tools: T[], session: WorkflowAliasSession): T[] {
	const transform = session.workflowToolOptimization?.transformTools;
	if (!transform || tools.length === 0) return tools;

	const descriptors: ToolDescriptor[] = [];
	const toolByName = new Map<string, T>();
	for (const tool of tools) {
		const rec = tool as { name?: string; description?: string; parameters?: unknown };
		if (typeof rec.name !== "string") continue;
		toolByName.set(rec.name, tool);
		descriptors.push({
			name: rec.name,
			description: typeof rec.description === "string" ? rec.description : rec.name,
			schema: parametersToJsonSchema(rec.parameters) ?? { type: "object" },
		});
	}

	const transformed = transform(descriptors);
	// Capture full schemas before catalog stubbing so xd://tools/{name} expand works.
	const opt = session.workflowToolOptimization;
	if (opt) {
		const catalog = opt.presentationToolSchemas ?? new Map<string, unknown>();
		for (const d of descriptors) {
			if (d.schema !== undefined) catalog.set(d.name, d.schema);
		}
		opt.presentationToolSchemas = catalog;
	}

	const out: T[] = [];
	// Stable name order independent of catalog/direct (transform should already sort;
	// re-sort for wire determinism).
	const ordered = [...transformed].sort((a, b) => a.name.localeCompare(b.name));
	for (const d of ordered) {
		const base = toolByName.get(d.name);
		if (!base) continue;
		// Schema dropped by catalog presentation — stub parameters on the wire.
		if (d.schema === undefined) {
			const locator = typeof d.schemaLocator === "string" ? d.schemaLocator : toolSchemaLocator(d.name);
			const oneLine = typeof d.description === "string" ? d.description : d.name;
			// Avoid double-wrapping if description already has the catalog format.
			const desc = oneLine.includes(locator)
				? oneLine
				: formatToolCatalogSummary(d.name, oneLine.replace(new RegExp(`^${d.name}:\\s*`), ""));
			const summary = oneLine.includes(locator) ? oneLine.split(" [Read full schema:")[0]! : oneLine;
			out.push(
				new Proxy(base, {
					get(target, prop) {
						if (prop === "parameters") return CATALOG_STUB_PARAMETERS;
						if (prop === "description") return desc;
						if (prop === "summary") return summary;
						if (prop === "schemaLocator") return locator;
						if (prop === "loadMode") return "discoverable";
						return getToolProp(target, prop);
					},
					has(target, prop) {
						if (prop === "schemaLocator" || prop === "loadMode" || prop === "summary") return true;
						return prop in target;
					},
					ownKeys(target) {
						const keys = Reflect.ownKeys(target);
						for (const extra of ["schemaLocator", "loadMode", "summary"] as const) {
							if (!keys.includes(extra)) keys.push(extra);
						}
						return keys;
					},
					getOwnPropertyDescriptor(target, prop) {
						if (prop === "schemaLocator") {
							return { configurable: true, enumerable: true, value: locator };
						}
						if (prop === "loadMode") {
							return { configurable: true, enumerable: true, value: "discoverable" };
						}
						if (prop === "summary") {
							return { configurable: true, enumerable: true, value: summary };
						}
						return Reflect.getOwnPropertyDescriptor(target, prop);
					},
				}) as T,
			);
			continue;
		}
		// Schema kept — optionally surface customWireName from alias transform.
		if (d.customWireName) {
			out.push(
				new Proxy(base, {
					get(target, prop) {
						if (prop === "customWireName") {
							const existing = getToolProp(target, "customWireName");
							return existing ?? d.customWireName;
						}
						return getToolProp(target, prop);
					},
				}) as T,
			);
			continue;
		}
		out.push(base);
	}
	return out;
}

/**
 * Resolve a workflow-catalog tool schema doc from the prepare-time capture.
 * - Non-allowlisted names are refused (catalog never elevates privileges).
 * - Allowlisted names with no captured schema fail observably (no fake recovery).
 */
export function resolveWorkflowCatalogToolDocs(
	name: string,
	workflowOpt: {
		presentationToolSchemas?: Map<string, unknown>;
		presentationAllowedTools?: string[];
	},
): string {
	const allowed = workflowOpt.presentationAllowedTools;
	if (allowed && !allowed.includes(name)) {
		throw new ToolError(`Tool "${name}" is outside the role allowlist; catalog expand refused.`);
	}
	const schema = workflowOpt.presentationToolSchemas?.get(name);
	if (schema === undefined) {
		throw new ToolError(`No full schema registered for allowlisted tool "${name}".`, {
			path: `xd://tools/${name}`,
		});
	}
	const schemaJson = typeof schema === "string" ? schema : JSON.stringify(schema, null, 2);
	return [`# Tool: ${name}`, "", "```json", schemaJson, "```", ""].join("\n");
}
