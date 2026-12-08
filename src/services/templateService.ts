import * as nunjucks from 'nunjucks';

/**
 * Result of compiling a Jinja2 SQL template
 */
export interface TemplateRenderResult {
    sql: string;
    error?: string;
}

const JINJA_PATTERN = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\{#[\s\S]*?#\}/;

let environment: nunjucks.Environment | undefined;

/**
 * Checks whether a text contains Jinja2 placeholders ({{ }}, {% %} or {# #})
 * @param text The SQL text to check
 * @returns true if the text contains Jinja2 syntax
 */
export function hasJinjaPlaceholders(text: string): boolean {
    return JINJA_PATTERN.test(text);
}

function toArray(value: unknown): unknown[] {
    if (value === null || value === undefined) {
        return [];
    }
    if (Array.isArray(value)) {
        return value;
    }
    if (typeof value === 'object' && Symbol.iterator in (value as object)) {
        return Array.from(value as Iterable<unknown>);
    }
    if (typeof value === 'object') {
        return Object.keys(value as object);
    }
    return [value];
}

function extreme(value: unknown, direction: 1 | -1, attribute?: string): unknown {
    const items = toArray(value);
    if (items.length === 0) {
        return undefined;
    }
    const key = (item: unknown) => (attribute && item && typeof item === 'object')
        ? (item as Record<string, unknown>)[attribute]
        : item;
    return items.reduce((best, item) => {
        const a = key(item) as number | string;
        const b = key(best) as number | string;
        return (direction === 1 ? a > b : a < b) ? item : best;
    });
}

/**
 * Gets a nunjucks environment configured to behave like Jinja2 for SQL templates
 */
function getEnvironment(): nunjucks.Environment {
    if (!environment) {
        environment = new nunjucks.Environment(null, {
            autoescape: false,
            throwOnUndefined: false,
            trimBlocks: false,
            lstripBlocks: false
        });

        // Jinja2 filters missing in nunjucks
        environment.addFilter('max', (value: unknown, _caseSensitive?: boolean, attribute?: string) => extreme(value, 1, attribute));
        environment.addFilter('min', (value: unknown, _caseSensitive?: boolean, attribute?: string) => extreme(value, -1, attribute));
        environment.addFilter('d', (value: unknown, defaultValue: unknown, boolean?: boolean) =>
            boolean ? (value ? value : defaultValue) : (value === undefined ? defaultValue : value));
        environment.addFilter('tojson', (value: unknown) => JSON.stringify(value));

        // Python literals
        environment.addGlobal('None', null);
        environment.addGlobal('True', true);
        environment.addGlobal('False', false);
    }
    return environment;
}

/**
 * Rewrites Jinja2-only constructs to nunjucks-compatible equivalents:
 *  - `{% for x in items if cond %}` becomes `{% for x in items %}{% if cond %}` (and the matching endfor gets an endif)
 *  - `{% for k, v in dict.items() %}` becomes `{% for k, v in dict %}`
 * @param template The Jinja2 template text
 * @returns The rewritten template
 */
export function adaptJinjaToNunjucks(template: string): string {
    const forStack: boolean[] = [];

    return template.replace(/\{%(-?)([\s\S]*?)(-?)%\}/g, (match, leftTrim: string, body: string, rightTrim: string) => {
        const content = body.trim();
        const open = `{%${leftTrim}`;
        const close = `${rightTrim}%}`;

        if (/^for\s/.test(content)) {
            let rewritten = content.replace(/\.(items|iteritems)\(\)(\s|$)/, '$2');
            const filtered = /^for\s+(.+?)\s+in\s+(.+?)\s+if\s+(.+)$/.exec(rewritten);
            if (filtered) {
                forStack.push(true);
                return `${open} for ${filtered[1]} in ${filtered[2]} %}{% if ${filtered[3]} ${close}`;
            }
            forStack.push(false);
            if (rewritten !== content) {
                return `${open} ${rewritten} ${close}`;
            }
            return match;
        }

        if (/^endfor\b/.test(content)) {
            const hadFilter = forStack.pop();
            if (hadFilter) {
                return `${open} endif %}{% endfor ${close}`;
            }
        }

        return match;
    });
}

/**
 * Compiles a Jinja2 SQL template with the given context
 * @param template The template text
 * @param context Variables available in the template
 * @returns The compiled SQL or an error message
 */
export function renderTemplate(template: string, context: Record<string, unknown>): TemplateRenderResult {
    try {
        const sql = getEnvironment().renderString(adaptJinjaToNunjucks(template), context);
        return { sql };
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        return { sql: '', error: message.replace(/^\(unknown path\)\s*/, '').replace(/\s+/g, ' ').trim() };
    }
}
