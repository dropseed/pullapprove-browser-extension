// Everything the extension knows about GitHub's pull request pages, in one
// place: the DOM it hooks into, and what it can read from the page. When
// GitHub changes its markup, this is the file to fix.
//
// Each selector says what it is and which part of the extension stops
// working if it goes missing; everything else degrades silently. Callers
// report a selector that found nothing where it was expected, via
// reportIfStillMissing. A report is logged to the console and sent to
// PullApprove with the next pull request lookup (takeUnsentReports), which
// records it as an error, so a change on GitHub's side is noticed from
// people's use of the extension instead of waiting for someone to say
// "the extension disappeared".

export const SELECTORS = {
  // Two pages serve a pull request's first tab: the classic Conversation
  // page, and the React "Overview" (a feature preview each user opts into;
  // `?overview=false` shows the classic page for one visit). The PullApprove
  // panels (v3 and v5) go at the top of whichever sidebar is there. Both
  // missing on that tab: no panels.
  //
  // Classic: a Rails-era id. The panels mount just above it.
  sidebar: "#partial-discussion-sidebar",
  // Overview: a test id on the column of sidebar sections. The panels mount
  // inside it, ahead of GitHub's sections.
  overviewSidebar: "[data-testid='sticky-sidebar']",
  // Classic Conversation tab. Where the v3 status-check report links appear.
  // The Overview has no equivalent (its checks list is collapsed, so the
  // links aren't in the page); v3 asks GitHub for its statuses there, via
  // fetchStatusChecks.
  timeline: ".pull-discussion-timeline",
  // Two pages serve the Files changed tab too: the React files view, and the
  // classic one (`?new_files_changed=false` shows it for one visit; turning
  // off the "New Files Changed Experience" feature preview shows it for
  // good). Each selector below says which page it's for, or "both".
  //
  // Classic: the diff list. Its presence is how the classic page is told
  // apart from the React one, with or without a file tree.
  classicFilesView: "#files.diff-view",
  // React: the "Filter files..." box the All/Mine toggle goes under,
  // rendered twice: in the sidebar tree and in the narrow layout's Files
  // drawer. Missing: no toggle.
  fileTreeFilter: "#diff-file-tree-filter",
  // Classic: the "Filter changed files" box. Its parent (the box and its
  // search icon) is what the toggle goes under. Only there when the file tree
  // is, which a single-file pull request doesn't have. Missing: no toggle.
  classicFileTreeFilter: "#file-tree-filter-field",
  // Classic: the file tree. Its rows are found inside it.
  classicFileTree: "file-tree",
  // Both: each file's diff container, id `diff-<sha256(path)>`; its parent
  // is the entry the filter hides (classic: a <copilot-diff-entry>).
  // Missing: no marks, no hiding.
  diffContainers: "div[id^='diff-']",
  // Both: the filename inside a diff container, where the scope label goes
  // after it. React: a heading with a hashed class and a stable prefix.
  // Classic: a link titled with the path, in a Truncate span. Missing: no
  // header labels (tree marks still work).
  fileHeading: "h3[class*='file-name'], .file-header .file-info .Truncate",
  // React: tree rows, id is the file's path (directories too). Missing: the
  // tree isn't filtered.
  treeItems: "[role='treeitem'][id]",
  // Classic: tree rows for files and for directories, inside the file tree.
  // Directory rows have no id or path; they hold their files' rows. Missing:
  // the tree isn't filtered.
  classicTreeFiles: "[role='treeitem'][data-tree-entry-type='file']",
  classicTreeDirectories: "[role='treeitem'][data-tree-entry-type='directory']",
  // Both: a file row's link, whose hash is the same `#diff-<digest>` anchor
  // as the diff container. Missing: no tree marks.
  treeFileLinks: "[role='treeitem'] a[href^='#diff-']",
  // Classic: the filename inside a tree row's link, where the mark goes (the
  // link is a grid, so a mark beside the label lands in the wrong cell).
  classicTreeFileLabel: ".ActionList-item-label",
  // PR header, every tab. The Open/Draft/Merged/Closed label, a hashed class
  // with a stable prefix. Missing: a state change waits for the next poll.
  stateLabel: "[class*='StateLabel-StateLabel']",
  // The JSON the React files view is bootstrapped from on a full page load.
  // Read-only: a partial-view check, with a URL fallback.
  embeddedData: 'script[data-target="react-app.embeddedData"]',
};

const DIFF_ID = /^diff-([0-9a-f]{64})$/;

// The digest in a diff container's id, or undefined for other `diff-` ids
// GitHub uses (`diff-file-tree-filter`, `diff-comparison-viewer-container`).
export function diffContainerDigest(container) {
  return container.id.match(DIFF_ID)?.[1];
}

// The digest a tree row's file link points to (its `#diff-<digest>` hash).
export function treeFileLinkDigest(link) {
  return link.hash.slice(1).match(DIFF_ID)?.[1];
}

// Where the Files tab's All/Mine toggle goes: right after each file tree
// filter box, or on the classic page, after the box's wrapper (the box and
// its search icon). A box that should be there and isn't is reported.
//
// The check runs again 3s later against the page as it is then. Leaving the
// Files tab removes its content before the extension's Files tab code is torn
// down, and the classic page renders after a moment of looking like neither
// page, so a box is reported only if the same page still wants it.
export function findFileTreeFilterAnchors(classic) {
  if (classic) {
    const boxes = document.querySelectorAll(SELECTORS.classicFileTreeFilter);
    if (boxes.length === 0) {
      reportIfStillMissing(
        "classicFileTreeFilter",
        () => !classicFileTreeFilterExpected()
      );
    }
    return [...boxes].map((box) => box.parentElement);
  }
  const boxes = document.querySelectorAll(SELECTORS.fileTreeFilter);
  if (boxes.length === 0) {
    reportIfStillMissing(
      "fileTreeFilter",
      () =>
        !onFilesTab() ||
        filesViewIsClassic() ||
        document.querySelector(SELECTORS.fileTreeFilter)
    );
  }
  return [...boxes];
}

// The classic page should have a filter box: it's showing, with a file tree
// (a single-file pull request has neither), and the box isn't there.
function classicFileTreeFilterExpected() {
  return (
    onFilesTab() &&
    filesViewIsClassic() &&
    Boolean(document.querySelector(SELECTORS.classicFileTree)) &&
    !document.querySelector(SELECTORS.classicFileTreeFilter)
  );
}

// The URL is the Files changed tab (/files, or /changes, which GitHub
// redirects /files to on the new page).
function onFilesTab() {
  return /\/pull\/\d+\/(?:files|changes)(?:\/|$)/.test(
    window.location.pathname
  );
}

// The classic Files changed page, not the React one.
export function filesViewIsClassic() {
  return Boolean(document.querySelector(SELECTORS.classicFilesView));
}

// The PR sidebar on the first tab, as { element, overview } (overview: the
// React Overview's, not the classic page's), or null when there isn't one.
export function findSidebar() {
  const classic = document.querySelector(SELECTORS.sidebar);
  if (classic) {
    return { element: classic, overview: false };
  }
  const overview = document.querySelector(SELECTORS.overviewSidebar);
  return overview ? { element: overview, overview: true } : null;
}

// Something about GitHub that stopped matching what the extension expects,
// reported once per page load (GitHub's client-side navigation doesn't count
// as a new one): logged to the console, and kept with the page it was on
// until the next pull request lookup sends it to PullApprove.
const reported = new Set();
const unsent = new Map();

function reportOnce(name, message) {
  if (!reported.has(name)) {
    reported.add(name);
    unsent.set(name, describePage());
    console.debug(`PullApprove: ${message}`);
  }
}

// The reports not yet sent to PullApprove, as "name@page" strings, which the
// caller is now responsible for sending. The names are the SELECTORS keys
// (plus "statusChecks"); PullApprove accepts only the ones it knows.
export function takeUnsentReports() {
  const reports = [...unsent].map(([name, page]) => `${name}@${page}`);
  unsent.clear();
  return reports;
}

// Which page a report came from: the tab, and which of GitHub's two versions
// of it. A first tab missing both sidebars is just "conversation".
function describePage() {
  if (onFilesTab()) {
    return filesViewIsClassic() ? "files/classic" : "files/react";
  }
  const sidebar = findSidebar();
  if (!sidebar) {
    return "conversation";
  }
  return sidebar.overview ? "conversation/overview" : "conversation/classic";
}

// GitHub renders its pages in stages, so a selector that finds nothing right
// after a navigation usually just hasn't rendered yet. `isPresent` is checked
// again once things have settled, and the selector is reported (once, via
// reportOnce) only if it's still missing then.
const pending = new Set();

export function reportIfStillMissing(
  name,
  isPresent,
  selector = SELECTORS[name]
) {
  if (pending.has(name) || reported.has(name)) {
    return;
  }
  pending.add(name);
  setTimeout(() => {
    pending.delete(name);
    if (!isPresent()) {
      reportOnce(
        name,
        `GitHub element not found: ${name} (${selector}). ` +
          "GitHub's markup may have changed."
      );
    }
  }, 3000);
}

// What GitHub's files view tells us about the diff it's rendering: whether it
// is partial — a selected commit range, single-file mode, a virtualized long
// diff, or a diff over GitHub's file limit. Hiding files is only safe on a
// complete view.
//
// On a full page load the React app is bootstrapped from a JSON blob in the
// page that says all of this. After a client-side hop from another tab the
// blob still describes that other tab, so the URL (which carries a selected
// commit range) is the fallback and the rarer partial views go undetected.
// The classic files view has no blob at all, so there the URL is the only
// check.
export function filesViewIsPartial() {
  const changes = embeddedChangesRoute();
  if (changes) {
    return (
      changes.comparison?.viewing !== "FULL" ||
      changes.comparison?.selectedRange !== null ||
      Boolean(changes.virtualizeDiffEntries) ||
      Boolean(changes.isSingleFileMode) ||
      Boolean(changes.pageLimits?.filesLimitExceeded)
    );
  }
  // /pull/{n}/changes/{sha} or /pull/{n}/changes/{sha}..{sha}
  return /\/pull\/\d+\/(?:changes|files)\/[0-9a-f]/.test(
    window.location.pathname
  );
}

function embeddedChangesRoute() {
  const script = document.querySelector(SELECTORS.embeddedData);
  if (!script) {
    return null;
  }
  try {
    return (
      JSON.parse(script.textContent)?.payload?.pullRequestsChangesRoute || null
    );
  } catch {
    return null;
  }
}

// The pull request's commit statuses and checks, as [{ name, url }] (url is
// the Details link, or null), or null when GitHub didn't answer with them.
//
// The Overview's merge box fetches this to render its checks list, which it
// shows collapsed, so unlike on the classic page the links aren't in the DOM.
// An internal GitHub endpoint, not an API: it answers JSON only to requests
// that say they're XHR (anything else gets a 406), and its shape can change
// without notice. A change here shows up as v3 reports missing from the
// Overview, with a console message.
export async function fetchStatusChecks({ org, repo, number }) {
  const path = `/${org}/${repo}/pull/${number}/page_data/status_checks`;
  try {
    const response = await fetch(new URL(path, window.location.origin), {
      headers: {
        Accept: "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      // A request that stalls (a laptop sleeping mid-request) would otherwise
      // hold up every later read.
      signal: AbortSignal.timeout(15 * 1000),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const { statusChecks } = await response.json();
    if (!Array.isArray(statusChecks)) {
      throw new Error("no statusChecks in the response");
    }
    return statusChecks.map((check) => ({
      name: check.displayName || "",
      url: check.targetUrl || null,
    }));
  } catch (error) {
    reportOnce(
      "statusChecks",
      `couldn't read the pull request's status checks from ${path}: ${error}`
    );
    return null;
  }
}

// GitHub's Open/Draft/Merged/Closed label, which it updates live; "" while
// it isn't rendered.
export function pullRequestStateLabel() {
  return document.querySelector(SELECTORS.stateLabel)?.textContent.trim() || "";
}

// GitHub anchors a file's diff (and its tree row) as `#diff-<digest>`, where
// the digest is the SHA-256 of the path.
export async function diffDigest(path) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(path)
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
