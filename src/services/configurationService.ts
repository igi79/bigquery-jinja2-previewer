import * as vscode from 'vscode';

/**
 * Configuration section of the extension
 */
export const CONFIG_SECTION = 'bigqueryJinja2Previewer';

/**
 * Base variables passed to every Jinja2 template
 */
export interface TemplateDefaultsConfig {
    project?: string;
    dataset?: string;
    year?: string;
    c?: string;
}

/**
 * Configuration interface for BigQuery Jinja2 Previewer settings
 */
export interface BigQueryPreviewerConfig {
    authMode: string;
    serviceAccountKeyPath: string;
    scanWarningThresholdMB: number;
    autoRunOnSave: boolean;
    autoRunOnChange: boolean;
    autoRunOnOpen: boolean;
    enableStatusBar: boolean;
    enableNotifications: boolean;
    showScanWarnings: boolean;
    changeDebounceDelayMs: number;
    trackDryRuns: boolean;
    enableJinja: boolean;
    templateDefaults: TemplateDefaultsConfig;
    templateParams: Record<string, unknown>;
}

/**
 * Gets all configuration settings for the extension
 * @returns Configuration object with all BigQuery Jinja2 Previewer settings
 */
export function getConfiguration(): BigQueryPreviewerConfig {
    const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
    
    return {
        authMode: config.get<string>('authMode', 'adc'),
        serviceAccountKeyPath: config.get<string>('serviceAccountKeyPath', ''),
        scanWarningThresholdMB: config.get<number>('scanWarningThresholdMB', 100),
        autoRunOnSave: config.get<boolean>('autoRunOnSave', true),
        autoRunOnChange: config.get<boolean>('autoRunOnChange', true),
        autoRunOnOpen: config.get<boolean>('autoRunOnOpen', true),
        enableStatusBar: config.get<boolean>('enableStatusBar', true),
        enableNotifications: config.get<boolean>('enableNotifications', false),
        showScanWarnings: config.get<boolean>('showScanWarnings', true),
        changeDebounceDelayMs: config.get<number>('changeDebounceDelayMs', 1500),
        trackDryRuns: config.get<boolean>('trackDryRuns', false),
        enableJinja: config.get<boolean>('enableJinja', true) ?? true,
        templateDefaults: config.get<TemplateDefaultsConfig>('templateDefaults', {}) ?? {},
        templateParams: config.get<Record<string, unknown>>('templateParams', {}) ?? {},
    };
}
