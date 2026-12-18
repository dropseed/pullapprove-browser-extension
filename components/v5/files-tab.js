// The Files changed tab: marks the files that are yours, and can hide the
// rest. "Yours" is the server's call (`file.yours`); nothing is decided here.
//
// GitHub's files view is a React app that renders file diffs as they scroll
// into view, so one observer re-applies both the marks and the filter on
// every DOM change. GitHub keys a file's diff and its tree row by the same
// `#diff-<digest>` anchor, so one lookup serves both.
//
// Some people use GitHub's classic files view instead, a server-rendered
// page with its own markup. The diff containers and their anchors are the
// same there; the toggle's place, the tree marks, and the tree rows are not,
// so those parts are told which page they're on (filesViewIsClassic).

import {
  SELECTORS,
  diffContainerDigest,
  diffDigest,
  filesViewIsClassic,
  filesViewIsPartial,
  findFileTreeFilterAnchors,
  reportIfStillMissing,
  treeFileLinkDigest,
} from "../github";
import { statusOf } from "./status";
import { logoElement } from "./logo";

const ROW_CLASS = "pullapprove-files-controls";
const BUTTON_CLASS = "pullapprove-only-my-files";
const MARK_CLASS = "pullapprove-mark";
const HIDDEN_ATTR = "data-pullapprove-hidden";
const STORAGE_KEY = "pullapprove-only-my-files";

function selectSegment(item, selected) {
  item.classList.toggle("SegmentedControl-item--selected", selected);
  const button = item.querySelector("button");
  if (selected) {
    button.setAttribute("aria-current", "true");
  } else {
    button.removeAttribute("aria-current");
  }
}

export default class FilesTab {
  // `files` and `scopes` are the PullApprove payload's lists.
  constructor({ files, scopes }) {
    this.scopes = new Map(scopes.map((scope) => [scope.name, scope]));
    this.partial = filesViewIsPartial();

    // Only your files get touched: by digest for diffs and tree rows, by path
    // for tree rows, and every ancestor directory so the tree keeps the
    // folders your files live in.
    this.myFiles = new Map();
    this.myPaths = new Set();
    this.myDirs = new Set();
    const mine = files.filter((file) => file.yours);
    for (const file of mine) {
      this.myPaths.add(file.path);
      const parts = file.path.split("/");
      for (let depth = 1; depth < parts.length; depth++) {
        this.myDirs.add(parts.slice(0, depth).join("/"));
      }
    }

    this.hiddenAny = false;
    this.scheduled = false;
    // Diffs are matched by digest, which is computed async; until then no
    // diff can be told apart, so none is hidden.
    this.digestsReady = false;
    // Set by remove(), so a pending frame or digest callback doesn't put the
    // UI back after it's gone.
    this.removed = false;
    this.observer = new MutationObserver(() => this.scheduleApply());
    this.observer.observe(document.body, { childList: true, subtree: true });
    this.scheduleApply();
    Promise.all(
      mine.map(async (file) => [await diffDigest(file.path), file])
    ).then((entries) => {
      this.myFiles = new Map(entries);
      this.digestsReady = true;
      this.scheduleApply();
    });
  }

  remove() {
    this.removed = true;
    this.observer.disconnect();
    this.unhideAll();
    document.querySelectorAll(`.${ROW_CLASS}`).forEach((el) => el.remove());
    document.querySelectorAll(`.${MARK_CLASS}`).forEach((el) => el.remove());
  }

  scheduleApply() {
    if (this.scheduled || this.removed) {
      return;
    }
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      if (!this.removed) {
        this.apply();
      }
    });
  }

  apply() {
    const classic = filesViewIsClassic();
    this.ensureButton(classic);
    this.markFiles(classic);
    this.applyFilter(classic);
  }

  // --- Marks: a scope label on the file header, the mark on the tree row ---

  markFiles(classic) {
    document.querySelectorAll(SELECTORS.diffContainers).forEach((diff) => {
      const file = this.myFiles.get(diffContainerDigest(diff));
      if (!file) {
        return;
      }
      const heading = diff.querySelector(SELECTORS.fileHeading);
      if (!heading) {
        reportIfStillMissing(
          "fileHeading",
          () => !diff.isConnected || diff.querySelector(SELECTORS.fileHeading)
        );
      } else if (!heading.parentElement.querySelector(`.${MARK_CLASS}`)) {
        heading.insertAdjacentElement("afterend", this.headerLabels(file));
      }
    });

    document.querySelectorAll(SELECTORS.treeFileLinks).forEach((link) => {
      const file = this.myFiles.get(treeFileLinkDigest(link));
      if (!file) {
        return;
      }
      if (classic) {
        const label = link.querySelector(SELECTORS.classicTreeFileLabel);
        if (label && !label.querySelector(`.${MARK_CLASS}`)) {
          label.append(this.treeMarker(file));
        }
      } else if (!link.parentElement.querySelector(`.${MARK_CLASS}`)) {
        link.insertAdjacentElement("afterend", this.treeMarker(file));
      }
    });
  }

  // Which of the file's scopes are yours, for display.
  myScopesOf(file) {
    return file.scopes.filter((name) => this.scopes.get(name)?.yours);
  }

  headerLabels(file) {
    const container = document.createElement("span");
    container.className = `${MARK_CLASS} d-inline-flex flex-items-center gap-1 ml-2`;
    for (const name of this.myScopesOf(file)) {
      const scope = this.scopes.get(name);
      const label = document.createElement("span");
      label.className = "Label Label--accent d-inline-flex flex-items-center";
      label.append(logoElement(12), document.createTextNode(name));
      label.firstChild.classList.add("mr-1");
      label.title = `Yours to review in PullApprove: ${name} (${statusOf(
        scope.status
      ).label.toLowerCase()})`;
      container.append(label);
    }
    return container;
  }

  // The tree is narrow, so just the mark; the scope names are in the tooltip.
  treeMarker(file) {
    const container = document.createElement("span");
    container.className = `${MARK_CLASS} color-fg-accent ml-1`;
    container.title = `Yours to review in PullApprove: ${this.myScopesOf(
      file
    ).join(", ")}`;
    container.append(logoElement(12));
    container.firstChild.style.verticalAlign = "middle";
    return container;
  }

  // --- Filter: "Only files in my scopes" ---

  // Hiding is only safe when GitHub is rendering the whole diff.
  get unavailableReason() {
    if (this.partial) {
      return "Available on the full diff only (not a selected commit, a single file, or a very large diff)";
    }
    if (this.myPaths.size === 0) {
      return "None of this pull request's files are in your PullApprove scopes";
    }
    return null;
  }

  // The preference lives in session storage; it only takes effect when the
  // filter is available.
  get active() {
    return (
      !this.unavailableReason && sessionStorage.getItem(STORAGE_KEY) === "1"
    );
  }

  setActive(active) {
    sessionStorage.setItem(STORAGE_KEY, active ? "1" : "0");
    this.apply();
  }

  // Below GitHub's file tree filter box: an "All files / Your scopes" toggle.
  // The React page renders the filter box once for the sidebar tree and again
  // in the narrow layout's Files drawer, so each gets its own controls and
  // they share the state. The classic page has one, inside a wrapper with its
  // search icon, and the toggle goes under the wrapper.
  ensureButton(classic) {
    findFileTreeFilterAnchors(classic).forEach((anchor) => {
      if (!anchor.nextElementSibling?.classList.contains(ROW_CLASS)) {
        anchor.insertAdjacentElement("afterend", this.controls(classic));
      }
    });

    const unavailable = this.unavailableReason;
    const active = this.active;
    document.querySelectorAll(`.${ROW_CLASS}`).forEach((row) => {
      const [all, mine] = row.querySelectorAll(".SegmentedControl-item");
      selectSegment(all, !active);
      selectSegment(mine, active);
      const mineButton = mine.querySelector("button");
      mineButton.disabled = Boolean(unavailable);
      mineButton.title =
        unavailable ||
        "Show only the files in your PullApprove scopes (separate from GitHub's CODEOWNERS filter)";
    });
  }

  // GitHub's own segmented control (Primer CSS, loaded on every page), so it
  // matches the filter box above it in both themes. "Mine" is GitHub's own
  // word for this (the comments sidebar); the PullApprove mark on it is what
  // separates it from GitHub's CODEOWNERS "Only files owned by you".
  controls(classic) {
    const row = document.createElement("div");
    // The classic filter box's wrapper already has space below it, and the
    // tree follows right after the toggle; the React box has neither.
    row.className = `${ROW_CLASS} ${classic ? "mb-2" : "mt-2"}`;

    // One-word labels, like GitHub's "All | Unresolved | Mine" in the comments
    // sidebar; the count rides on the option people are here for. Full width
    // to line up with the filter box above.
    const control = document.createElement("ul");
    control.className =
      "SegmentedControl SegmentedControl--small SegmentedControl--fullWidth";
    // github.com's own (React) segmented control draws a border around the
    // track that the CSS version here doesn't; this is the one difference.
    control.style.border = "1px solid var(--borderColor-default)";
    control.setAttribute("role", "list");
    control.setAttribute("aria-label", "PullApprove file filter");
    control.append(
      this.segment("All", false),
      this.segment(`Mine (${this.myPaths.size})`, true)
    );

    row.append(control);
    return row;
  }

  // The "Mine" segment carries the same mark as the files it keeps.
  segment(text, activates) {
    const item = document.createElement("li");
    item.className = "SegmentedControl-item";
    item.setAttribute("role", "listitem");

    const button = document.createElement("button");
    button.type = "button";
    button.className = `${BUTTON_CLASS} Button Button--invisible Button--small`;
    const content = document.createElement("span");
    content.className = "Button-content";
    if (activates) {
      const visual = document.createElement("span");
      visual.className = "Button-leadingVisual";
      visual.append(logoElement(12));
      content.append(visual);
    }
    const label = document.createElement("span");
    label.className = "Button-label";
    label.textContent = text;
    content.append(label);
    button.append(content);
    button.addEventListener("click", () => this.setActive(activates));

    item.append(button);
    return item;
  }

  applyFilter(classic) {
    if (!this.active) {
      if (this.hiddenAny) {
        this.unhideAll();
      }
      return;
    }

    // The hideable unit is the entry wrapping each diff-<digest> container.
    const diffs = this.digestsReady
      ? document.querySelectorAll(SELECTORS.diffContainers)
      : [];
    diffs.forEach((diff) => {
      const digest = diffContainerDigest(diff);
      if (digest && diff.parentElement) {
        this.setHidden(diff.parentElement, this.myFiles.has(digest));
      }
    });

    if (classic) {
      this.filterClassicTree();
    } else {
      this.filterTree();
    }
  }

  // React tree rows are addressed by path, directories by their path too.
  filterTree() {
    document.querySelectorAll(SELECTORS.treeItems).forEach((item) => {
      const isDirectory = item.hasAttribute("aria-expanded");
      const keep = isDirectory
        ? this.myDirs.has(item.id)
        : this.myPaths.has(item.id);
      this.setHidden(item, keep);
    });
  }

  // Classic tree rows for files are addressed by digest. Directory rows have
  // no path (GitHub joins single-child directories into one row, like
  // ".github/workflows"), but they hold their files' rows, so a directory
  // stays when any file row inside it does.
  filterClassicTree() {
    const tree = document.querySelector(SELECTORS.classicFileTree);
    if (!tree || !this.digestsReady) {
      return;
    }
    tree.querySelectorAll(SELECTORS.classicTreeFiles).forEach((item) => {
      const link = item.querySelector(SELECTORS.treeFileLinks);
      const digest = link && treeFileLinkDigest(link);
      this.setHidden(item, this.myFiles.has(digest));
    });
    const visibleFile = `${SELECTORS.classicTreeFiles}:not([${HIDDEN_ATTR}])`;
    tree.querySelectorAll(SELECTORS.classicTreeDirectories).forEach((item) => {
      this.setHidden(item, Boolean(item.querySelector(visibleFile)));
    });
  }

  setHidden(el, keep) {
    if (!keep) {
      el.style.display = "none";
      el.setAttribute(HIDDEN_ATTR, "");
      this.hiddenAny = true;
    } else if (el.hasAttribute(HIDDEN_ATTR)) {
      el.style.display = "";
      el.removeAttribute(HIDDEN_ATTR);
    }
  }

  unhideAll() {
    document.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach((el) => {
      el.style.display = "";
      el.removeAttribute(HIDDEN_ATTR);
    });
    this.hiddenAny = false;
  }
}
