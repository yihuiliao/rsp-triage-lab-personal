#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  checkPrClaStatus,
  collectPrSignals,
  ghApiDelete,
  ghApiJson,
  ghApiPost,
  planDeterministicPrPrecheck
} = require("./pr-signals.js");

const ALLOWED_LAB_REPO = "yihuiliao/rsp-triage-lab-personal";
const DEFAULT_AGENT_DIR = "/tmp/gh-aw/agent";

function validateWorkflowTarget({
  repo,
  expectedRepo = ALLOWED_LAB_REPO,
  itemNumber,
  apiGet = ghApiJson
}) {
  if (repo !== expectedRepo) {
    throw new Error(`This workflow may publish only in ${expectedRepo}`);
  }
  const input = String(itemNumber || "");
  if (!/^[1-9][0-9]*$/.test(input) || !Number.isSafeInteger(Number(input))) {
    throw new Error("item_number must be a positive integer; no other target will be analyzed");
  }
  const issue = apiGet(`repos/${expectedRepo}/issues/${input}`);
  if (!issue || issue.number !== Number(input)) {
    throw new Error("The selected item could not be verified; no other target will be analyzed");
  }
  return issue;
}

function runDeterministicPrecheck({
  repo = process.env.GITHUB_REPOSITORY,
  expectedRepo = ALLOWED_LAB_REPO,
  itemNumber = process.env.ITEM_NUMBER,
  apiGet = ghApiJson,
  apiPost = ghApiPost,
  apiDelete = ghApiDelete,
  checkCla = checkPrClaStatus
} = {}) {
  const issue = validateWorkflowTarget({ repo, expectedRepo, itemNumber, apiGet });

  let skipAgent = false;
  let skipReason = "";
  let unsignedCla = false;
  let removedUnsignedCla = false;

  if (issue.pull_request) {
    const cla =
      issue.draft === true
        ? { is_draft: true, cla_status: "skipped_draft", checks_truncated: false, checks_error: null }
        : checkCla({ repo: expectedRepo, prNumber: issue.number, apiGet });
    const plan = planDeterministicPrPrecheck({
      isDraft: Boolean(cla.is_draft),
      claStatus: cla.cla_status,
      existingLabels: issue.labels,
      checksTruncated: Boolean(cla.checks_truncated)
    });

    skipAgent = plan.skip_agent;
    skipReason = plan.skip_reason;
    unsignedCla = plan.unsigned_cla;

    if (plan.add_labels.length > 0) {
      apiPost(`repos/${expectedRepo}/issues/${issue.number}/labels`, { labels: plan.add_labels });
    }
    for (const label of plan.remove_labels) {
      try {
        apiDelete(
          `repos/${expectedRepo}/issues/${issue.number}/labels/${encodeURIComponent(label)}`
        );
        removedUnsignedCla = true;
      } catch (err) {
        const detail = `${err && err.stderr ? err.stderr : ""}\n${err && err.message ? err.message : ""}`;
        if (!/\b404\b/.test(detail)) {
          throw err;
        }
      }
    }
    if (plan.post_comment) {
      apiPost(`repos/${expectedRepo}/issues/${issue.number}/comments`, {
        body: plan.post_comment
      });
    }
  }

  return {
    skip_agent: skipAgent,
    skip_reason: skipReason,
    unsigned_cla: unsignedCla,
    removed_unsigned_cla: removedUnsignedCla
  };
}

function runPrepareTriageItem({
  repo = process.env.GITHUB_REPOSITORY,
  expectedRepo = ALLOWED_LAB_REPO,
  itemNumber = process.env.ITEM_NUMBER,
  workspaceDir = process.env.GITHUB_WORKSPACE || process.cwd(),
  agentDir = DEFAULT_AGENT_DIR,
  apiGet = ghApiJson,
  collectSignals = collectPrSignals,
  now = () => new Date()
} = {}) {
  const issue = validateWorkflowTarget({ repo, expectedRepo, itemNumber, apiGet });

  fs.mkdirSync(path.join(workspaceDir, ".github/triage/tmp-digests"), { recursive: true });
  fs.mkdirSync(agentDir, { recursive: true });

  const kind = issue.pull_request ? "pull_request" : "issue";
  const triageItem = {
    date: now().toISOString().slice(0, 10),
    repo: expectedRepo,
    item_number: issue.number,
    kind
  };

  let prSignals = null;
  if (kind === "pull_request") {
    prSignals = collectSignals({ repo: expectedRepo, prNumber: issue.number });
    triageItem.is_draft = Boolean(prSignals.is_draft);
    fs.writeFileSync(
      path.join(agentDir, "pr-signals.json"),
      JSON.stringify(prSignals, null, 2) + "\n"
    );
  }
  fs.writeFileSync(
    path.join(agentDir, "triage-item.json"),
    JSON.stringify(triageItem, null, 2) + "\n"
  );

  return { triageItem, prSignals };
}

function main() {
  const cmd = process.argv[2];
  if (cmd === "precheck") {
    const out = runDeterministicPrecheck();
    const lines = [
      `skip_agent=${out.skip_agent}`,
      `skip_reason=${out.skip_reason}`,
      `unsigned_cla=${out.unsigned_cla}`,
      `removed_unsigned_cla=${out.removed_unsigned_cla}`
    ].join("\n") + "\n";
    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, lines);
    } else {
      process.stdout.write(lines);
    }
    return;
  }

  if (cmd === "prepare") {
    runPrepareTriageItem();
    return;
  }

  console.error("Usage: node .github/triage/workflow-steps.js <precheck|prepare>");
  process.exit(1);
}

if (require.main === module) {
  main();
}

module.exports = {
  ALLOWED_LAB_REPO,
  DEFAULT_AGENT_DIR,
  runDeterministicPrecheck,
  runPrepareTriageItem,
  validateWorkflowTarget
};
