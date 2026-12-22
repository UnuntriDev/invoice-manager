export function getDocumentEmptyState(hasActiveFilters: boolean) {
  if (hasActiveFilters) {
    return {
      title: "Brak wyników",
      description:
        "Żaden dokument nie odpowiada aktywnym filtrom. Zmień kryteria lub wyczyść filtry.",
      actionLabel: "Wyczyść filtry",
    } as const;
  }

  return {
    title: "Brak dokumentów",
    description:
      "Dodaj pierwszy dokument lub pobierz z KSeF.",
    actionLabel: "Dodaj dokument",
  } as const;
}
