export type ValidationCategory =
  | 'missing-year'
  | 'outdated'
  | 'vague'
  | 'placeholder'
  | 'unnamed-entity'
  | 'insufficient-data'
  | 'cutoff-disclaimer'
  | 'missing-incident-count'
  | 'missing-target'
  | 'invalid-insufficient-token';

export type OutputTaskType = 'research' | 'code' | 'explain' | 'summarize' | 'analyze' | 'synthesis' | 'planner' | 'verify';

export interface OutputValidationInput {
  text: string;
  mode: 'research' | 'code' | 'agent';
  taskType: OutputTaskType;
  requireRecentYear?: boolean;
  minYear?: number;
  enforceNamedEntities?: boolean;
  minIncidentCount?: number;
  requireTargetInfo?: boolean;
  forbidCutoffDisclaimers?: boolean;
  enforceExactInsufficientToken?: boolean;
}

export interface OutputValidationResult {
  valid: boolean;
  reasons: string[];
  categories: ValidationCategory[];
}

const VAGUE_PATTERNS: RegExp[] = [
  /\ba company\b/i,
  /\ban organization\b/i,
  /\bmultiple banks\b/i,
  /\bseveral firms\b/i,
  /\bsome organizations\b/i,
  /\ba major firm\b/i,
];

const PLACEHOLDER_PATTERNS: RegExp[] = [
  /\[\s*insert[^\]]*\]/i,
  /\[\s*tbd\s*\]/i,
  /\[\s*todo\s*\]/i,
  /\[\s*placeholder[^\]]*\]/i,
  /<\s*insert[^>]*>/i,
];

const YEAR_PATTERN = /\b(19|20)\d{2}\b/g;
const NAMED_ENTITY_PATTERN = /\b[A-Z][a-zA-Z0-9]+(?:\s+[A-Z][a-zA-Z0-9&.-]+){0,3}\b/;
const INCIDENT_PATTERN = /\b(incident|breach|attack|campaign|operation|ransomware|cve-\d{4}-\d{4,7})\b/gi;
const TARGET_PATTERN = /\b(target(ed|ing)?|victim|affected|impact(ed)?|organization|company|agency|bank|hospital|provider)\b/i;
const CUTOFF_PATTERN = /training data|knowledge cutoff|up to (april|may|june|july|august|september|october|november|december|\d{4})|do not have real-time access|can't access current events|cannot access current events/i;

function unique<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

export function validateOutput(input: OutputValidationInput): OutputValidationResult {
  const text = input.text || '';
  const reasons: string[] = [];
  const categories: ValidationCategory[] = [];

  const requireRecentYear = Boolean(input.requireRecentYear);
  const minYear = input.minYear ?? 2024;
  const enforceNamedEntities = Boolean(input.enforceNamedEntities);
  const minIncidentCount = input.minIncidentCount ?? 0;
  const requireTargetInfo = Boolean(input.requireTargetInfo);
  const forbidCutoffDisclaimers = Boolean(input.forbidCutoffDisclaimers);
  const enforceExactInsufficientToken = Boolean(input.enforceExactInsufficientToken);

  const years = Array.from(text.matchAll(YEAR_PATTERN))
    .map((m) => Number(m[0]))
    .filter((n) => Number.isFinite(n));

  if (requireRecentYear) {
    const hasRecentYear = years.some((y) => y >= minYear);
    if (!hasRecentYear) {
      reasons.push(`Missing recent year evidence (${minYear}+).`);
      categories.push('missing-year');
    }

    const hasOnlyOldYears = years.length > 0 && years.every((y) => y < minYear);
    if (hasOnlyOldYears) {
      reasons.push(`Output references outdated years only (<${minYear}).`);
      categories.push('outdated');
    }
  }

  if (VAGUE_PATTERNS.some((re) => re.test(text))) {
    reasons.push('Output contains vague entities that are not allowed.');
    categories.push('vague');
  }

  if (PLACEHOLDER_PATTERNS.some((re) => re.test(text))) {
    reasons.push('Output contains unresolved placeholders.');
    categories.push('placeholder');
  }

  if (enforceNamedEntities && !NAMED_ENTITY_PATTERN.test(text)) {
    reasons.push('Output lacks explicit named entities.');
    categories.push('unnamed-entity');
  }

  const incidentCount = (text.match(INCIDENT_PATTERN) || []).length;
  if (minIncidentCount > 0 && incidentCount < minIncidentCount) {
    reasons.push(`Output includes fewer than ${minIncidentCount} incident-level references.`);
    categories.push('missing-incident-count');
  }

  if (requireTargetInfo && !TARGET_PATTERN.test(text)) {
    reasons.push('Output lacks clear target/victim details.');
    categories.push('missing-target');
  }

  if (forbidCutoffDisclaimers && CUTOFF_PATTERN.test(text)) {
    reasons.push('Output contains model cutoff or real-time capability disclaimers, which are forbidden.');
    categories.push('cutoff-disclaimer');
  }

  if (enforceExactInsufficientToken) {
    const marker = /INSUFFICIENT VERIFIED DATA/i;
    if (marker.test(text) && text.trim() !== 'INSUFFICIENT VERIFIED DATA') {
      reasons.push('When insufficient, output must be EXACTLY: INSUFFICIENT VERIFIED DATA');
      categories.push('invalid-insufficient-token');
    }
  }

  if (text.trim().length < 40) {
    reasons.push('Output is too short to be reliable.');
    categories.push('insufficient-data');
  }

  return {
    valid: reasons.length === 0,
    reasons,
    categories: unique(categories),
  };
}

export function buildRetryInstruction(
  result: OutputValidationResult,
  attempt: number,
  maxAttempts: number,
  minYear: number = 2024
): string {
  const reasonLines = result.reasons.map((r) => `- ${r}`).join('\n');

  return [
    `Validation failed (attempt ${attempt}/${maxAttempts}).`,
    'Fix all issues and regenerate strictly.',
    'Hard constraints:',
    `- Use only verifiable facts from ${minYear}+ when the task is research-oriented.`,
    '- Do not use vague phrases like "a company" or "an organization".',
    '- Do not include placeholders such as [Insert Date], [TBD], or [TODO].',
    '- If constraints cannot be satisfied, output EXACTLY: INSUFFICIENT VERIFIED DATA',
    'Validation issues to fix:',
    reasonLines || '- Unknown validation failure.',
  ].join('\n');
}

export function toFailureReason(result: OutputValidationResult): string {
  if (result.categories.includes('invalid-insufficient-token')) return 'insufficient-data';
  if (result.categories.includes('cutoff-disclaimer')) return 'hallucination';
  if (result.categories.includes('missing-incident-count') || result.categories.includes('missing-target')) return 'insufficient-data';
  if (result.categories.includes('vague')) return 'vague';
  if (result.categories.includes('outdated') || result.categories.includes('missing-year')) return 'outdated';
  if (result.categories.includes('placeholder')) return 'hallucination';
  if (result.categories.includes('unnamed-entity')) return 'hallucination';
  return 'hallucination';
}
