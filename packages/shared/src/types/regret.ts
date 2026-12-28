/**
 * Karta Regret (p.18-19 rulebooka): "60 REGRET CARDS" (Contents, p.2-3).
 * Wartość na ODWROCIE karty (0-3) liczy się do końcowego Regret Value
 * (p.18) — LICZBA fizycznych kart (niezależnie od wartości) liczy się do
 * Madness (p.20). Tekst na PRZEDZIE karty to jednorazowa, unikalna fraza
 * fabularna ("A LAMENTABLE NARRATIVE", p.18) — nie wpływa na mechanikę, ale
 * dostępny do ewentualnego wyświetlenia graczowi (np. splash screen przy
 * dociągnięciu, analogicznie do Dinków).
 *
 * POTWIERDZONY rozkład wartości (60 kart łącznie, z pliku regrets.txt):
 * 0 (6 szt.), 1 (18 szt.), 2 (18 szt.), 3 (18 szt.) — WCZEŚNIEJSZA wersja
 * silnika (buildRegretPile) zakładała błędnie równy rozkład 15/15/15/15.
 */
export interface RegretCard {
  value: number;
  text: string;
}
