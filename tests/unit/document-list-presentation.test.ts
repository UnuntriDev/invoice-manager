import { getDocumentEmptyState } from "@/lib/document-list-presentation";

describe("document list presentation", () => {
  it("distinguishes an empty registry from empty filtered results", () => {
    expect(getDocumentEmptyState(false)).toMatchObject({
      title: "Brak dokumentów",
      actionLabel: "Dodaj dokument",
    });
    expect(getDocumentEmptyState(true)).toMatchObject({
      title: "Brak wyników",
      actionLabel: "Wyczyść filtry",
    });
  });
});
