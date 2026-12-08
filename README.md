# BigQuery Jinja2 Previewer

[![GitHub Repository](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/igi79/bigquery-jinja2-previewer)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

BigQuery Jinja2 Previewer is a Visual Studio Code extension that helps developers analyze BigQuery SQL files before execution. It performs a **dry run** of the query using the BigQuery API to detect potential issues such as high data scan volume and query errors — without actually executing the query. This tool enables safer and more cost-aware SQL development directly from within VS Code.

SQL files that are **Jinja2 templates** are compiled before the dry run, using the `params` from the orchestration JSON files in the same folder.

This extension is a fork of [BigQuery Previewer](https://github.com/ashababnoor/bigquery-previewer) by Ahmed Shabab Noor.

## Features

- **Dry Run Execution**: Analyze BigQuery SQL files without executing them.
- **Scan Estimation**: Fetch and display the total estimated bytes scanned by the query.
- **Error Detection**: Identify syntax or semantic errors in queries.
- **Jinja2 Templates**: SQL files with `{{ }}`, `{% %}` or `{# #}` are compiled before the dry run, with variables taken from orchestration files (see [Jinja2 Templates](#jinja2-templates)).
- **Selection Analysis**: Select specific parts of SQL files for targeted analysis.
- **Interactive UI Controls**:
  - Start/pause analysis via status bar button or command palette
  - Interactive result display with options to pause or hide results
  - Hover over messages for detailed information
- **Multiple Triggering Mechanisms**:
  - Analyze queries manually via Command Palette
  - Set custom keyboard shortcuts for quick analysis
  - Automatically analyze on file save
  - Automatically analyze on file content changes (with configurable debounce delay)
  - Automatically analyze when opening SQL files
  - Automatically analyze selected text after selection stabilizes (with configurable delay)
- **Intelligent Analysis**: 
  - Avoids redundant analysis of unchanged content within a specified time window
  - Cancels pending selection analysis if selection changes
- **Status Bar Integration**: 
  - Real-time feedback with color coding (green for success, yellow for warnings, red for errors)
  - Visual distinction between full-file analysis and selection-based analysis
  - Automatic data size formatting (KB, MB, GB, or TB as appropriate)
- **Configurable Settings**: Customize thresholds, toggle features, and control automatic analysis behavior.

## Requirements

- Google Cloud SDK installed and authenticated (`gcloud auth application-default login`) or a service account JSON key file.
- VS Code version 1.99.0 or higher.
- Node.js and npm (for development only).

## Installation

### From VSIX File
1. Download the `.vsix` file from the repository releases.
2. In VS Code, go to the Extensions view (`Ctrl+Shift+X` or `Cmd+Shift+X` on macOS). Click on the "..." menu at the top-right of the Extensions panel and select "Install from VSIX...".
3. **OR**, open the Command Palette (`Ctrl+Shift+P` or `Cmd+Shift+P` on macOS) and type `Extensions: Install from VSIX...`.
4. Select the downloaded `.vsix` file and install.

### Manual Build
1. Clone the repository.
2. Run `npm install` to install dependencies.
3. Run `npm run package` to build the extension.
4. The `.vsix` file will be generated in the project root.

## Usage

### Basic Usage
1. Open a `.sql` file in VS Code.
2. Click the "BigQuery Jinja2 Previewer" button in the status bar or run the command "BigQuery Jinja2 Previewer: Start" from the Command Palette to activate the extension.
3. The extension will then analyze your SQL files according to your configuration settings.
4. View the results in the status bar (scan size, warnings, or errors).
5. Click on the result in the status bar to access options to pause the extension or hide the result.

### Starting and Pausing the Extension
- The extension starts in a paused state to avoid unnecessary API calls.
- To start analysis: Click the "BigQuery Jinja2 Previewer" button in the status bar or run the "BigQuery Jinja2 Previewer: Start" command.
- To pause analysis: Click the "BigQuery Jinja2 Previewer" button or run the "BigQuery Jinja2 Previewer: Pause" command.
- When paused, no automatic analysis will run, saving API calls and resources.

### Interactive Status Bar
- **Control Button**: Shows the current state of the extension (active or paused) and allows toggling between states.
- **Result Display**: Shows analysis results with color coding and intuitive icons
- **Result Options**: Click on any result to access a context-aware menu with relevant options:
  - When active: Option to pause the extension
  - When paused: Option to start the extension
  - Option to hide the current result (only shown when results are visible)

### Manual Analysis
- Run the command `BigQuery Jinja2 Previewer: Analyze Query` from the Command Palette (`Cmd+Shift+P` or `Ctrl+Shift+P`).
- If the extension is paused, you'll be prompted to activate it first.
- **Selection Analysis**: When you select a portion of your SQL file, only the selected text will be analyzed instead of the entire file. The status bar will show a "Selection:" prefix to indicate partial analysis.
- Customize a keyboard shortcut for frequent use.

### Automatic Analysis
When the extension is active, it analyzes SQL files:
- When opening a SQL file (if `autoRunOnOpen` is enabled)
- When saving a SQL file (if `autoRunOnSave` is enabled)
- When making changes to a SQL file (if `autoRunOnChange` is enabled)
- If you have text selected, automatic analysis will use your current selection

These automatic behaviors can be enabled or disabled in settings.

## Jinja2 Templates

When a SQL file contains Jinja2 placeholders, the extension compiles it before sending it to BigQuery. The status bar shows a `$(symbol-variable)` icon for compiled templates, and its tooltip lists the params used.

### Where the variables come from

The extension reads every `*.json` file in the **same folder** as the SQL file and looks for orchestration steps that refer to it (any property of the step, such as `create` or `upsert`, whose value is the SQL file name):

```json
{
    "method": "upsert",
    "table": "product_traffic_ga4",
    "create": "product_traffic_ga4_create.sql",
    "params": {
        "country": "",
        "date_limit": "date_sub(date_trunc(current_date, year), interval 1 year)"
    }
}
```

Sub-orchestrations are resolved the same way the orchestration runner does it: a step with `"method": "orchestration"` loads `filename` (or `<c>_<filename>` if it exists) and deep-merges its `override` into it, so `override.params` replace the sub-orchestration's own `params`:

```json
{
    "method": "parallel_group",
    "steps": [
        {
            "method": "orchestration",
            "filename": "product_traffic_ga4.json",
            "override": {
                "table": "product_traffic_152380132",
                "params": { "country": "'CZ'" }
            }
        },
        {
            "method": "orchestration",
            "filename": "product_traffic_ga4.json",
            "override": {
                "table": "product_traffic_309179189",
                "params": { "country": "'SK'" }
            }
        }
    ]
}
```

Files that are used as sub-orchestrations by another file in the folder are not read on their own, so in the example above `{{ country }}` compiles to `'CZ'` (first step), not to the empty default. Each step that uses the SQL file is a **template context**; when there are several, the first one is used and the status bar shows its table name.

The template variables are, in order of precedence (later wins):

1. `project` (name of the SQL file's grandparent folder), `dataset` (name of its folder), `year` (current year), `c` (`cz`), `parent` (the previous step's table in a `serial_group`, otherwise `root`) and `unions` (`{}`). Override them with `bigqueryJinja2Previewer.templateDefaults`.
2. `bigqueryJinja2Previewer.templateParams`, like the runner's `--params`.
3. The step's `params` (after overrides). A param whose value is `null` keeps the value from `templateParams`.

If no orchestration step refers to the SQL file, the template is compiled with variables 1 and 2 only.

### Commands

- **BigQuery Jinja2 Previewer: Select Template Context**: choose which orchestration step's params to compile with (for example `'CZ'` or `'SK'`). The choice is kept until the file is closed.
- **BigQuery Jinja2 Previewer: Show Compiled SQL**: open the compiled SQL (of the selection, if any) next to the template.

Both are also available from the menu that opens when you click the result in the status bar.

### Notes

- Templates are compiled with [Nunjucks](https://mozilla.github.io/nunjucks/), which is largely compatible with Jinja2. The Jinja2 constructs `{% for x in items if condition %}`, `dict.items()` in loops, the `max`, `min` and `d` filters and `None`/`True`/`False` are supported as well. Python methods called on values (for example `.upper()`) are not.
- BigQuery error line numbers refer to the compiled SQL; use **Show Compiled SQL** to find the line.
- SQL modifiers applied by the runner (for example the `ga4_create` strategy that defines `ga4table`) are not applied, so the compiled SQL is the template body only.

## Extension Settings

This extension contributes the following settings:

| Setting | Description | Default |
|---------|-------------|---------|
| `bigqueryJinja2Previewer.authMode` | Authentication mode for BigQuery (`"adc"` or `"service_account"`) | `"adc"` |
| `bigqueryJinja2Previewer.serviceAccountKeyPath` | Path to service account key file | `""` |
| `bigqueryJinja2Previewer.showScanWarnings` | Enable or disable scan warnings | `true` |
| `bigqueryJinja2Previewer.scanWarningThresholdMB` | Threshold for scan size warnings (MB) | `100` |
| `bigqueryJinja2Previewer.enableStatusBar` | Show analysis results in the status bar | `true` |
| `bigqueryJinja2Previewer.enableNotifications` | Show notifications for analysis results | `false` |
| `bigqueryJinja2Previewer.autoRunOnOpen` | Automatically analyze query when opening a SQL file | `true` |
| `bigqueryJinja2Previewer.autoRunOnSave` | Automatically analyze query when saving file | `true` |
| `bigqueryJinja2Previewer.autoRunOnChange` | Automatically analyze query when file content changes | `true` |
| `bigqueryJinja2Previewer.changeDebounceDelayMs` | Delay in milliseconds before analyzing after changes | `3000` |
| `bigqueryJinja2Previewer.trackDryRuns` | Track the number and timing of dry run operations | `false` |
| `bigqueryJinja2Previewer.enableJinja` | Compile Jinja2 templates before the dry run | `true` |
| `bigqueryJinja2Previewer.templateDefaults` | Override the base variables `project`, `dataset`, `year` and `c` | `{}` |
| `bigqueryJinja2Previewer.templateParams` | Extra variables for every template; orchestration `params` take precedence | `{}` |

## Authentication

### Application Default Credentials (ADC)
Use the Google Cloud SDK to authenticate:
```bash
gcloud auth application-default login
```

After authenticating, set a project ID using:
```bash
gcloud config set project YOUR_PROJECT_ID
```
This will allow the extension to use your default credentials for BigQuery API calls.

### Service Account
1. Create a service account with appropriate BigQuery permissions
2. Generate and download a JSON key file
3. Set the path to the key file in the extension settings

## Known Issues

- Ensure the Google Cloud SDK is properly configured for ADC authentication.
- Service account key files must be accessible and correctly specified in settings.
- VS Code must have permission to access the key file location.

## Release Notes

Check out the [CHANGELOG](CHANGELOG.md) for detailed release notes.

### 2.0.0

- Renamed to BigQuery Jinja2 Previewer (command IDs `bigquery-jinja2-previewer.*`, settings `bigqueryJinja2Previewer.*`)
- Jinja2 SQL templates are compiled before the dry run, with params from orchestration files
- New commands: Select Template Context, Show Compiled SQL

### 1.0.0 - April 2025

- Initial release with dry run, scan estimation, and error detection features
- Automatic analysis on file save, file changes, and file open
- Status bar integration with color-coded feedback
- Configurable settings for thresholds and behavior

## Development

- Extension built with TypeScript and VS Code Extension API
- Uses Google Cloud BigQuery SDK for dry run analysis
- Comprehensive test suite using Mocha and Sinon
