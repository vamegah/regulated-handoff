import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// UI Kit cannot render under Node, so these checks read the source instead.
// They catch the mistakes that blank the whole panel in Jira: a browser tag
// such as <div>, a component that does not exist, or an import from a package
// Forge UI Kit does not support.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND_FILES = ['src/frontend/index.jsx', 'src/frontend/governance.jsx'];

// The UI Kit components from @forge/react that this project is allowed to use.
// DonutChart is a UI Kit export (the DonutChart page in the UI Kit docs and
// @forge/react's own typings); the project owner chose it for the progress card.
const UI_KIT_COMPONENTS = new Set([
  'Badge', 'BarChart', 'Box', 'Button', 'ButtonGroup', 'Calendar', 'Checkbox', 'Code',
  'CodeBlock', 'DatePicker', 'DonutChart', 'EmptyState', 'ErrorMessage', 'Form', 'FormFooter',
  'FormHeader', 'FormSection', 'Heading', 'HelperMessage', 'HorizontalBarChart',
  'HorizontalStackBarChart', 'Icon', 'Inline', 'Label', 'LineChart', 'LinkButton',
  'List', 'ListItem', 'LoadingButton', 'Lozenge', 'Modal', 'ModalBody', 'ModalFooter',
  'ModalHeader', 'ModalTitle', 'ModalTransition', 'PieChart', 'ProgressBar',
  'ProgressTracker', 'Radio', 'RadioGroup', 'Range', 'Select', 'SectionMessage',
  'SectionMessageAction', 'SingleValueChart', 'Spinner', 'Stack', 'StackBarChart',
  'Tab', 'TabList', 'TabPanel', 'Tabs', 'Tag', 'TagGroup', 'TextArea', 'Textfield',
  'TimePicker', 'Toggle', 'Tooltip', 'Text', 'ValidMessage', 'RequiredAsterisk',
  'Image', 'Link', 'UserPicker', 'User', 'UserGroup', 'Em', 'Strike', 'Strong',
  'Frame', 'DynamicTable', 'InlineEdit', 'Popup', 'AdfRenderer',
]);

const ALLOWED_PACKAGES = new Set(['react', '@forge/react', '@forge/bridge']);

// Non-component exports of @forge/react that the frontend may import.
const UI_KIT_HELPERS = new Set(['xcss']);
const SECTION_MESSAGE_APPEARANCES = new Set([
  'information', 'info', 'warning', 'error', 'success', 'discovery',
]);

function read(file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

for (const file of FRONTEND_FILES) {
  const source = read(file);

  test(`${file} imports only supported packages`, () => {
    const specifiers = [...source.matchAll(/^import\s[^;]*?from\s+['"]([^'"]+)['"]/gms)]
      .map((match) => match[1]);

    assert.ok(specifiers.length > 0);

    for (const specifier of specifiers) {
      const isRelative = specifier.startsWith('.');
      assert.ok(
        isRelative || ALLOWED_PACKAGES.has(specifier),
        `${file} imports ${specifier}, which UI Kit does not support`
      );
    }
  });

  test(`${file} imports only UI Kit components from @forge/react`, () => {
    const imports = source.match(/import\s+ForgeReconciler,\s*\{([^}]*)\}\s+from\s+'@forge\/react'/s);
    assert.ok(imports, 'expected a named import from @forge/react');

    const names = imports[1].split(',').map((name) => name.trim()).filter(Boolean);

    for (const name of names) {
      // Hooks such as useProductContext are exported by @forge/react too.
      if (/^use[A-Z]/.test(name) || UI_KIT_HELPERS.has(name)) continue;
      assert.ok(UI_KIT_COMPONENTS.has(name), `${name} is not an allowed UI Kit component`);
    }
  });

  test(`${file} renders only imported UI Kit components`, () => {
    const imports = source.match(/import\s+ForgeReconciler,\s*\{([^}]*)\}\s+from\s+'@forge\/react'/s);
    const imported = new Set(imports[1].split(',').map((name) => name.trim()).filter(Boolean));
    const tags = new Set(
      [...source.matchAll(/<([A-Za-z][A-Za-z0-9.]*)[\s>/]/g)].map((match) => match[1])
    );

    for (const tag of tags) {
      // React wrappers that render no DOM element of their own are fine.
      if (['React.StrictMode', 'React.Fragment', 'Fragment'].includes(tag)) continue;
      // Components defined in the same file are fine.
      if (new RegExp(`(function|const)\\s+${tag}\\b`).test(source)) continue;
      assert.ok(
        imported.has(tag),
        `<${tag}> is used but not imported from @forge/react (browser tags such as <div> break UI Kit)`
      );
    }

    for (const tag of ['div', 'span', 'p', 'table', 'Table', 'strong', 'br']) {
      assert.equal(tags.has(tag), false, `<${tag}> must not be used`);
    }
  });

  test(`${file} registers the app with ForgeReconciler`, () => {
    assert.match(source, /ForgeReconciler\.render\(/);
  });

  test(`${file} uses valid SectionMessage appearances`, () => {
    const appearances = [...source.matchAll(/<SectionMessage\s+appearance="([^"]+)"/g)]
      .map((match) => match[1]);

    for (const appearance of appearances) {
      assert.ok(SECTION_MESSAGE_APPEARANCES.has(appearance), `unknown appearance ${appearance}`);
    }
  });
}

test('the issue panel offers the manual interview start and reads its inputs from context', () => {
  const source = read('src/frontend/index.jsx');

  assert.match(source, /Start handover interview/);
  assert.match(source, /startManualCaptureRequest/);
  assert.match(source, /context\?\.extension\?\.issue\?\.id/);
});

test('the issue panel shows the interview profile only through the shared domain code', () => {
  const source = read('src/frontend/index.jsx');

  assert.match(source, /selectInterviewProfile/);
  assert.match(source, /describeInterviewProfile/);
  assert.match(source, /readIssueClassification\(/);
  // The profile is display-only, so the panel must not save it.
  assert.equal(/interviewProfile[^;]*writeIssueProperty|writeIssueProperty[^;]*interviewProfile/.test(source), false);
});

test('text inputs read the typed text from the change event', () => {
  for (const file of FRONTEND_FILES) {
    const source = read(file);
    // An onChange that passes its first argument straight to state stores the
    // event object, which renders as "[object Object]".
    const uses = [...source.matchAll(/<(TextArea|Textfield)\b[^>]*?onChange=\{([^}]*)/gs)];

    for (const [, component, handler] of uses) {
      assert.match(
        source,
        /readTextInputValue/,
        `${file}: ${component} must read the text through readTextInputValue`
      );
      assert.equal(/\(value\)\s*=>\s*update/.test(handler), false, `${file}: ${component} treats the event as text`);
    }
  }
});

test('the issue panel fails closed when its data cannot be read', () => {
  const source = read('src/frontend/index.jsx');

  // The load error must set loadFailed, and the loadFailed view must return
  // before the form, so a read error never shows an empty editable form.
  assert.match(source, /catch \(err\) \{\s*if \(active\) \{\s*setLoadFailed\(true\)/);

  const failedView = source.indexOf('if (loadFailed) {');
  const firstTextArea = source.indexOf('<TextArea');
  const startButton = source.indexOf('Start handover interview');

  assert.ok(failedView > 0, 'the panel needs a loadFailed view');
  assert.ok(failedView < firstTextArea, 'the loadFailed view must return before the form');
  assert.ok(failedView < startButton, 'the loadFailed view must return before the Start button');

  const failedBlock = source.slice(failedView, source.indexOf('const pending =', failedView));
  assert.doesNotMatch(failedBlock, /<TextArea|<Button/);
});

test('the issue panel takes its pending-request wording from the shared module', () => {
  const source = read('src/frontend/index.jsx');

  assert.match(source, /describePendingRequest\(pendingCapture\)/);
  // The old hard-coded sentence was wrong after the panel button was used.
  assert.doesNotMatch(source, /Jira detected that this issue entered the Handover\s+workflow/);
});

test('the issue panel keeps the interview on the left and the status cards on the right', () => {
  const source = read('src/frontend/index.jsx');
  const left = source.indexOf('<Box xcss={mainColumnStyle}>');
  const right = source.indexOf('<Box xcss={sideColumnStyle}>');
  assert.ok(left > 0 && right > left, 'the main column comes before the side column');

  // The answers and their save button stay in the main column.
  assert.ok(source.indexOf('Save handover draft') > left && source.indexOf('Save handover draft') < right);

  // The four status cards sit in the side column, in the mockup's order.
  const titles = ['Handover progress', 'Agent interactions', 'Handover artifacts', 'title="Activity"'];
  const positions = titles.map((title) => source.indexOf(title, right));
  assert.ok(positions.every((position) => position > right), 'every status card is in the side column');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'the cards keep their order');

  // The answer rows, the progress checklist and the details dialog use the
  // same statuses.
  assert.equal(source.split('sectionStatuses.map(').length - 1, 3);
});

test('the progress card draws a thin donut with a wide hole, the count under it and the checklist beside it', () => {
  const source = read('src/frontend/index.jsx');
  const card = source.slice(source.indexOf('title="Handover progress"'), source.indexOf('title="Agent interactions"'));
  assert.match(card, /<DonutChart/);
  const size = (name) => Number(new RegExp(name + '=\\{(\\d+)\\}').exec(card)?.[1] ?? NaN);
  // The chart's own hole text ("5 Total value") was seen in full in a 124px
  // hole and cut off in a 108px one (and in a 96px one), so the hole stays at
  // least 124px.
  assert.ok(size('innerRadius') * 2 >= 124, 'the hole is wide enough for the chart text');
  assert.ok(size('outerRadius') > size('innerRadius'));
  // The chart keeps a margin of its own: a 148px ring in a 150px chart was
  // clipped at the top and left. Leave at least 20px.
  assert.ok(size('outerRadius') * 2 <= size('width') - 20, 'the ring fits inside the chart margin');
  assert.ok(size('height') > size('outerRadius') * 2, 'there is room for the legend under the ring');
  // The checklist sits beside the donut and wraps below it only when the
  // card is too narrow.
  assert.match(card, /<Inline space="space\.150" alignBlock="center" shouldWrap>\s*<Stack space="space\.050" alignInline="center">\s*<DonutChart/);
  // The side column leaves the card room for both: its minimum width, less
  // the card's 16px padding on each side, holds the chart, a 12px gap and a
  // 170px checklist.
  const side = /sideColumnStyle = xcss\(\{([^}]*)\}/.exec(source)?.[1] ?? '';
  const sideMin = Number(/minWidth: '(\d+)px'/.exec(side)?.[1] ?? NaN);
  assert.ok(sideMin - 32 >= size('width') + 12 + 175, 'the progress card fits the donut and the checklist side by side');
  assert.match(card, /colorPalette=\{progressChart\.palette\}/);
  assert.match(card, /\{progressChart\.summary\} Completed/);
  assert.match(card, /sectionStatuses\.map\(/);
});

test('card actions are small subtle buttons with an arrow, on the title line', () => {
  const source = read('src/frontend/index.jsx');
  // UI Kit's Button has no "link" appearance; it rendered as a grey button.
  assert.doesNotMatch(source, /appearance="link"/);
  const header = source.slice(source.indexOf('function CardHeader'), source.indexOf('// Text that takes the room left'));
  assert.match(header, /appearance="subtle" spacing="compact" iconAfter="arrow-right"/);
  assert.doesNotMatch(header, /shouldWrap/);
  for (const label of ['View details', 'Open agent', 'View all activity']) {
    assert.match(source, new RegExp(`actionLabel=("${label}"|\\{[^}]*'${label}')`), label);
  }
});

test('artifact tags and the agent time keep their width beside text that wraps', () => {
  const source = read('src/frontend/index.jsx');
  const side = source.slice(source.indexOf('title="Handover artifacts"'), source.indexOf('title="Activity"'));
  assert.match(side, /<Box xcss=\{growTextStyle\}>/);
  assert.match(side, /<Lozenge appearance=\{item\.appearance\}>/);
  assert.doesNotMatch(side, /shouldWrap/);
});

test('answer rows start closed and put the question beside the title when there is room', () => {
  const source = read('src/frontend/index.jsx');
  assert.match(source, /const \[openSection, setOpenSection\] = useState\(null\);/);
  const row = source.slice(source.indexOf('function SectionRow'), source.indexOf('// The activity events as a timeline'));
  assert.ok(row.indexOf('rowTitleStyle') < row.indexOf('rowQuestionStyle'));
});

test('the issue panel has dialogs for the profile, the progress details and all activity', () => {
  const source = read('src/frontend/index.jsx');
  for (const name of ['profile', 'progress', 'activity']) {
    assert.match(source, new RegExp(`dialog === '${name}'`), name);
    assert.match(source, new RegExp(`openDialog\\('${name}'\\)|openProfileDialog`), name);
  }
  assert.match(source, /Edit profile/);
  assert.match(source, /View details/);
  assert.match(source, /View all activity/);
  // Every dialog is wrapped in ModalTransition and closes with onClose.
  assert.equal(source.split('<ModalTransition>').length - 1, 3);
  assert.equal(source.split('<Modal onClose={closeDialog}>').length - 1, 3);
});

test('editing the profile saves through the shared service and reads the radio value from the event', () => {
  const source = read('src/frontend/index.jsx');
  assert.match(source, /saveProfileChoice\(\{/);
  assert.match(source, /listProfileChoices\(\)/);
  const radio = source.slice(source.indexOf('<RadioGroup'), source.indexOf('</ModalBody>', source.indexOf('<RadioGroup')));
  assert.match(radio, /readTextInputValue\(event\)/);
  assert.equal(/\(value\)\s*=>\s*setProfileDraft/.test(radio), false);
  // The profile is chosen, never typed, so the panel offers no free text for it.
  assert.equal(/<Textfield|<TextArea[^>]*profile/i.test(radio), false);
});

test('answer rows end in a chevron icon button, not a Show or Hide text button', () => {
  const source = read('src/frontend/index.jsx');
  const row = source.slice(source.indexOf('function SectionRow'), source.indexOf('// The activity events as a timeline'));
  assert.match(row, /iconBefore=\{isOpen \? 'chevron-up' : 'chevron-down'\}/);
  assert.match(row, /<Tooltip content=/);
  assert.doesNotMatch(row, />\s*\{isOpen \? 'Hide' : 'Show'\}\s*</);
});

test('the status in an answer row never narrows below its text, and the row wraps instead', () => {
  const source = read('src/frontend/index.jsx');
  const px = (name, property) => Number(new RegExp(name + " = xcss\\(\\{[^}]*" + property + ": '(\\d+)px'").exec(source)?.[1] ?? NaN);
  // "Not started" with its mark and the chevron needs about 125px.
  assert.ok(px('rowStatusStyle', 'minWidth') >= 130, 'the status box is wide enough for its text');
  assert.equal(px('rowStatusStyle', 'width'), px('rowStatusStyle', 'minWidth'), 'the status box does not shrink');
  const row = source.slice(source.indexOf('function SectionRow'), source.indexOf('// The activity events as a timeline'));
  assert.match(row, /<Inline alignBlock="center" space="space\.150" shouldWrap>/);
});

test('every title-and-control row either wraps or lets its text shrink', () => {
  // Two ways keep a tag or button from being squeezed in a narrow panel: the
  // row wraps, or its text sits in a growTextStyle box that shrinks and wraps
  // inside while the tag or button keeps its width.
  const source = read('src/frontend/index.jsx');
  const rows = [...source.matchAll(/<Inline[^>]*spread="space-between"[^>]*>/g)];
  assert.ok(rows.length >= 8, 'the panel has title-and-control rows');
  for (const match of rows) {
    const after = source.slice(match.index + match[0].length, match.index + match[0].length + 400);
    const shrinksText = /^\s*<Box xcss=\{growTextStyle\}>/.test(after);
    const holdsFixedBoxes = /^\s*<Inline space="space\.075" alignBlock="center">\s*<StatusMark/.test(after);
    assert.ok(/shouldWrap/.test(match[0]) || shrinksText || holdsFixedBoxes, match[0] + after.slice(0, 120));
  }
});

test('the two columns stay side by side and their minimum widths fit a 640px panel', () => {
  const source = read('src/frontend/index.jsx');
  const main = /mainColumnStyle = xcss\(\{([^}]*)\}/.exec(source)?.[1] ?? '';
  const side = /sideColumnStyle = xcss\(\{([^}]*)\}/.exec(source)?.[1] ?? '';
  const px = (css, name) => Number(new RegExp(name + ": '(\\d+)px'").exec(css)?.[1] ?? NaN);
  // The columns do not wrap, so their minimum widths plus the 16px gap must
  // fit a 640px panel.
  assert.ok(px(main, 'minWidth') + px(side, 'minWidth') + 16 <= 640, 'the two columns fit 640px');
  assert.match(source, /<Inline space="space\.200" alignBlock="start" shouldWrap=\{false\}>/);
  assert.match(main, /flexGrow: '1'/);
});

test('nothing in the main column can run into the side column', () => {
  const source = read('src/frontend/index.jsx');
  // UI Kit's ProgressTracker line once ran past the main column into the donut.
  assert.match(source, /mainColumnStyle = xcss\(\{[^}]*overflowX: 'hidden'/);
  assert.match(source, /trackerStyle = xcss\(\{[^}]*maxWidth: '100%'/);
});

test('the step line runs from the first dot to the last, level with the dots', () => {
  const source = read('src/frontend/index.jsx');
  assert.doesNotMatch(source, /<ProgressTracker/);
  assert.match(source, /<StepRow steps=\{stage\.steps\} \/>/);
  const row = source.slice(source.indexOf('function StepRow'), source.indexOf('// The activity events as a timeline'));
  // Each column is a quarter of the row, so the labels sit under the dots.
  assert.match(source, /stepColumnStyle = xcss\(\{ width: '25%'/);
  // The dot sits between two half-lines on one row, and the label under it.
  assert.ok(row.indexOf('halfLineStyle') < row.indexOf('xcss={dotStyle}'));
  assert.ok(row.lastIndexOf('halfLineStyle') > row.indexOf('xcss={dotStyle}'));
  // Box takes borderColor only through xcss, never as a prop.
  assert.doesNotMatch(row, /<Box[^>]*\sborderColor=/);
  for (const state of ['visited', 'current', 'unvisited']) {
    assert.match(source, new RegExp(`${state}: xcss\\(\\{ \\.\\.\\.stepDotBase, borderColor: 'color\\.border`), state);
  }
  assert.ok(row.indexOf('{step.label}') > row.lastIndexOf('halfLineStyle'));
  // No line before the first dot or after the last.
  assert.match(row, /index === 0 \? undefined/);
  assert.match(row, /index === steps\.length - 1 \? undefined/);
});

test('the governance page does not repeat the title Jira already shows', () => {
  const source = read('src/frontend/governance.jsx');
  const manifest = read('manifest.yml');
  assert.match(manifest, /title: Handover Governance/);
  // Only the no-project fallback, shown when Jira gives no project, may
  // carry its own heading.
  const main = source.slice(source.indexOf('{/* Header: project, purpose'));
  assert.doesNotMatch(main, /<Heading[^>]*>\s*Handover Governance\s*<\/Heading>/);
});

test('frontend files do not use client storage or dangerous HTML', () => {
  for (const file of FRONTEND_FILES) {
    const source = read(file);

    assert.equal(/dangerouslySetInnerHTML|innerHTML|eval\(|localStorage|document\./.test(source), false, file);
  }
});
