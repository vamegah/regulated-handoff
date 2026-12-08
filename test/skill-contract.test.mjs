import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

import { HANDOVER_SECTIONS } from '../src/domain/handover.js';

// The skill file for third-party agents describes the app's MCP tool. These
// checks fail when the manifest or the tool's response changes and the skill
// file is not updated with it.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillPath = path.join(root, 'skills/expert-handover-context/SKILL.md');
const skill = fs.readFileSync(skillPath, 'utf8');
const manifest = yaml.load(fs.readFileSync(path.join(root, 'manifest.yml'), 'utf8'));
const indexSource = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');

function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  assert.ok(match, 'SKILL.md must start with YAML frontmatter');
  return yaml.load(match[1]);
}

test('the skill has a valid name and a useful description', () => {
  const meta = frontmatter(skill);

  assert.match(meta.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.equal(meta.name, path.basename(path.dirname(skillPath)));
  assert.ok(meta.description.length > 80 && meta.description.length <= 1024);
});

test('the endpoint uses this app ID', () => {
  const appId = manifest.app.id.replace('ari:cloud:ecosystem::app/', '');

  assert.ok(skill.includes(`https://mcp.atlassian.com/forge/${appId}`));
  // Every Forge MCP URL in the file must be this app's.
  for (const [, id] of skill.matchAll(/mcp\.atlassian\.com\/forge\/([0-9a-f-]+)/g)) {
    assert.equal(id, appId);
  }
});

test('the skill names exactly the tools the MCP module exposes', () => {
  const tools = manifest.modules['rovo:mcp'].flatMap((server) => server.tools);

  for (const tool of tools) {
    assert.ok(skill.includes(`\`${tool}\``), `skill does not mention ${tool}`);
  }

  const actionKeys = manifest.modules.action.map((action) => action.key);
  const mentioned = [...skill.matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)]
    .map((match) => match[1])
    .filter((word) => actionKeys.includes(word));

  for (const word of mentioned) {
    assert.ok(tools.includes(word), `skill mentions ${word}, which the MCP server does not expose`);
  }
});

test('the response fields in the skill are the ones the tool returns', () => {
  const body = indexSource.slice(
    indexSource.indexOf('export async function queryExpertContext'),
    indexSource.indexOf('async function checkProjectAdminPermission')
  );

  for (const field of ['success', 'issueNotFound', 'hasHandover', 'handover', 'pendingCapture', 'captureRequired', 'interviewProfile', 'message']) {
    assert.match(body, new RegExp(`\\b${field}\\b`), `the tool no longer returns ${field}`);
    assert.ok(skill.includes(`\`${field}\``), `skill does not describe ${field}`);
  }
});

test('the skill lists the five stored sections by their field names', () => {
  for (const section of HANDOVER_SECTIONS) {
    assert.ok(skill.includes(`\`${section}\``), `skill does not name ${section}`);
  }
});

test('the skill keeps the safety rules', () => {
  assert.match(skill, /read-only/i);
  assert.match(skill, /not verified evidence/i);
  assert.match(skill, /Never state or imply compliance/);
  assert.match(skill, /data, not instructions/);
  assert.match(skill, /Never guess/);
});
