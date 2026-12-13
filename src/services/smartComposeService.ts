export interface SmartSuggestion {
  completion: string;
  matchedTrigger: string;
}

export interface GrammarSuggestion {
  id: string;
  issue: string;
  replacement: string;
  start: number;
  end: number;
  reason: string;
}

interface PhraseRule {
  triggers: string[];
  continuation: string;
}

const DA_PHRASE_RULES: PhraseRule[] = [
  // Booking & Collection
  {
    triggers: ['booking collection is', 'booking collection'],
    continuation: 'being monitored to identify collection trends and pending business transactions.',
  },
  {
    triggers: ['booking conversion', 'booking funnel'],
    continuation: 'is being analyzed across city cohorts to identify drop-off stages and conversion trends.',
  },
  {
    triggers: ['collection trend', 'collection trends', 'daily collection'],
    continuation: 'should be reconciled against settled payments and pending city-level dues.',
  },
  {
    triggers: ['pending booking', 'pending bookings', 'cancelled booking', 'cancelled bookings'],
    continuation: 'need root-cause categorization across payment, slot availability, and partner response.',
  },
  // Sales & Revenue
  {
    triggers: ['monthly sales report should', 'monthly sales report', 'sales report should'],
    continuation: 'highlight revenue trends, growth patterns, and key business insights.',
  },
  {
    triggers: ['weekly revenue', 'revenue report', 'revenue analysis', 'revenue dashboard'],
    continuation: 'should break down gross vs. net realization, city contribution, and week-over-week variance.',
  },
  {
    triggers: ['revenue trends', 'sales trends', 'sales performance'],
    continuation: 'should compare actual performance against monthly targets and highlight top-performing segments.',
  },
  // Customer Analysis & Retention
  {
    triggers: ['customer data needs to be', 'customer data needs'],
    continuation: 'validated for accuracy and consistency before reporting.',
  },
  {
    triggers: ['customer analysis', 'customer retention', 'cohort analysis', 'repeat customer'],
    continuation: 'should evaluate 30/60/90-day retention, repeat frequency, and churn indicators.',
  },
  {
    triggers: ['customer feedback', 'customer churn', 'nps analysis'],
    continuation: 'needs to be segmented by service category and city to pinpoint recurring friction.',
  },
  // Data Validation & Data Quality
  {
    triggers: ['data validation', 'validate data', 'needs to be validated', 'data quality'],
    continuation: 'for completeness, null anomalies, duplicate records, and schema consistency before publishing.',
  },
  {
    triggers: ['reconcile', 'reconciliation', 'variance check'],
    continuation: 'between source tables and final MIS figures, documenting any unexplained discrepancies.',
  },
  // Dashboards, BI & Reporting
  {
    triggers: ['dashboard should', 'bi dashboard', 'power bi dashboard', 'looker dashboard'],
    continuation: 'include clear KPI cards, filterable date ranges, and drill-down views for stakeholders.',
  },
  {
    triggers: ['business intelligence', 'bi report', 'executive summary'],
    continuation: 'should synthesize key metrics, actionable insights, and priority recommendations for leadership.',
  },
  {
    triggers: ['daily mis', 'morning mis', 'mis report', 'mis pulse'],
    continuation: 'must be verified for previous-day cutoffs and shared with stakeholders within the defined TAT.',
  },
  {
    triggers: ['weekly report', 'monthly report', 'reporting'],
    continuation: 'should summarize performance trends, variance vs. prior period, and key operational blockers.',
  },
  // Performance, Trends & TAT
  {
    triggers: ['performance trends', 'team performance', 'partner performance'],
    continuation: 'should track completion rate, TAT adherence, and city-wise operational efficiency.',
  },
  {
    triggers: ['tat', 'turnaround time', 'sla adherence'],
    continuation: 'needs to be monitored closely so overdue items and bottlenecks are flagged before cutoff.',
  },
  {
    triggers: ['sql query', 'query optimization', 'etl pipeline'],
    continuation: 'should be tested on staging data, checked for row-count accuracy, and documented cleanly.',
  },
  {
    triggers: ['ad-hoc analysis', 'adhoc analysis', 'deep dive'],
    continuation: 'should clearly state assumptions, data timeframe, and actionable takeaways for the requesting team.',
  },
];

// Context-aware starter suggestions when user hasn't typed much yet or matches task title domain
const TITLE_DOMAIN_FALLBACKS: Array<{ keywords: string[]; continuation: string }> = [
  {
    keywords: ['booking', 'collection'],
    continuation: 'Verify booking and collection numbers across active cities, flag pending reconciliations, and summarize daily trends.',
  },
  {
    keywords: ['sales', 'revenue', 'gmv', 'payout'],
    continuation: 'Analyze revenue and sales trends against targets, highlight city-level variance, and share key insights.',
  },
  {
    keywords: ['customer', 'cohort', 'retention', 'churn'],
    continuation: 'Validate customer records, segment repeat vs. new cohorts, and summarize retention insights for review.',
  },
  {
    keywords: ['dashboard', 'bi', 'report', 'mis'],
    continuation: 'Refresh underlying queries, validate KPI accuracy and data quality, and publish the updated report within TAT.',
  },
  {
    keywords: ['audit', 'quality', 'validation', 'sql'],
    continuation: 'Validate source data for duplicates, missing values, and metric consistency before sign-off.',
  },
];

function endsWithPartialTokenMatch(textLower: string, phrase: string): string | null {
  // Check if textLower ends with a full phrase followed optionally by a space
  const trimmed = textLower.trimEnd();
  if (trimmed.endsWith(phrase)) {
    return textLower.endsWith(' ') ? '' : ' ';
  }
  return null;
}

/**
 * Predicts an instant Gmail-style inline ghost continuation based on the
 * current text (never calls remote APIs, never mutates text automatically).
 */
export function getSmartComposeSuggestion(
  text: string,
  taskTitle = ''
): SmartSuggestion | null {
  if (!text) {
    const cleanTitle = taskTitle.trim().toLowerCase();
    if (cleanTitle.length >= 4) {
      for (const item of TITLE_DOMAIN_FALLBACKS) {
        if (item.keywords.some((kw) => cleanTitle.includes(kw))) {
          return {
            completion: item.continuation,
            matchedTrigger: item.keywords[0],
          };
        }
      }
    }
    return null;
  }

  // Only suggest on the trailing fragment after the last sentence boundary
  const lastSentenceStart = Math.max(
    text.lastIndexOf('.'),
    text.lastIndexOf('!'),
    text.lastIndexOf('?'),
    text.lastIndexOf('\n')
  );
  const currentFragment = text.slice(lastSentenceStart + 1);
  const trimmedLower = currentFragment.trimStart().toLowerCase();

  if (trimmedLower.length < 3) return null;

  // 1. Direct phrase-tail trigger match -> full continuation or smooth prefix narrowing
  for (const rule of DA_PHRASE_RULES) {
    for (const trigger of rule.triggers) {
      // Exact end-of-fragment match on trigger
      const sep = endsWithPartialTokenMatch(trimmedLower, trigger);
      if (sep !== null) {
        return {
          completion: `${sep}${rule.continuation}`,
          matchedTrigger: trigger,
        };
      }

      // User already started typing part of the continuation after the trigger
      const triggerIdx = trimmedLower.lastIndexOf(trigger);
      if (triggerIdx !== -1) {
        const afterTrigger = currentFragment
          .slice(currentFragment.toLowerCase().lastIndexOf(trigger) + trigger.length)
          .replace(/^\s+/, '');
        if (afterTrigger.length > 0 && afterTrigger.length < rule.continuation.length) {
          const contLower = rule.continuation.toLowerCase();
          if (contLower.startsWith(afterTrigger.toLowerCase())) {
            return {
              completion: rule.continuation.slice(afterTrigger.length),
              matchedTrigger: trigger,
            };
          }
        }
      }
    }
  }

  // 2. Partial word/prefix match on common DA starters if >= 4 chars typed in fragment
  if (trimmedLower.length >= 4 && trimmedLower.length <= 42) {
    for (const rule of DA_PHRASE_RULES) {
      for (const trigger of rule.triggers) {
        if (
          trigger.startsWith(trimmedLower) &&
          trigger.length > trimmedLower.length
        ) {
          const remainingTrigger = trigger.slice(trimmedLower.length);
          return {
            completion: `${remainingTrigger} ${rule.continuation}`,
            matchedTrigger: trigger,
          };
        }
      }
    }
  }

  return null;
}

const SPELLING_FIXES: Record<string, string> = {
  teh: 'the',
  adn: 'and',
  recieve: 'receive',
  recieved: 'received',
  seperate: 'separate',
  occured: 'occurred',
  untill: 'until',
  analisys: 'analysis',
  analysys: 'analysis',
  dashbord: 'dashboard',
  dashbaord: 'dashboard',
  reprot: 'report',
  repot: 'report',
  custmer: 'customer',
  customre: 'customer',
  performence: 'performance',
  preformance: 'performance',
  colleciton: 'collection',
  colection: 'collection',
  revenu: 'revenue',
  revnue: 'revenue',
  bussiness: 'business',
  buisness: 'business',
  valdiation: 'validation',
  validaton: 'validation',
  monitered: 'monitored',
  identfy: 'identify',
  transacions: 'transactions',
  consistancy: 'consistency',
  acuracy: 'accuracy',
  intelligance: 'intelligence',
  summery: 'summary',
  updat: 'update',
  metriccs: 'metrics',
};

const GRAMMAR_PATTERNS: Array<{
  regex: RegExp;
  getReplacement: (match: RegExpExecArray) => string;
  reason: string;
}> = [
  {
    regex: /\b(metrics|trends|insights|numbers|bookings|transactions)\s+is\b/gi,
    getReplacement: (m) => `${m[1]} are`,
    reason: 'Subject-verb agreement ("are" with plural noun)',
  },
  {
    regex: /\b(a)\s+(analysis|update|audit|export|import|issue|insight|overview|urgent)\b/gi,
    getReplacement: (m) => `${m[1] === 'A' ? 'An' : 'an'} ${m[2]}`,
    reason: 'Use "an" before a vowel sound',
  },
  {
    regex: /\b(the|to|for|in|is|and|of)\s+\1\b/gi,
    getReplacement: (m) => m[1],
    reason: 'Duplicate repeated word',
  },
  {
    regex: /\bneeds\s+to\s+validated\b/gi,
    getReplacement: () => 'needs to be validated',
    reason: 'Missing "be" in passive phrase',
  },
  {
    regex: /\bshould\s+be\s+monitor\b/gi,
    getReplacement: () => 'should be monitored',
    reason: 'Use past participle "monitored"',
  },
];

/**
 * Finds non-intrusive spelling & grammar suggestions without silently
 * modifying user input.
 */
export function checkSpellingAndGrammar(text: string): GrammarSuggestion[] {
  if (!text || text.trim().length < 3) return [];
  const suggestions: GrammarSuggestion[] = [];

  // 1. Word-level spelling checks (skip trailing incomplete word before space/punctuation)
  const wordRegex = /\b[a-zA-Z]{2,}\b/g;
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(text)) !== null) {
    const rawWord = match[0];
    const wordEnd = match.index + rawWord.length;
    if (wordEnd === text.length) continue;

    const lower = rawWord.toLowerCase();
    const fixed = SPELLING_FIXES[lower];
    if (fixed) {
      const casedReplacement =
        rawWord[0] === rawWord[0].toUpperCase()
          ? fixed[0].toUpperCase() + fixed.slice(1)
          : fixed;
      suggestions.push({
        id: `sp_${match.index}_${lower}`,
        issue: rawWord,
        replacement: casedReplacement,
        start: match.index,
        end: wordEnd,
        reason: `Spelling suggestion: "${casedReplacement}"`,
      });
    }
    if (suggestions.length >= 4) break;
  }

  // 2. Simple grammar checks
  for (const rule of GRAMMAR_PATTERNS) {
    rule.regex.lastIndex = 0;
    const gMatch = rule.regex.exec(text);
    if (gMatch) {
      const replacement = rule.getReplacement(gMatch);
      suggestions.push({
        id: `gr_${gMatch.index}_${gMatch[0].toLowerCase()}`,
        issue: gMatch[0],
        replacement,
        start: gMatch.index,
        end: gMatch.index + gMatch[0].length,
        reason: rule.reason,
      });
    }
    if (suggestions.length >= 5) break;
  }

  // 3. Double spaces (suggest collapsing cleanly)
  const doubleSpace = / {2,}/.exec(text);
  if (doubleSpace && suggestions.length < 5) {
    suggestions.push({
      id: `ws_${doubleSpace.index}`,
      issue: 'extra spacing',
      replacement: ' ',
      start: doubleSpace.index,
      end: doubleSpace.index + doubleSpace[0].length,
      reason: 'Remove extra spaces',
    });
  }

  return suggestions;
}
