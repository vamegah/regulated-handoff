import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

import * as backend from '../src/index.js';

// One test file that fails when manifest.yml, the backend exports, the Rovo
// prompt, and the frontend entry files drift apart. Forge reports most of
// these mistakes only at deploy time or when a user first runs the feature.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = yaml.load(fs.readFileSync(path.join(root, 'manifest.yml'), 'utf8'));
const modules = manifest.modules;
const prompt = fs.readFileSync(
  path.join(root, 'resources/agent/prompts/expert-handover-agent.txt'),
  'utf8'
);
// All backend source (not the frontend), because inputs are read in domain code.
function listJsFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'frontend' ? [] : listJsFiles(fullPath);
    return entry.name.endsWith('.js') ? [fullPath] : [];
  });
}
const backendSource = listJsFiles(path.join(root, 'src'))
  .map((file) => fs.readFileSync(file, 'utf8'))
  .join('\n');

const actions = modules.action;

// Every UI Kit module type in the manifest. A new one must be added here so
// its resource and resolver are checked.
const UI_MODULE_TYPES = ['jira:issuePanel', 'jira:projectPage', 'jira:issueContext'];
const actionKeys = actions.map((action) => action.key);
const functionByKey = new Map(modules.function.map((fn) => [fn.key, fn]));

test('manifest function handlers are exported by src/index.js', () => {
  assert.ok(modules.function.length > 0);

  for (const fn of modules.function) {
    const match = /^index\.([A-Za-z0-9_]+)$/.exec(fn.handler);
    assert.ok(match, `${fn.key} handler must look like index.<export>`);
    assert.equal(
      typeof backend[match[1]],
      'function',
      `${fn.key} points at index.${match[1]}, which is not an exported function`
    );
  }
});

test('function keys are unique and every module function exists', () => {
  const keys = modules.function.map((fn) => fn.key);
  assert.equal(new Set(keys).size, keys.length);

  for (const action of actions) {
    assert.ok(functionByKey.has(action.function), `action ${action.key} uses unknown function ${action.function}`);
  }

  for (const trigger of modules.trigger) {
    assert.ok(functionByKey.has(trigger.function), `trigger ${trigger.key} uses unknown function`);
  }

  for (const panel of modules['jira:issuePanel']) {
    assert.ok(functionByKey.has(panel.resolver.function), 'issue panel resolver function is unknown');
  }
});

test('action keys are unique, kebab-case, and described for the agent', () => {
  assert.equal(new Set(actionKeys).size, actionKeys.length);

  for (const action of actions) {
    assert.match(action.key, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(String(action.description).trim().length > 40, `${action.key} needs a useful description`);
    assert.ok(['GET', 'CREATE', 'UPDATE', 'DELETE', 'TRIGGER'].includes(action.actionVerb));
  }
});

test('the agent can call every declared action and nothing else', () => {
  const agent = modules['rovo:agent'][0];

  assert.deepEqual([...agent.actions].sort(), [...actionKeys].sort());
});

test('the MCP server only exposes declared read-only actions', () => {
  for (const server of modules['rovo:mcp']) {
    assert.ok(server.tools.length > 0);

    for (const tool of server.tools) {
      const action = actions.find((candidate) => candidate.key === tool);
      assert.ok(action, `MCP tool ${tool} is not a declared action`);
      assert.equal(action.actionVerb, 'GET', `MCP tool ${tool} must be read-only`);
    }
  }
});

test('the agent prompt names every action it may call', () => {
  for (const key of actionKeys) {
    assert.ok(prompt.includes(key), `prompt never mentions ${key}`);
  }
});

test('the agent prompt only names actions that exist', () => {
  const mentioned = new Set(
    prompt.match(/\b(?:[a-z]+-)+[a-z]+\b/g)?.filter((word) =>
      /^(capture|query|publish|review|revise|preview|synchronize)-/.test(word)
    )
  );

  for (const word of mentioned) {
    assert.ok(actionKeys.includes(word), `prompt names ${word}, which is not an action`);
  }
});

test('the agent prompt handles every flag the query action returns', () => {
  // The agent only reacts to flags the prompt names. A flag the backend
  // returns but the prompt ignores is silently treated as success.
  for (const flag of ['captureRequired', 'hasHandover', 'interviewProfile', 'issueNotFound']) {
    assert.ok(prompt.includes(flag), `prompt never mentions ${flag}`);
  }
  assert.match(prompt, /Never guess an issue key/);
});

test('the agent prompt resource resolves to a file', () => {
  const agent = modules['rovo:agent'][0];
  const match = /^resource:([^;]+);(.+)$/.exec(agent.prompt);

  assert.ok(match, 'prompt must use resource:<key>;<path>');

  const resource = manifest.resources.find((item) => item.key === match[1]);
  assert.ok(resource, `resource ${match[1]} is not declared`);
  assert.ok(fs.existsSync(path.join(root, resource.path, match[2])));
});

test('every declared resource path exists and every module resource is declared', () => {
  const resourceKeys = new Set(manifest.resources.map((item) => item.key));

  for (const resource of manifest.resources) {
    assert.ok(fs.existsSync(path.join(root, resource.path)), `${resource.path} is missing`);
  }

  for (const moduleType of UI_MODULE_TYPES) {
    for (const item of modules[moduleType] ?? []) {
      assert.ok(resourceKeys.has(item.resource), `${item.key} uses undeclared resource ${item.resource}`);
    }
  }
});

test('manifest action inputs are read by the backend', () => {
  // Every declared input must appear as a payload property somewhere in the
  // backend. An input nobody reads is a typo or leftover that the agent would
  // still ask the user to supply.
  for (const action of actions) {
    for (const inputName of Object.keys(action.inputs ?? {})) {
      const read = new RegExp(`\\b${inputName}\\b`).test(backendSource);

      assert.ok(read, `${action.key} declares input ${inputName}, but no backend source uses it`);
    }
  }
});

test('action descriptions stay within the Forge limit', () => {
  // `forge lint` rejects an action description of 255 characters or more once the newline is counted. YAML folded
  // scalars (">") add a trailing newline, so stay one character under it (a 255-character description failed lint).
  for (const action of actions) {
    const length = String(action.description).trim().length;

    assert.ok(length <= 254, `${action.key} description is ${length} characters; keep it at 254 or fewer`);

    for (const [name, input] of Object.entries(action.inputs ?? {})) {
      const inputLength = String(input.description ?? '').trim().length;
      assert.ok(inputLength <= 254, `${action.key}.${name} description is ${inputLength} characters`);
    }
  }
});

test('required inputs are documented for the agent', () => {
  for (const action of actions) {
    for (const [name, input] of Object.entries(action.inputs ?? {})) {
      assert.ok(String(input.description ?? '').trim().length > 10, `${action.key}.${name} needs a description`);
      assert.ok(['string', 'integer'].includes(input.type), `${action.key}.${name} has an unexpected type`);
    }
  }
});

test('every UI module whose page calls invoke() has a resolver', () => {
  // The governance page called invoke() without a resolver on its module, so
  // the operational event feed always showed as unavailable on the live site.
  const resourcePath = new Map(manifest.resources.map((item) => [item.key, item.path]));

  for (const moduleType of UI_MODULE_TYPES) {
    for (const item of modules[moduleType] ?? []) {
      const source = fs.readFileSync(path.join(root, resourcePath.get(item.resource)), 'utf8');

      if (/\binvoke\(/.test(source)) {
        assert.ok(item.resolver?.function, `${item.key} calls invoke() but has no resolver`);
        assert.ok(functionByKey.has(item.resolver.function), `${item.key} resolver function is unknown`);
      }
    }
  }
});

test('the Rovo buttons open the agent declared in the manifest', async () => {
  const { ROVO_AGENT } = await import('../src/domain/panel-view.js');
  const agent = modules['rovo:agent'][0];

  // rovo.open needs both the key and the name to find the Forge agent.
  assert.equal(ROVO_AGENT.key, agent.key);
  assert.equal(ROVO_AGENT.name, agent.name);
});

test('every resolver function a page invokes is defined by the resolver', () => {
  const resolverSource = fs.readFileSync(path.join(root, 'src/resolvers/index.js'), 'utf8');
  const defined = new Set([...resolverSource.matchAll(/resolver\.define\(\s*'([^']+)'/g)].map((match) => match[1]));

  for (const file of ['src/frontend/index.jsx', 'src/frontend/governance.jsx', 'src/frontend/context.jsx']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');

    for (const [, key] of source.matchAll(/invoke\(\s*'([^']+)'/g)) {
      assert.ok(defined.has(key), `${file} invokes ${key}, which the resolver does not define`);
    }
  }
});

test('the trigger listens only for issue updates and ignores its own writes', () => {
  assert.equal(modules.trigger.length, 1);
  assert.deepEqual(modules.trigger[0].events, ['avi:jira:updated:issue']);
  assert.equal(modules.trigger[0].filter.ignoreSelf, true);
});

test('scopes stay within the set the code needs', () => {
  // Any new scope forces a major version and a new admin approval. Update this
  // list on purpose when a feature genuinely needs one.
  assert.deepEqual([...manifest.permissions.scopes].sort(), [
    'read:issue.property:jira',
    'read:jira-work',
    'read:page:confluence',
    'storage:app',
    'write:issue.property:jira',
    'write:page:confluence',
  ]);
  assert.equal(manifest.permissions.external, undefined, 'the app must not declare egress');
});

test('the Rovo module tag and runtime are set', () => {
  assert.ok(manifest.app.rovo.tag);
  assert.match(manifest.app.runtime.name, /^nodejs\d+\.x$/);
});
