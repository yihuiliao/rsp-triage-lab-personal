"use strict";

const { MAX_PACKAGE_LEN, sanitizeToken } = require("./sanitize.js");

const VALID_NPM_PKG_RE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

const LOCKFILE_RE = /(^|\/)(yarn\.lock|package-lock\.json|pnpm-lock\.yaml)$/;
const MANIFEST_RE = /(^|\/)package\.json$/;
const EXECUTABLE_PATH_RE = /(^|\/)(bin|scripts)\/|\.sh$/i;
const TEST_FILE_RE = /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/i;
const STORY_OR_VISUAL_RE = /(^|\/)(stories|__snapshots__)\/|\.stories\.[jt]sx?$|\.chromatic\./i;
const DOC_OR_CONFIG_RE = /(^|\/)(docs|examples|starters|\.github)\/|\.(md|mdx|json|ya?ml|lock|txt|svg|png|jpe?g|gif|webp)$/i;
const PUBLIC_API_INDEX_RE = /(^|\/)index\.[cm]?[jt]sx?$/i;
const PUBLIC_API_TYPES_RE = /\.d\.ts$|^packages\/@react-types\/.*\.(?:[cm]?[jt]sx?|d\.ts)$/i;
const RFC_PATH_RE = /^rfcs\//i;
const DESIGN_SURFACE_RE = /^packages\/@react-spectrum\/|^packages\/@adobe\/react-spectrum\/|\.s2\.css$|\/(tokens|themes?|styles?)\//i;
const UI_PATH_RE = /^packages\/(@react-spectrum|@adobe\/react-spectrum|react-aria-components)\//i;
const CORE_PATH_RE = new RegExp(
  [
    "^packages/@react-aria/(collections|interactions|focus|overlays|dnd|selection|grid|gridlist|table|listbox|menu|combobox|datepicker|calendar|dialog|radio|select|tabs|form|tree|utils|ssr|i18n|live-announcer|virtualizer)/",
    "^packages/react-aria/src/(collections|interactions|focus|overlays|dnd|selection|grid|gridlist|table|listbox|menu|combobox|datepicker|calendar|dialog|radio|select|tabs|form|tree|utils|ssr|i18n|live-announcer|virtualizer)/",
    "^packages/@react-stately/(collections|selection|layout|virtualizer|overlays|grid|table|listbox|menu|combobox|list|tree|dnd|datepicker|calendar|data|select|radio|tabs|form)/",
    "^packages/react-stately/src/(collections|selection|layout|virtualizer|overlays|grid|table|listbox|menu|combobox|list|tree|dnd|datepicker|calendar|data|select|radio|tabs|form)/",
    "^packages/@internationalized/",
    "^packages/react-aria-components/src/(Collection|Selection|Focus|Overlay|Popover|Modal|Virtualizer|Table|GridList|ListBox|ComboBox|DatePicker|Calendar|Menu|Dialog|RadioGroup|Select|Tabs|Form|Tree)"
  ].join("|"),
  "i"
);
const PACKAGE_SRC_RE = /^packages\/(?!dev\/)(?:@[^/]+\/[^/]+|[^/]+)\/src\//i;
const PACKAGE_RUNTIME_RE = /^packages\/(?!dev\/)/i;
const TOOLING_AREA_SET = new Set(["perf", "scripts", ".github"]);

// Active or shared @react-spectrum/* packages that are not legacy Spectrum V3.
const ACTIVE_SPECTRUM_PACKAGES = new Set(["@react-spectrum/s2", "@react-spectrum/ai"]);
const ACTIVE_SPECTRUM_PATTERNS = [
  /^@react-spectrum\/s2-/,
  /^@react-spectrum\/style-macro(?:$|-)/
];
const SHARED_NON_V3_SPECTRUM_PACKAGES = new Set(["@react-spectrum/test-utils"]);

function isActiveSpectrumPackage(pkg) {
  return (
    ACTIVE_SPECTRUM_PACKAGES.has(pkg) ||
    ACTIVE_SPECTRUM_PATTERNS.some((re) => re.test(pkg))
  );
}

function classifyPackage(filePath) {
  if (typeof filePath !== "string") return null;
  if (/^packages\/dev\//.test(filePath)) return null;
  let candidate = null;
  const scoped = filePath.match(/^packages\/(@[^/]+\/[^/]+)\//);
  if (scoped) {
    candidate = scoped[1];
  } else {
    const unscoped = filePath.match(/^packages\/([^/]+)\//);
    if (unscoped) {
      candidate = unscoped[1];
    }
  }
  if (!candidate || candidate.length > MAX_PACKAGE_LEN || !VALID_NPM_PKG_RE.test(candidate)) {
    return null;
  }
  return candidate;
}

function classifyArea(filePath) {
  if (typeof filePath !== "string") return null;
  if (/^packages\/dev\/s2-docs\//.test(filePath)) return "s2-docs";
  const devSub = filePath.match(/^packages\/dev\/([^/]+)\//);
  if (devSub) return sanitizeToken(`dev/${devSub[1]}`, 60);
  const top = filePath.match(/^(perf|rfcs|scripts|\.github|examples|starters)\//);
  if (top) return top[1];
  return null;
}

function isActivePackage(pkg) {
  if (!pkg) return false;
  return (
    isActiveSpectrumPackage(pkg) ||
    pkg === "react-aria-components" ||
    pkg === "react-aria" ||
    pkg === "react-stately" ||
    pkg.startsWith("@react-aria/") ||
    pkg.startsWith("@react-stately/") ||
    pkg.startsWith("@internationalized/")
  );
}

function isV3MaintenancePackage(pkg) {
  if (!pkg) return false;
  if (pkg === "@adobe/react-spectrum") return true;
  if (
    pkg.startsWith("@react-spectrum/") &&
    !isActiveSpectrumPackage(pkg) &&
    !SHARED_NON_V3_SPECTRUM_PACKAGES.has(pkg)
  ) {
    return true;
  }
  return false;
}

module.exports = {
  CORE_PATH_RE,
  DESIGN_SURFACE_RE,
  DOC_OR_CONFIG_RE,
  EXECUTABLE_PATH_RE,
  LOCKFILE_RE,
  MANIFEST_RE,
  PACKAGE_RUNTIME_RE,
  PACKAGE_SRC_RE,
  PUBLIC_API_INDEX_RE,
  PUBLIC_API_TYPES_RE,
  RFC_PATH_RE,
  STORY_OR_VISUAL_RE,
  TEST_FILE_RE,
  TOOLING_AREA_SET,
  UI_PATH_RE,
  classifyArea,
  classifyPackage,
  isActivePackage,
  isV3MaintenancePackage
};
