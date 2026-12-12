import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { maskPrivateNames, privateNameMatches, setPrivateNames } from "./namePrivacyText";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentProjects } from "./state/projects";
import { environmentThreadShells } from "./state/threads";
import { useThreadPopoutStore } from "./threadPopoutStore";

const HIGHLIGHT = "t3-private-name";
const editable = (node: Node) =>
  node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement;

/** Highlight ranges leave editor DOM, search indexes, selections and model values intact. */
function watchDisplayedNames(document: Document) {
  const highlights = document.defaultView?.CSS.highlights;
  if (!highlights || typeof Highlight === "undefined") return () => {};
  const highlight = new Highlight();
  highlights.set(HIGHLIGHT, highlight);
  const ranges = new WeakMap<Node, Range[]>();
  const nativeTitles = new Map<Element, { original: string; masked: string }>();

  function clearRanges(node: Node) {
    for (const range of ranges.get(node) ?? []) highlight.delete(range);
    ranges.delete(node);
  }

  // Markdown and syntax highlighting can split a single name across several inline elements.
  const textBlocks = "p, pre, [data-slot='workspace-breadcrumb-text']";
  const dirty = new Set<Node>();
  function queueText(node: Node) {
    const element = node instanceof Element ? node : node.parentElement;
    const block = element?.closest(textBlocks);
    if (block || node instanceof Text) dirty.add(block ?? node);
  }

  function flushText() {
    for (const root of dirty) {
      clearRanges(root);
      if (!root.isConnected) continue;
      const text = root.textContent;
      if (!text) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = root instanceof Text ? root : walker.nextNode();
      let offset = 0;
      const matches: Range[] = [];
      for (const match of privateNameMatches(text)) {
        while (node instanceof Text && offset + node.length <= match.index) {
          offset += node.length;
          node = walker.nextNode();
        }
        if (!(node instanceof Text)) break;
        const range = document.createRange();
        range.setStart(node, match.index - offset);
        const end = match.index + match[0].length;
        while (node instanceof Text && offset + node.length < end) {
          offset += node.length;
          node = walker.nextNode();
        }
        if (!(node instanceof Text)) break;
        range.setEnd(node, end - offset);
        highlight.add(range);
        matches.push(range);
      }
      if (matches.length) ranges.set(root, matches);
    }
    dirty.clear();
  }

  function updateField(element: HTMLInputElement | HTMLTextAreaElement) {
    element.toggleAttribute(
      "data-private-value",
      maskPrivateNames(element.value) !== element.value,
    );
  }

  function updateTitle(element: Element) {
    const title = element.getAttribute("title");
    if (nativeTitles.get(element)?.masked === title) return;
    nativeTitles.delete(element);
    if (!title) return;
    const masked = maskPrivateNames(title);
    if (masked !== title) {
      nativeTitles.set(element, { original: title, masked });
      element.setAttribute("title", masked);
    }
  }

  function restoreTitle(element: Element) {
    const saved = nativeTitles.get(element);
    if (saved && element.getAttribute("title") === saved.masked) {
      element.setAttribute("title", saved.original);
    }
    nativeTitles.delete(element);
  }

  function visit(root: Node, removed = false) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let node: Node | null = root;
    while (node) {
      if (removed) clearRanges(node);
      if (node instanceof Text) {
        if (!removed) queueText(node);
      } else if (node instanceof Element) {
        if (removed) {
          restoreTitle(node);
          node.removeAttribute("data-private-value");
        } else {
          if (node.hasAttribute("title")) updateTitle(node);
          if (editable(node)) updateField(node);
        }
      }
      node = walker.nextNode();
    }
  }

  const fieldChanged = (event: Event) => {
    if (event.target instanceof Node && editable(event.target)) updateField(event.target);
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "characterData" && record.target instanceof Text) {
        queueText(record.target);
      } else if (record.type === "attributes" && record.target instanceof Element) {
        if (record.attributeName === "title") updateTitle(record.target);
        else if (editable(record.target)) updateField(record.target);
      } else {
        queueText(record.target);
        for (const node of record.removedNodes) visit(node, true);
        for (const node of record.addedNodes) visit(node);
      }
    }
    flushText();
  });
  visit(document.body);
  flushText();
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ["value", "title"],
  });
  document.addEventListener("input", fieldChanged, true);
  return () => {
    observer.disconnect();
    document.removeEventListener("input", fieldChanged, true);
    for (const element of nativeTitles.keys()) restoreTitle(element);
    for (const field of document.querySelectorAll("[data-private-value]")) {
      field.removeAttribute("data-private-value");
    }
    highlights.delete(HIGHLIGHT);
  };
}

export function startNamePrivacy() {
  let stopWatching: (() => void) | undefined;
  const apply = () => {
    const enabled = getClientSettings().censorProjectAndThreadNames;
    if (Boolean(stopWatching) === enabled) return;
    document.documentElement.toggleAttribute("data-censor-names", enabled);
    if (!enabled) {
      stopWatching?.();
      stopWatching = undefined;
      return;
    }
    let previous: Set<string> | undefined;
    let stopDisplay: (() => void) | undefined;
    const updateNames = () => {
      const names = new Set([
        ...appAtomRegistry.get(environmentProjects.projectsAtom).map((project) => project.title),
        ...appAtomRegistry
          .get(environmentThreadShells.threadShellsAtom)
          .map((thread) => thread.title),
      ]);
      const last = previous;
      if (last && names.size === last.size && [...names].every((name) => last.has(name))) return;
      previous = names;
      stopDisplay?.();
      setPrivateNames(names);
      const stopMain = watchDisplayedNames(document);
      const popouts = new Map<Window, () => void>();
      const syncPopouts = () => {
        const windows = new Set(useThreadPopoutStore.getState().popouts.map((item) => item.window));
        for (const [view, stop] of popouts) {
          if (!windows.has(view)) {
            stop();
            popouts.delete(view);
          }
        }
        for (const view of windows) {
          if (!view.closed && !popouts.has(view))
            popouts.set(view, watchDisplayedNames(view.document));
        }
      };
      syncPopouts();
      const unsubscribe = useThreadPopoutStore.subscribe((next, prev) => {
        if (next.popouts !== prev.popouts) syncPopouts();
      });
      stopDisplay = () => {
        unsubscribe();
        stopMain();
        for (const stop of popouts.values()) stop();
      };
    };
    const stopProjects = appAtomRegistry.subscribe(environmentProjects.projectsAtom, updateNames);
    const stopThreads = appAtomRegistry.subscribe(
      environmentThreadShells.threadShellsAtom,
      updateNames,
    );
    stopWatching = () => {
      stopProjects();
      stopThreads();
      stopDisplay?.();
      setPrivateNames(new Set());
    };
    updateNames();
  };
  subscribeClientSettings(apply);
  apply();
}
