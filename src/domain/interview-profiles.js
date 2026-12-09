// Interview profiles choose the five expert questions for one Jira issue.
//
// The stored record always has the same five sections (see SECTION_KEYS), so
// review, revision, and Confluence rendering never depend on the profile. Only
// the wording of the questions changes, based on:
//   1. a compliance label on the issue (for example "iso-14971"), and
//   2. the issue type (for example "Hazard" or "Bug").
//
// Profiles are plain data and pure functions so they can be tested without
// Jira. They never assign risk ratings, safety levels, or compliance status;
// the agent prompt keeps that boundary.

export const SECTION_KEYS = [
  'decisionRationale',
  'failureRisk',
  'mitigation',
  'verificationEvidence',
  'outstandingKnowledge',
];

const SECTION_TITLES = {
  decisionRationale: 'Decision rationale',
  failureRisk: 'Failure and risk',
  mitigation: 'Mitigation',
  verificationEvidence: 'Verification evidence',
  outstandingKnowledge: 'Outstanding knowledge',
};

// The issue property that holds a person's manual profile choice for one
// issue. No property means the profile follows the labels and issue type.
export const PROFILE_CHOICE_KEY = 'regulated-handoff-context.profile.v1';

// Choice values besides the regulation ids (see REGULATION_PROFILES).
export const PROFILE_AUTO = 'auto';
export const PROFILE_STANDARD = 'standard';

// The options offered when someone edits the profile on an issue.
export function listProfileChoices() {
  return [
    { value: PROFILE_AUTO, label: 'Automatic: follow the issue labels and type' },
    ...REGULATION_PROFILES.map((profile) => ({ value: profile.id, label: profile.name })),
    { value: PROFILE_STANDARD, label: 'Standard questions' },
  ];
}

function isKnownProfileId(profileId) {
  return (
    profileId === PROFILE_STANDARD ||
    REGULATION_PROFILES.some((profile) => profile.id === profileId)
  );
}

// Read a stored choice. Anything that is not a known profile is ignored, so
// a hand-edited property can only select a profile the app already ships.
export function normalizeProfileChoice(value) {
  if (!value || typeof value !== 'object' || !isKnownProfileId(value.profileId)) {
    return null;
  }

  return {
    profileId: value.profileId,
    setBy: typeof value.setBy === 'string' && value.setBy ? value.setBy : null,
    setAt: typeof value.setAt === 'string' && !Number.isNaN(Date.parse(value.setAt)) ? value.setAt : null,
  };
}

// The record to store for a choice. "Automatic" is stored too, as profileId
// "auto": normalizeProfileChoice ignores it, so the labels decide again. This
// undoes a choice without deleting the property, which the app has no scope
// for.
export function buildProfileChoice({ profileId, accountId, now }) {
  if (profileId !== PROFILE_AUTO && !isKnownProfileId(profileId)) {
    throw new Error('Choose one of the listed interview profiles.');
  }

  return {
    recordType: 'interview-profile-choice',
    profileId,
    setBy: accountId || null,
    setAt: now,
  };
}

// The profile's name in a sentence: the regulation names, the issue type, or
// "standard questions".
export function summarizeProfileName(profile) {
  if (!profile) return 'standard questions';
  if (profile.regulationTags.length > 0) return profile.regulationTags.join(', ');
  if (profile.source === 'issue-type') return `${profile.issueKind} issue questions`;
  return 'standard questions';
}

// Plain-language summary of a profile for the issue panel, so a user can see
// which wording the interview will use without opening Rovo.
export function describeInterviewProfile(profile) {
  if (!profile) {
    return { headline: '', detail: '' };
  }

  if (profile.source === 'manual') {
    if (profile.regulationTags.length > 0) {
      const names = profile.regulationTags.join(', ');

      return {
        headline: `Interview profile: ${names}`,
        detail: `Questions follow the ${names} profile, chosen on this issue. Suggested regulation tags for the Confluence draft: ${names}.`,
      };
    }

    return {
      headline: 'Interview profile: standard questions',
      detail: 'Standard questions were chosen on this issue. Choose Automatic to follow the issue labels and type again.',
    };
  }

  if (profile.source === 'compliance-label') {
    const names = profile.regulationTags.join(', ');
    const labels = profile.matchedLabels.join(', ');

    return {
      headline: `Interview profile: ${names}`,
      detail: `Questions follow the ${profile.regulationTags[0]} profile because of the issue label ${labels}. Suggested regulation tags for the Confluence draft: ${names}.`,
    };
  }

  if (profile.source === 'issue-type') {
    return {
      headline: `Interview profile: ${profile.issueKind} issue`,
      detail: 'Questions are adjusted for this issue type. Add a compliance label such as iso-14971 or iso-26262 to use a regulation-specific profile.',
    };
  }

  return {
    headline: 'Interview profile: standard questions',
    detail: 'No compliance label was found. Add a label such as iso-14971, iso-26262, iec-62304 or iso-13485 to tailor the questions.',
  };
}

// Used when neither a compliance label nor an issue type matches.
const DEFAULT_QUESTIONS = {
  decisionRationale: {
    question:
      'Why was the current design, implementation, or operational approach chosen?',
    followUps: [
      'Which alternatives were considered and why were they rejected?',
      'Which constraints and assumptions shaped the decision?',
    ],
  },
  failureRisk: {
    question:
      'What can fail, what hazards or operational risks have you identified, and under what conditions could they occur?',
    followUps: [
      'What is the potential consequence?',
      'Which Jira issues or risk-register entries describe it?',
    ],
  },
  mitigation: {
    question:
      'What mitigation, workaround, or operational control is currently in place?',
    followUps: [
      'Where is it implemented and what are its limitations?',
      'What happens if the mitigation is unavailable?',
    ],
  },
  verificationEvidence: {
    question:
      'What tests, measurements, inspections, or validation records demonstrate that the mitigation works?',
    followUps: [
      'What are the identifiers and locations of the records?',
      'What were the test conditions, the expected result, and the actual result?',
    ],
  },
  outstandingKnowledge: {
    question:
      'What must the incoming owner understand before changing, operating, or approving this work?',
    followUps: [
      'Which behavior is undocumented?',
      'Who is the best specialist to ask next?',
    ],
  },
};

// Issue-type overrides. They only replace the sections that benefit from
// different wording; every other section falls back to the default.
const ISSUE_KIND_PROFILES = {
  hazard: {
    failureRisk: {
      question:
        'What failure mode or hazard does this issue describe, and what sequence of events could lead to harm?',
      followUps: [
        'Which hazardous situation and harm are documented?',
        'Which risk-register entry holds the formal assessment?',
      ],
    },
    mitigation: {
      question:
        'What failure mode did you mitigate, and which control or design change implements the mitigation?',
      followUps: [
        'What residual risk or limitation remains?',
        'What happens if the control is bypassed or fails?',
      ],
    },
    verificationEvidence: {
      question:
        'Which verification test proves the mitigation works, and where is the record?',
      followUps: [
        'What was the test identifier, setup, and result?',
        'Was the evidence independently reviewed?',
      ],
    },
  },
  defect: {
    failureRisk: {
      question:
        'What is the root cause of this defect, and what conditions make it appear?',
      followUps: [
        'What is the user or patient impact if it occurs?',
        'Which other components or releases are affected?',
      ],
    },
    mitigation: {
      question:
        'What fix or workaround is in place, and is it safe to rely on until a full fix ships?',
      followUps: [
        'What are the limits of the workaround?',
        'Which regression tests cover the fix?',
      ],
    },
  },
};

// Compliance-label profiles. Every profile defines all five sections.
// `aliases` are matched against a label after lowercasing and removing every
// character that is not a letter or digit, so "ISO 14971", "iso-14971" and
// "ISO14971:2019" all match "iso14971".
const REGULATION_PROFILES = [
  {
    id: 'iso-14971',
    name: 'ISO 14971',
    aliases: ['iso14971', 'en14971'],
    questions: {
      decisionRationale: {
        question:
          'Why was this design or risk control chosen over the alternatives, and how does it relate to the risk management file?',
        followUps: [
          'Which risk control options were considered?',
          'Which assumptions about intended use and foreseeable misuse apply?',
        ],
      },
      failureRisk: {
        question:
          'What hazard, hazardous situation, and harm did you identify, and under what conditions could they occur?',
        followUps: [
          'Which risk-register entry holds the formal estimation? Do not estimate severity or probability yourself.',
          'What residual risk was documented?',
        ],
      },
      mitigation: {
        question:
          'What failure mode did you mitigate, and which risk control measure implements it?',
        followUps: [
          'Is it inherent safety by design, a protective measure, or information for safety?',
          'What new hazards could the control introduce?',
        ],
      },
      verificationEvidence: {
        question:
          'Which verification test proves the risk control is implemented and effective, and where is the record?',
        followUps: [
          'What were the test identifier, conditions, expected result, and actual result?',
          'Who inspected it and when?',
        ],
      },
      outstandingKnowledge: {
        question:
          'What must the incoming owner know before changing this risk control or approving a related design change, and what will an auditor ask about it?',
        followUps: [
          'Which open risk-management actions remain?',
          'Which production or post-market information should be monitored?',
        ],
      },
    },
  },
  {
    id: 'iso-26262',
    name: 'ISO 26262',
    aliases: ['iso26262'],
    questions: {
      decisionRationale: {
        question:
          'Why was this architecture or safety mechanism chosen, and which safety goal or requirement does it serve?',
        followUps: [
          'Which alternatives were considered?',
          'Which assumptions about the item and its environment apply?',
        ],
      },
      failureRisk: {
        question:
          'Which hazard or malfunctioning behavior did you analyze, and under which operating conditions could it occur?',
        followUps: [
          'Which hazard analysis and risk assessment entry records it? Do not assign an integrity level yourself.',
          'Which faults or failure modes lead to it?',
        ],
      },
      mitigation: {
        question:
          'Which safety mechanism, workaround, or operational restriction mitigates this, and what are its limits?',
        followUps: [
          'What is the fault detection and reaction time?',
          'What is the safe state if the mechanism is unavailable?',
        ],
      },
      verificationEvidence: {
        question:
          'Which verification activity (test, analysis, or review) shows the safety mechanism works, and where is the record?',
        followUps: [
          'Which test case, configuration, and software or hardware version was used?',
          'What were the expected and actual results?',
        ],
      },
      outstandingKnowledge: {
        question:
          'What must the incoming owner know before changing this item, including assumptions of use and open safety actions?',
        followUps: [
          'Which dependencies on other elements or suppliers exist?',
          'Which work products are incomplete?',
        ],
      },
    },
  },
  {
    id: 'iec-62304',
    name: 'IEC 62304',
    aliases: ['iec62304', 'en62304'],
    questions: {
      decisionRationale: {
        question:
          'Why was this software design or change chosen, and which software item does it affect?',
        followUps: [
          'Which alternatives were considered?',
          'Which constraints from the software development plan applied?',
        ],
      },
      failureRisk: {
        question:
          'Which software failure or anomaly could contribute to a hazardous situation, and under what conditions?',
        followUps: [
          'Which risk-register entry covers it? Do not assign a software safety class yourself.',
          'Which known anomalies remain open?',
        ],
      },
      mitigation: {
        question:
          'Which software risk control, workaround, or restriction is in place, and what are its limits?',
        followUps: [
          'Where in the architecture is it implemented?',
          'What happens if it fails?',
        ],
      },
      verificationEvidence: {
        question:
          'Which software verification activity and test records show the control works, and where are they stored?',
        followUps: [
          'Which build or release was verified?',
          'What were the expected and actual results?',
        ],
      },
      outstandingKnowledge: {
        question:
          'What must the incoming owner know about this software item, including third-party components of unknown provenance and pending change requests?',
        followUps: [
          'Which regression areas need re-verification after a change?',
          'Who is the best specialist to ask next?',
        ],
      },
    },
  },
  {
    id: 'iso-13485',
    name: 'ISO 13485',
    aliases: ['iso13485', 'en13485'],
    questions: {
      decisionRationale: {
        question:
          'Why was this process, change, or design output approved in its current form, and which controlled document records it?',
        followUps: [
          'Which change-control record covers it?',
          'Which alternatives were considered?',
        ],
      },
      failureRisk: {
        question:
          'Which nonconformity, process failure, or quality risk did you identify, and under what conditions does it occur?',
        followUps: [
          'Which nonconformity or complaint records are related?',
          'What is the potential impact on product quality?',
        ],
      },
      mitigation: {
        question:
          'Which corrective action, preventive action, or process control is in place, and what are its limits?',
        followUps: [
          'Which CAPA record tracks it?',
          'What happens when the control is unavailable?',
        ],
      },
      verificationEvidence: {
        question:
          'Which verification, validation, or inspection records show the action is effective, and where are they filed?',
        followUps: [
          'What were the acceptance criteria and the actual results?',
          'Who approved the record?',
        ],
      },
      outstandingKnowledge: {
        question:
          'What must the incoming owner know before changing this process, and what will an auditor ask about it?',
        followUps: [
          'Which records or training are still open?',
          'Who is the best specialist to ask next?',
        ],
      },
    },
  },
];

const MAX_LABELS = 50;
const MAX_LABEL_LENGTH = 255;

function normalizeLabel(label) {
  return String(label ?? '')
    .slice(0, MAX_LABEL_LENGTH)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

// Convert a Jira issue type name into one of the known tailoring groups.
export function classifyIssueKind(issueTypeName) {
  const name = String(issueTypeName ?? '').toLowerCase();

  if (/\b(hazard|risk)\b/.test(name)) return 'hazard';
  if (/\b(bug|defect|incident|problem)\b/.test(name)) return 'defect';
  return 'general';
}

// Split an alias such as "iso14971" into its body ("iso") and number
// ("14971"). Every alias in the table has this shape.
function splitAlias(alias) {
  const match = /^([a-z]+)(\d+)$/.exec(alias);
  return match ? { body: match[1], number: match[2] } : null;
}

// Find regulation profiles named by the issue labels. Results keep label
// order and contain each regulation once.
//
// Two label shapes are recognized:
//   1. One label holds the whole name: "iso-14971", "ISO14971:2019".
//   2. The name is split across two labels: "ISO" and "14971". Jira labels
//      cannot contain spaces, so typing "ISO 14971" in Jira saves exactly
//      these two labels. Jira may return them in either order.
export function matchRegulationProfiles(labels) {
  const list = (Array.isArray(labels) ? labels.slice(0, MAX_LABELS) : [])
    .map((label) => ({ label, normalized: normalizeLabel(label) }))
    .filter((item) => item.normalized);
  const matches = [];

  const addMatch = (profile, label) => {
    if (!matches.some((match) => match.profile.id === profile.id)) {
      matches.push({ profile, label });
    }
  };

  for (const { label, normalized } of list) {
    // Shape 1: a single label that starts with the full alias.
    const whole = REGULATION_PROFILES.find((candidate) =>
      candidate.aliases.some((alias) => normalized.startsWith(alias))
    );

    if (whole) {
      addMatch(whole, String(label));
      continue;
    }

    // Shape 2: this label is the number. Require a separate label that is
    // exactly the body ("iso", "iec", "en"), so "14971" alone, or "iso" next
    // to an unrelated number, does not match.
    for (const candidate of REGULATION_PROFILES) {
      for (const alias of candidate.aliases) {
        const parts = splitAlias(alias);
        if (!parts || !normalized.startsWith(parts.number)) continue;

        const bodyLabel = list.find((item) => item.normalized === parts.body);
        if (bodyLabel) {
          addMatch(candidate, `${bodyLabel.label} ${label}`);
        }
      }
    }
  }

  return matches;
}

// Build the five questions for one issue. Precedence for each section:
// regulation profile, then issue-type override, then the default question.
//
// `choice` is a manual choice stored on the issue. When it names a known
// profile it replaces the label and issue-type matching.
export function selectInterviewProfile({ issueTypeName, labels, choice } = {}) {
  const issueKind = classifyIssueKind(issueTypeName);
  const manual = normalizeProfileChoice(choice);
  let regulations;
  let primary;
  let kindQuestions = ISSUE_KIND_PROFILES[issueKind] ?? {};

  if (manual) {
    primary = REGULATION_PROFILES.find((profile) => profile.id === manual.profileId) ?? null;
    regulations = primary ? [{ profile: primary, label: null }] : [];
    // "Standard questions" means the default wording, not the issue type's.
    if (!primary) kindQuestions = {};
  } else {
    regulations = matchRegulationProfiles(labels);
    primary = regulations[0]?.profile ?? null;
  }

  const questions = SECTION_KEYS.map((section) => {
    const chosen =
      primary?.questions[section] ??
      kindQuestions[section] ??
      DEFAULT_QUESTIONS[section];

    return {
      section,
      title: SECTION_TITLES[section],
      question: chosen.question,
      followUps: [...chosen.followUps],
    };
  });

  let source = 'default';
  if (manual) source = 'manual';
  else if (primary) source = 'compliance-label';
  else if (issueKind !== 'general') source = 'issue-type';

  return {
    profileId: primary?.id ?? (manual || issueKind === 'general' ? 'default' : issueKind),
    source,
    issueKind,
    // Names come from the profile table, never from raw label text, so the
    // tags are always known values.
    regulationTags: regulations.map((match) => match.profile.name),
    matchedLabels: manual ? [] : regulations.map((match) => match.label),
    // Who chose the profile and when, for a manual choice.
    choice: manual ? { setBy: manual.setBy, setAt: manual.setAt } : null,
    questions,
  };
}
