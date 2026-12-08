import * as vscode from 'vscode';
import { getConfiguration } from './configurationService';
import { findTemplateContexts, TemplateContextLookup, TemplateContextVariant } from './orchestrationService';
import { hasJinjaPlaceholders, renderTemplate } from './templateService';

/**
 * Result of preparing a SQL text for a dry run
 */
export interface CompiledQuery {
    /** SQL to send to BigQuery */
    sql: string;
    /** Whether the text was a Jinja2 template that has been compiled */
    isTemplate: boolean;
    /** The orchestration step whose params were used, if any */
    variant?: TemplateContextVariant;
    /** Number of orchestration steps that use this SQL file */
    variantCount: number;
    /** Template compilation error, if any */
    error?: string;
    warnings: string[];
}

// Context chosen by the user for each document (document URI -> variant id)
const selectedVariants = new Map<string, string>();

/**
 * Looks up the orchestration contexts available for a document
 * @param document The SQL document
 */
export async function getTemplateContexts(document: vscode.TextDocument): Promise<TemplateContextLookup> {
    const config = getConfiguration();
    if (document.uri.scheme !== 'file') {
        return {
            variants: [],
            defaultContext: { ...config.templateDefaults, ...config.templateParams },
            warnings: []
        };
    }
    return findTemplateContexts(document.uri.fsPath, {
        ...config.templateDefaults,
        params: config.templateParams
    });
}

/**
 * Gets the context variant selected for a document (or the first one available)
 */
export function pickVariant(document: vscode.TextDocument, variants: TemplateContextVariant[]): TemplateContextVariant | undefined {
    const selectedId = selectedVariants.get(document.uri.toString());
    return variants.find(v => v.id === selectedId) ?? variants[0];
}

/**
 * Remembers the context variant chosen for a document
 */
export function setSelectedVariant(document: vscode.TextDocument, variantId: string): void {
    selectedVariants.set(document.uri.toString(), variantId);
}

/**
 * Forgets the context variant chosen for a document
 */
export function clearSelectedVariant(uri: string): void {
    selectedVariants.delete(uri);
}

/**
 * Compiles a SQL text if it contains Jinja2 placeholders, using the params from the orchestration
 * files next to the document
 * @param document The document the SQL belongs to
 * @param text The SQL text (whole document or selection)
 * @param force Compile even if Jinja2 support is disabled in the settings
 */
export async function compileQuery(document: vscode.TextDocument, text: string, force = false): Promise<CompiledQuery> {
    const config = getConfiguration();
    if ((!config.enableJinja && !force) || !hasJinjaPlaceholders(text)) {
        return { sql: text, isTemplate: false, variantCount: 0, warnings: [] };
    }

    const lookup = await getTemplateContexts(document);
    const variant = pickVariant(document, lookup.variants);
    const context = variant?.context ?? lookup.defaultContext;
    const { sql, error } = renderTemplate(text, context);

    return {
        sql,
        isTemplate: true,
        variant,
        variantCount: lookup.variants.length,
        error,
        warnings: lookup.warnings
    };
}

/**
 * Describes which context a compiled query used (for tooltips and messages)
 */
export function describeCompilation(compiled: CompiledQuery): string {
    if (!compiled.isTemplate) {
        return '';
    }
    const lines: string[] = [];
    if (compiled.variant) {
        lines.push(`Jinja2 compiled with params of "${compiled.variant.label}" (${compiled.variant.source})`);
        const params = Object.entries(compiled.variant.params);
        if (params.length > 0) {
            lines.push(...params.map(([k, v]) => `  ${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`));
        }
        if (compiled.variantCount > 1) {
            lines.push(`${compiled.variantCount} contexts available, use "BigQuery Jinja2 Previewer: Select Template Context" to switch.`);
        }
    } else {
        lines.push('Jinja2 compiled with default variables only: no orchestration file in this folder refers to this SQL file.');
    }
    if (compiled.warnings.length > 0) {
        lines.push(...compiled.warnings.map(w => `Warning: ${w}`));
    }
    return lines.join('\n');
}
