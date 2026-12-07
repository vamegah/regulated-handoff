import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const checks = [];

function check(label, condition, detail = '') {
  checks.push({ label, passed: Boolean(condition), detail });
  if (!condition) failures.push(`${label}${detail ? `: ${detail}` : ''}`);
}

const manifest = fs.readFileSync(path.join(root, 'manifest.yml'), 'utf8');
const indexSource = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');
const resolverSource = fs.readFileSync(path.join(root, 'src/resolvers/index.js'), 'utf8');
const prompt = fs.readFileSync(
  path.join(root, 'resources/agent/prompts/expert-handover-agent.txt'),
  'utf8'
);

// Confirm all declared resource paths exist before Forge packaging.
const resourcePaths = [...manifest.matchAll(/^\s+path:\s*(.+)\s*$/gm)]
  .map((match) => match[1].trim());
for (const resourcePath of resourcePaths) {
  check(
    `Manifest resource exists: ${resourcePath}`,
    fs.existsSync(path.join(root, resourcePath))
  );
}

// Check every Forge function handler resolves to an exported backend symbol.
const handlers = [...manifest.matchAll(/^\s+handler:\s*index\.([A-Za-z0-9_]+)\s*$/gm)]
  .map((match) => match[1]);
for (const handler of handlers) {
  const exported = new RegExp(`export\\s+(?:async\\s+)?function\\s+${handler}\\s*\\(`);
  const reExported = new RegExp(`export\\s*\\{[^}]*\\b${handler}\\b[^}]*\\}`);
  check(`Forge handler is exported: ${handler}`, exported.test(indexSource) || reExported.test(indexSource));
}

// Ensure the Rovo agent only references action keys declared in the manifest.
const actionBlock = manifest.split(/^  action:\s*$/m)[1]?.split(/^  function:\s*$/m)[0] || '';
const actionKeys = new Set(
  [...actionBlock.matchAll(/^    - key:\s*([a-z0-9-]+)\s*$/gm)]
    .map((match) => match[1])
);
const agentBlock = manifest.split(/^  rovo:agent:\s*$/m)[1]?.split(/^  rovo:mcp:\s*$/m)[0] || '';
const agentActionsBlock = agentBlock.split(/^      actions:\s*$/m)[1] || '';
const agentActionKeys = [...agentActionsBlock.matchAll(/^        - ([a-z0-9-]+)\s*$/gm)]
  .map((match) => match[1]);
for (const actionKey of agentActionKeys) {
  check(`Rovo action is declared: ${actionKey}`, actionKeys.has(actionKey));
}

check(
  'Recovery preview action is wired',
  actionKeys.has('preview-handover-recovery') &&
    /index\.previewHandoverRecovery/.test(manifest) &&
    /export\s+async\s+function\s+previewHandoverRecovery\s*\(/.test(indexSource)
);
check(
  'Prompt uses registered Confluence publish action',
  prompt.includes('publish-handover') && !prompt.includes('publish-handover-to-confluence')
);
check(
  'Prompt uses the tailored interview profile and keeps confirmed regulation tags',
  prompt.includes('interviewProfile') &&
    prompt.includes('interviewProfile.regulationTags') &&
    /DEFAULT QUESTIONS/.test(prompt)
);
check(
  'Context query returns the interview profile',
  /selectInterviewProfile/.test(indexSource) &&
    /interviewProfile/.test(indexSource) &&
    /interviewProfile/.test(manifest)
);
check(
  'Recovery instructions require explicit confirmation',
  /explicitly confirm/i.test(prompt) &&
    /synchronize-handover-to-confluence/.test(prompt)
);
check(
  'Resolver exposes project operational event feed',
  /getProjectOperationalEvents/.test(resolverSource) &&
    /listProjectOperationalEvents/.test(resolverSource)
);
check(
  'Operational event feed supports continuation cursors',
  /nextCursor/.test(fs.readFileSync(path.join(root, 'src/services/operational-events.js'), 'utf8')) &&
    /operationalEventsCursor/.test(fs.readFileSync(path.join(root, 'src/frontend/governance.jsx'), 'utf8'))
);

// Parse all backend JavaScript and JSX source files for syntax errors.
const sourceFiles = [
  'src/index.js',
  'src/domain/handover.js',
  'src/domain/draft.js',
  'src/domain/revision.js',
  'src/domain/record-mutations.js',
  'src/domain/confluence-sync.js',
  'src/domain/confluence-content.js',
  'src/domain/issue-transition.js',
  'src/domain/governance-status.js',
  'src/domain/governance-dashboard.js',
  'src/domain/governance-ui.js',
  'src/services/project-issue-search.js',
  'src/services/jira-issue-properties.js',
  'src/services/issue-panel-drafts.js',
  'src/services/capture-requests.js',
  'src/services/issue-classification.js',
  'src/domain/capture-request.js',
  'src/domain/form-input.js',
  'src/domain/invocation-context.js',
  'src/domain/panel-view.js',
  'src/domain/governance-overview.js',
  'src/domain/interview-profiles.js',
  'src/resolvers/index.js',
  'src/services/confluence.js',
  'src/services/operational-events.js',
  'src/triggers/issue-updated.js',
];
for (const relativePath of sourceFiles) {
  const result = spawnSync(process.execPath, ['--check', relativePath], {
    cwd: root,
    encoding: 'utf8',
  });
  check(
    `JavaScript syntax: ${relativePath}`,
    result.status === 0,
    result.stderr?.trim() || result.stdout?.trim() || ''
  );
}

for (const item of checks) {
  process.stdout.write(`${item.passed ? 'PASS' : 'FAIL'} ${item.label}\n`);
  if (item.detail && !item.passed) process.stdout.write(`  ${item.detail}\n`);
}

process.stdout.write(`\n${checks.filter((item) => item.passed).length}/${checks.length} checks passed.\n`);
if (failures.length) process.exitCode = 1;
