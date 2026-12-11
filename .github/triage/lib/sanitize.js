"use strict";

const MAX_TOUCHED_PACKAGES = 25;
const MAX_REPORTED_ITEMS = 10;
const MAX_IDENTIFIER_LEN = 80;
const MAX_PATH_LEN = 120;
const MAX_PACKAGE_LEN = 214;
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function validateRepoSlug(repo) {
  if (typeof repo !== "string" || !REPO_SLUG_RE.test(repo)) {
    throw new Error(`Invalid repository slug "${repo}" (expected owner/repo).`);
  }
  const [owner, name] = repo.split("/");
  if (owner.startsWith("-") || owner === "." || owner === ".." || name === "." || name === "..") {
    throw new Error(`Invalid repository slug "${repo}" (invalid owner or path traversal segment).`);
  }
  return repo;
}

function validatePrNumber(prNumber) {
  const num = typeof prNumber === "number" ? prNumber : Number(prNumber);
  if (!Number.isSafeInteger(num) || num <= 0 || String(num) !== String(prNumber)) {
    throw new Error(`Invalid pull request number "${prNumber}".`);
  }
  return num;
}

function sanitizeToken(value, maxLen = MAX_IDENTIFIER_LEN) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/[^A-Za-z0-9@._/:-]/g, "_")
    .replace(/_+/g, "_")
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function sanitizeCheckName(value, maxLen = MAX_IDENTIFIER_LEN) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/[^A-Za-z0-9@._/:? -]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/_+/g, "_")
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

module.exports = {
  MAX_IDENTIFIER_LEN,
  MAX_PACKAGE_LEN,
  MAX_PATH_LEN,
  MAX_REPORTED_ITEMS,
  MAX_TOUCHED_PACKAGES,
  REPO_SLUG_RE,
  sanitizeCheckName,
  sanitizeToken,
  validatePrNumber,
  validateRepoSlug
};
