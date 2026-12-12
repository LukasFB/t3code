import type { ContextMenuItem } from "@t3tools/contracts";

let namesPattern: RegExp | null = null;

export function setPrivateNames(names: ReadonlySet<string>) {
  const alternatives = [...names]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((name) => {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // A one-letter project still appears in menus and prose as its own word.
      return name.length <= 2 && /^\p{L}+$/u.test(name)
        ? `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`
        : escaped;
    });
  namesPattern = alternatives.length ? new RegExp(alternatives.join("|"), "giu") : null;
}

export function privateNameMatches(text: string) {
  return namesPattern ? text.matchAll(namesPattern) : [];
}

/** Native menus and tooltips accept only plain text. */
export function maskPrivateNames(text: string) {
  return namesPattern ? text.replace(namesPattern, "••••") : text;
}

export function maskNativeMenuNames<T extends string>(
  items: readonly ContextMenuItem<T>[],
): readonly ContextMenuItem<T>[] {
  if (!namesPattern) return items;
  return items.map((item) => ({
    ...item,
    label: maskPrivateNames(item.label),
    ...(item.detail && { detail: maskPrivateNames(item.detail) }),
    ...(item.children && { children: maskNativeMenuNames(item.children) }),
  }));
}
