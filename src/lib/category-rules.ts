export type RuleMatchField = "contractorName" | "invoiceNumber" | "description";

export interface MatchableRule {
  pattern: string;
  matchField: string;
  categoryId: string;
  priority: number;
  isActive: boolean;
}

export type RuleMatchInput = Partial<Record<RuleMatchField, string | null>>;

export const ruleMatchFieldLabels: Record<RuleMatchField, string> = {
  contractorName: "Nazwa kontrahenta",
  invoiceNumber: "Numer dokumentu",
  description: "Nazwa towaru lub usługi",
};

/** Nazwy pozycji faktury jako jeden tekst do przeszukania. */
export function describeLineItems(items: Array<{ description: string }>): string {
  return items.map((item) => item.description).join("\n");
}

/**
 * Kategoria z pierwszej pasującej reguły. Wygrywa wyższy priorytet, a przy
 * równym dłuższa fraza. Domyślną kategorię kontrahenta sprawdza wywołujący.
 */
export function matchCategorizationRule(
  rules: MatchableRule[],
  input: RuleMatchInput,
): string | null {
  const ordered = rules
    .filter((rule) => rule.isActive && rule.pattern.trim().length > 0)
    .sort(
      (a, b) => b.priority - a.priority || b.pattern.length - a.pattern.length,
    );

  for (const rule of ordered) {
    const haystack = input[rule.matchField as RuleMatchField];
    if (!haystack) continue;
    if (haystack.toLowerCase().includes(rule.pattern.trim().toLowerCase())) {
      return rule.categoryId;
    }
  }
  return null;
}
