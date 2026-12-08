import * as vscode from 'vscode';
import { performDryRun } from './bigQueryService';
import { getConfiguration } from './configurationService';
import { updateStatusBar } from '../ui/statusBarManager';
import { isEligibleForAnalysis, hasDocumentChanged } from '../utils/documentUtils';
import { formatDataSize } from '../utils/formatters';
import { compileQuery, describeCompilation } from './compileService';

// Analysis state tracking
let isRunning = false;
let lastRunTime: number | null = null;
let lastFullErrorMessage: string | null = null;

// Constants for timing
const defaultWaitTimeUntilNextRun: number = 5000; // 5 seconds
const waitTimeUntilNextRunForOnChange: number = 10000; // 10 seconds for onChange event

/**
 * Analyzes a SQL query for BigQuery scanning impact
 * @param document The document containing the query to analyze
 * @param editor Optional editor to analyze selection within document
 * @param waitTimeUntilNextRun Optional override for the minimum time between analyses
 * @param force Analyze even if the document has not changed (e.g. after switching the template context)
 */
export async function analyzeQuery(
    document: vscode.TextDocument, 
    editor?: vscode.TextEditor, 
    waitTimeUntilNextRun?: number,
    force = false
): Promise<void> {
    // Guard clause to check if the document is available
    if (!document) {
        vscode.window.showErrorMessage('No active editor found. Please open a .sql file to analyze.');
        return;
    }

    // Prevent concurrent execution - if an analysis is already running, skip this one
    if (isRunning) {
        console.log('Analysis already in progress, skipping.');
        return;
    }

    const config = getConfiguration();
    const currentTime = Date.now();
    const waitTimeToUse = waitTimeUntilNextRun ?? defaultWaitTimeUntilNextRun;
    const waitTimeElapsed = lastRunTime && (currentTime - lastRunTime > waitTimeToUse);
    const isDocumentChanged = hasDocumentChanged(document);

    if (!force && !waitTimeElapsed && !isDocumentChanged) {
        console.log('Skipping analysis as wait time has not elapsed and document has not changed.');
        return;
    }

    if (!config.enableStatusBar && !config.enableNotifications) {
        vscode.window.showWarningMessage('Both status bar and notifications are disabled. Please enable at least one to receive feedback. Query analysis not performed.');
        return;
    }

    // Mark as running to prevent concurrent execution
    isRunning = true;
    
    try {
        if (isEligibleForAnalysis(document)) {
            if (config.enableStatusBar) {
                updateStatusBar('Analyzing...', 
                    new vscode.ThemeColor('statusBarItem.foreground'),
                    new vscode.ThemeColor('statusBarItem.prominentBackground'));
            } else {
                vscode.window.showInformationMessage('Analyzing BigQuery SQL file...');
            }

            // Check if there's a selection in the editor
            let query = document.getText();
            let isSelectionAnalysis = false;
            
            // If editor is provided and has a non-empty selection, use the selected text
            if (editor && !editor.selection.isEmpty) {
                const selectedText = document.getText(editor.selection);
                if (selectedText.trim().length > 0) {
                    query = selectedText;
                    isSelectionAnalysis = true;
                }
            }

            // If the query is empty, skip analysis
            if (query == null || query.trim().length === 0) {
                console.log('No query to analyze. Skipping analysis.');
                return;
            }

            // Compile Jinja2 templates using params from the orchestration files next to the SQL file
            const compiled = await compileQuery(document, query);
            const compilationInfo = describeCompilation(compiled);
            const templatePrefix = compiled.isTemplate ? '$(symbol-variable) ' : '';
            const withInfo = (message: string) => compilationInfo ? `${message}\n\n${compilationInfo}` : message;

            if (compiled.error) {
                lastFullErrorMessage = `Jinja2 template error: ${compiled.error}`;
                showError(config.enableStatusBar, `${templatePrefix}Template error: ${truncate(compiled.error)}`, withInfo(lastFullErrorMessage));
                lastRunTime = Date.now();
                return;
            }

            if (compiled.sql.trim().length === 0) {
                console.log('Compiled query is empty. Skipping analysis.');
                if (config.enableStatusBar) {
                    updateStatusBar(`${templatePrefix}Compiled query is empty`,
                        new vscode.ThemeColor('statusBarItem.warningForeground'),
                        new vscode.ThemeColor('statusBarItem.warningBackground'),
                        withInfo('The template compiled to an empty query.'));
                }
                return;
            }

            const { scannedBytes, errors } = await performDryRun(compiled.sql);

            if (errors.length > 0) {
                lastFullErrorMessage = errors.join('; ');
                if (compiled.isTemplate) {
                    lastFullErrorMessage += ' (line numbers refer to the compiled SQL)';
                }
                showError(config.enableStatusBar, `${templatePrefix}Error: ${truncate(lastFullErrorMessage)}`, withInfo(lastFullErrorMessage));
            } else {
                // No errors, proceed with success or warning message
                lastFullErrorMessage = null;
                
                const formattedScanSize = formatDataSize(scannedBytes);
                
                // Use MB for threshold comparison but display in appropriate unit
                const mbThresholdInBytes = config.scanWarningThresholdMB * 1024 * 1024;

                const selectionPrefix = isSelectionAnalysis ? '$(selection) Selection: ' : '';
                const variantSuffix = compiled.variant && compiled.variantCount > 1 ? ` [${compiled.variant.label}]` : '';
                
                if (config.showScanWarnings && scannedBytes > mbThresholdInBytes) {
                    const fullWarningMessage = `Estimated scan size: ${formattedScanSize} exceeds the threshold of ${formatDataSize(mbThresholdInBytes)}.`;
                    // Make status bar more informative by including threshold information
                    const shortWarningMessage = `${selectionPrefix}${templatePrefix}$(warning) Scan: ${formattedScanSize} (> ${formatDataSize(mbThresholdInBytes)})${variantSuffix}`;
                    
                    if (config.enableStatusBar) {
                        updateStatusBar(
                            shortWarningMessage, 
                            new vscode.ThemeColor('statusBarItem.warningForeground'),
                            new vscode.ThemeColor('statusBarItem.warningBackground'),
                            withInfo(fullWarningMessage) // Pass full message as tooltip
                        );
                    } else {
                        vscode.window.showWarningMessage(fullWarningMessage);
                    }
                } else {
                    const fullSuccessMessage = `Estimated scan size: ${formattedScanSize}.`;
                    const shortSuccessMessage = `${selectionPrefix}${templatePrefix}$(pass-filled) Scan: ${formattedScanSize}${variantSuffix}`;
                    
                    if (config.enableStatusBar) {
                        // Use consistent updateStatusBar function with green text
                        updateStatusBar(
                            shortSuccessMessage, 
                            new vscode.ThemeColor('bigqueryJinja2Previewer.successForeground'),
                            undefined, // No background color
                            withInfo(fullSuccessMessage) // Pass full message as tooltip
                        );
                    } else {
                        vscode.window.showInformationMessage(fullSuccessMessage);
                    }
                }
            }
        }

        lastRunTime = Date.now();
    } finally {
        // Always reset running state even if an error occurs
        isRunning = false;
    }
}

/**
 * Truncates a message for display in the status bar
 */
function truncate(message: string, maxLength = 50): string {
    return message.length > maxLength ? message.substring(0, maxLength) + '...' : message;
}

/**
 * Shows an error in the status bar or as a notification
 */
function showError(useStatusBar: boolean, shortMessage: string, fullMessage: string): void {
    if (useStatusBar) {
        updateStatusBar(shortMessage,
            new vscode.ThemeColor('statusBarItem.errorForeground'),
            new vscode.ThemeColor('statusBarItem.errorBackground'),
            fullMessage // Pass full message as tooltip
        );
    } else {
        vscode.window.showErrorMessage(`Query analysis failed: ${fullMessage}`);
    }
}

/**
 * Gets the last error message from query analysis
 * @returns The last error message or null if no errors
 */
export function getLastErrorMessage(): string | null {
    return lastFullErrorMessage;
}

/**
 * Resets the error message state 
 */
export function resetErrorMessage(): void {
    lastFullErrorMessage = null;
}

/**
 * Gets the last run time of query analysis
 * @returns The timestamp of the last analysis run or null
 */
export function getLastRunTime(): number | null {
    return lastRunTime;
}

/**
 * Resets the analysis state
 */
export function resetAnalysisState(): void {
    lastRunTime = null;
    lastFullErrorMessage = null;
    isRunning = false;
}