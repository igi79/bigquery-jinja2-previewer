import * as fs from 'fs';
import * as path from 'path';

type JsonObject = Record<string, unknown>;

/**
 * One way the SQL template is used by an orchestration, with the variables it is rendered with
 */
export interface TemplateContextVariant {
    /** Stable identifier of the variant (used to remember the user's choice) */
    id: string;
    /** Short label, usually the target table */
    label: string;
    /** Where the variant comes from, e.g. "orchestration.json → product_traffic_ga4.json" */
    source: string;
    /** Variables passed to the Jinja2 template */
    context: JsonObject;
    /** Only the `params` of the orchestration step (after overrides) */
    params: JsonObject;
}

/**
 * Result of searching orchestration files for a SQL template
 */
export interface TemplateContextLookup {
    variants: TemplateContextVariant[];
    /** Context used when no orchestration step refers to the SQL file */
    defaultContext: JsonObject;
    warnings: string[];
}

/**
 * Base variables, equivalent to what the orchestration runner passes to every template
 */
export interface TemplateDefaults {
    project?: string;
    dataset?: string;
    year?: string;
    c?: string;
    params?: JsonObject;
}

const GROUP_METHODS = new Set(['serial_group', 'parallel_group']);
const MAX_DEPTH = 20;

function isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value));
}

/**
 * Recursively merges `override` into `target` (same semantics as the runner's deep_update)
 */
export function deepUpdate(target: JsonObject, override: JsonObject): JsonObject {
    for (const [key, value] of Object.entries(override)) {
        if (isObject(value) && isObject(target[key])) {
            deepUpdate(target[key] as JsonObject, value);
        } else {
            target[key] = clone(value);
        }
    }
    return target;
}

function samePath(a: string, b: string): boolean {
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Checks if an orchestration step refers to the SQL file (e.g. via `create` or `upsert`)
 */
function stepReferencesFile(step: JsonObject, sqlFileName: string): boolean {
    return Object.entries(step).some(([key, value]) =>
        key !== 'method' && typeof value === 'string' && samePath(path.basename(value.trim()), sqlFileName));
}

async function readJsonFiles(folder: string, warnings: string[]): Promise<Map<string, JsonObject>> {
    const files = new Map<string, JsonObject>();
    let entries: string[];
    try {
        entries = await fs.promises.readdir(folder);
    } catch {
        return files;
    }

    for (const entry of entries.filter(e => e.toLowerCase().endsWith('.json')).sort()) {
        try {
            const raw = await fs.promises.readFile(path.join(folder, entry), 'utf8');
            const json = JSON.parse(raw.replace(/^﻿/, ''));
            if (isObject(json) && typeof json.method === 'string') {
                files.set(entry, json);
            }
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            warnings.push(`Could not parse ${entry}: ${message}`);
        }
    }
    return files;
}

function findFile(files: Map<string, JsonObject>, name: string): JsonObject | undefined {
    for (const [fileName, json] of files) {
        if (samePath(fileName, name)) {
            return json;
        }
    }
    return undefined;
}

/**
 * Searches the JSON orchestration files next to a SQL file for steps that use it, and builds the
 * Jinja2 context for each of them. Sub-orchestrations (`"method": "orchestration"`) are loaded and
 * their `override` is deep-merged into them, so `override.params` take precedence over the
 * sub-orchestration's own `params`.
 *
 * @param sqlFilePath Absolute path of the SQL template
 * @param defaults Base variables (project, dataset, year, c and extra params)
 */
export async function findTemplateContexts(sqlFilePath: string, defaults: TemplateDefaults = {}): Promise<TemplateContextLookup> {
    const warnings: string[] = [];
    const folder = path.dirname(sqlFilePath);
    const sqlFileName = path.basename(sqlFilePath);

    // Folder layout is <sql_root>/bigquery/<project>/<model>/<file>.sql; the model is the dataset
    const project = defaults.project || path.basename(path.dirname(folder));
    const dataset = defaults.dataset || path.basename(folder);
    const country = defaults.c || 'cz';
    const baseContext: JsonObject = {
        project,
        dataset,
        year: defaults.year || String(new Date().getFullYear()),
        c: country,
        parent: 'root',
        unions: {},
        ...(defaults.params ?? {})
    };

    const files = await readJsonFiles(folder, warnings);
    const origins = new Map<JsonObject, string[]>();

    // Expand sub-orchestrations and apply their overrides
    const expand = (node: unknown, chain: string[]): unknown => {
        if (!isObject(node)) {
            return node;
        }
        if (GROUP_METHODS.has(node.method as string) && Array.isArray(node.steps)) {
            return { ...node, steps: node.steps.map(step => expand(step, chain)) };
        }
        if (node.method === 'orchestration' && typeof node.filename === 'string') {
            const fileName = node.filename;
            if (chain.length > MAX_DEPTH || chain.some(c => samePath(c, fileName))) {
                warnings.push(`Circular orchestration reference to ${fileName} in ${chain.join(' → ')}`);
                return node;
            }
            const loaded = findFile(files, `${country}_${fileName}`) ?? findFile(files, fileName);
            if (!loaded) {
                warnings.push(`Orchestration file ${fileName} referenced from ${chain[chain.length - 1]} was not found`);
                return node;
            }
            const data = clone(loaded);
            if (isObject(node.override)) {
                deepUpdate(data, node.override);
            }
            return expand(data, [...chain, fileName]);
        }
        origins.set(node, chain);
        return node;
    };

    const variants: TemplateContextVariant[] = [];
    const seen = new Set<string>();

    // Walk the expanded tree like the runner does, so `parent` is the previous step of a serial group
    const walk = (node: unknown, parent: JsonObject | null): void => {
        if (!isObject(node)) {
            return;
        }
        if (GROUP_METHODS.has(node.method as string) && Array.isArray(node.steps)) {
            let last = parent;
            for (const step of node.steps) {
                walk(step, node.method === 'serial_group' ? last : parent);
                if (isObject(step) && typeof step.method === 'string' && !step.method.includes('group')) {
                    last = step;
                }
            }
            return;
        }
        if (!stepReferencesFile(node, sqlFileName)) {
            return;
        }

        const params = isObject(node.params) ? node.params : {};
        // Null params are placeholders filled at runtime (e.g. from a params table): keep the configured value
        const providedParams = Object.fromEntries(Object.entries(params)
            .filter(([k, v]) => v !== null || !(k in (defaults.params ?? {}))));
        const parentTable = parent ? (parent.table_name ?? parent.table) : undefined;
        const context: JsonObject = {
            ...baseContext,
            ...(parentTable ? { parent: `\`${project}.${dataset}.${parentTable}\`` } : {}),
            ...providedParams
        };
        const key = JSON.stringify(context);
        if (seen.has(key)) {
            return;
        }
        seen.add(key);

        const label = String(node.table_name ?? node.table ?? sqlFileName);
        const source = (origins.get(node) ?? []).join(' → ');
        variants.push({ id: `${source}|${label}|${key}`, label, source, context, params });
    };

    const collect = (roots: string[]) => {
        for (const root of roots) {
            walk(expand(clone(files.get(root)), [root]), null);
        }
    };

    // Root orchestrations are files that no other file in the folder uses as a sub-orchestration
    const referenced = new Set<string>();
    const gatherReferences = (node: unknown): void => {
        if (Array.isArray(node)) {
            node.forEach(gatherReferences);
        } else if (isObject(node)) {
            if (node.method === 'orchestration' && typeof node.filename === 'string') {
                referenced.add(node.filename.toLowerCase());
                referenced.add(`${country}_${node.filename}`.toLowerCase());
            }
            Object.values(node).forEach(gatherReferences);
        }
    };
    files.forEach(gatherReferences);

    const allFiles = [...files.keys()];
    collect(allFiles.filter(f => !referenced.has(f.toLowerCase())));

    // Fall back to every file, e.g. when the parent orchestration lives elsewhere
    if (variants.length === 0) {
        collect(allFiles.filter(f => referenced.has(f.toLowerCase())));
    }

    return { variants, defaultContext: baseContext, warnings };
}
