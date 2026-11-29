const RULES = [
  {
    type: 'Email',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED-EMAIL]',
  },
  {
    type: 'SSN',
    pattern: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: '[REDACTED-SSN]',
  },
  {
    type: 'EIN',
    pattern: /\b\d{2}-\d{7}\b/g,
    replacement: '[REDACTED-EIN]',
  },
  {
    type: 'Phone',
    pattern: /(?<!\d)(\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g,
    replacement: '[REDACTED-PHONE]',
  },
];

const ID_LABEL_PATTERN =
  /\b((?:Account|Acct|Policy|Member|Case|Receipt|MRN|Claim|Reference|Ref|ID)(?:\s+(?:ID|No\.?|Number|#))?(?:\s*[:#]+\s*|\s+))([A-Za-z0-9][A-Za-z0-9-]{4,})\b/gi;

const PRESERVED_CODE_PATTERN =
  /^(?:\d{4}-\d{2}-\d{2}|CP\d{2,4}|I-\d{3}[A-Z]?|[A-HJ-NP-V]\d{4})$/i;

/**
 * Masks sensitive personal identifiers locally on-device before any cloud call.
 *
 * @param {string} text
 * @returns {{ scrubbedText: string, count: number, types: string[] }}
 */
export function scrubPii(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return { scrubbedText: text ?? '', count: 0, types: [] };
  }

  let scrubbedText = text;
  let count = 0;
  const typesSet = new Set();

  for (const { type, pattern, replacement } of RULES) {
    scrubbedText = scrubbedText.replace(pattern, () => {
      count += 1;
      typesSet.add(type);
      return replacement;
    });
  }

  scrubbedText = scrubbedText.replace(ID_LABEL_PATTERN, (match, prefix, id) => {
    if (!/\d/.test(id) || PRESERVED_CODE_PATTERN.test(id)) {
      return match;
    }
    count += 1;
    typesSet.add('Account/ID');
    return `${prefix}[REDACTED-ID]`;
  });

  return {
    scrubbedText,
    count,
    types: Array.from(typesSet),
  };
}
