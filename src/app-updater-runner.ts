import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { requestId } from "./aigid-queue.js";
import type {
  AppCodingExecutor,
  AppJob,
  AppSpec,
  AppRollbackRunner,
  AppTargetDispatcher,
  SandboxExecutionResult,
} from "./app-updater.js";
import {
  checkReleaseWorkflows,
  cloudPackages,
  dispatchAiGidCloud,
  prepareGitHubWorkflow,
  mergeWorkerCandidate,
  publishWorkerPatchPullRequest,
  revertGitHubCommit,
  workerReadAccess,
} from "./github.js";
import {
  packageProject,
  preparePortfolio,
  projectWorker,
  publishPortfolio,
  runProjectWorker,
} from "./project-worker.js";
import type { ServerShell } from "./server-shell.js";

const execute = promisify(execFile);

function runContainerHostDeploy(
  root: string,
  host: string,
  user: string,
  slug: string,
  action: "dev" | "prod" | "rollback",
  repo: string,
  ref: string,
) {
  const dir = join(root, ".data/project-worker");
  const identity = join(dir, "identity");
  const knownHosts = join(dir, "known_hosts");
  if (!existsSync(identity)) throw new Error("Container host SSH identity (.data/project-worker/identity) is missing.");
  const sshArgs = [
    "-T",
    "-F",
    "/dev/null",
    "-o",
    "BatchMode=yes",
    "-o",
    "IdentitiesOnly=yes",
    ...(existsSync(knownHosts) ? ["-o", "StrictHostKeyChecking=yes", "-o", `UserKnownHostsFile=${knownHosts}`] : ["-o", "StrictHostKeyChecking=accept-new"]),
    "-o",
    "ClearAllForwardings=yes",
    "-o",
    "ForwardAgent=no",
    "-o",
    "ConnectTimeout=15",
    "-i",
    identity,
    `${user}@${host}`,
    `sudo -n /usr/local/bin/app-deploy ${slug} ${action} ${repo} ${ref}`,
  ];
  return execute("ssh", sshArgs, { timeout: 20 * 60_000, maxBuffer: 8 * 1024 * 1024 });
}

/**
 * Production sandbox executor, target dispatcher, and rollback runner for AppUpdater.
 * Reuses OpenStrudel's live hardened project-worker (wolf-dev), GitHub App, Xcode Cloud,
 * GitHub Actions, ServerShell (openstrudel-update), and BBF dual-env container host.
 */
export function createAppUpdaterRunner(
  root: string,
  options: { shell?: ServerShell } = {},
): {
  executor: AppCodingExecutor;
  dispatcher: AppTargetDispatcher;
  beforeShip: (job:AppJob,spec:AppSpec)=>Promise<void>;
  rollback: AppRollbackRunner;
} {
  const executor: AppCodingExecutor = async ({ id, appId, spec, goal, provider, readOnly, onPhase }): Promise<SandboxExecutionResult> => {
    const worker = projectWorker(root);
    if (!worker) {
      throw new Error("Project build worker (.data/project-worker/config.json) is not configured on this Home.");
    }
    const signal = AbortSignal.timeout(55 * 60_000);
    const jobUuid = randomUUID();
    const isPortfolio = Boolean(worker.portfolio[spec.repo]);

    if (isPortfolio) {
      onPhase?.("cloning", `Checking out ${spec.repo} on project worker.`);
      const res = await preparePortfolio(
        worker,
        {
          id: jobUuid,
          repository: spec.repo,
          goal,
          change: !readOnly,
          selection: { model: null, reasoningEffort: null },
          files: [],
        },
        signal,
      );
      onPhase?.("verifying", res.checks || res.notes);
      return {
        notes: res.notes,
        checks: res.checks,
        touchedPaths: [],
        sandboxMounts: ["/wolf-source (ro)"],
        baseSha: res.base,
        commitSha: res.revision,
        branch: res.branch,
        previousRevision: res.base,
        diffSummary: res.changed ? `Branch ${res.branch} (${res.revision.slice(0, 7)})` : "Read-only inspection",
      };
    }

    onPhase?.("cloning", `Minting scoped read token for ${spec.repo}.`);
    const access = await workerReadAccess(root, spec.repo);
    const branch = `wolf/project-${jobUuid}`;
    const releaseKind = appId === "aigid" || appId === "ai-gid" ? "aigid" : "project";
    onPhase?.("coding", `Running ${provider} inside ephemeral offline container.`);
    const workerRes = await runProjectWorker(
      worker,
      {
        repository: access.repository,
        base: access.base,
        defaultBranch: spec.defaultBranch,
        branch,
        goal,
        change: !readOnly,
        release: releaseKind,
        gitToken: access.gitToken,
        files: [],
        selection: { model: null, reasoningEffort: null },
        provider,
      },
      signal,
    );

    if (readOnly || !workerRes.patch) {
      return {
        notes: workerRes.notes,
        checks: workerRes.checks,
        touchedPaths: [],
        sandboxMounts: ["/work (tmpfs)"],
        baseSha: workerRes.base,
        commitSha: workerRes.base,
        previousRevision: workerRes.base,
        diffSummary: "Read-only inspection",
      };
    }

    onPhase?.("verifying", `Applying patch and opening pull request on ${access.repository}.`);
    const title = workerRes.notes.split("\n")[0]?.slice(0, 120) || `Update ${spec.name ?? appId}`;
    const pr = await publishWorkerPatchPullRequest(root, access.repository, {
      branch,
      base: workerRes.base,
      patch: workerRes.patch,
      title,
      body: `${workerRes.notes}\n\n### Checks\n\`\`\`\n${workerRes.checks || "Reported by sandbox"}\n\`\`\`\n\nJob: \`${id}\` · Engine: \`${provider}\``,
      authorize: () => {},
    });

    return {
      notes: workerRes.notes,
      checks: workerRes.checks,
      touchedPaths: pr.filesChanged,
      sandboxMounts: ["/work (tmpfs)"],
      baseSha: workerRes.base,
      commitSha: pr.commit,
      branch,
      pullNumber: pr.pullNumber,
      pullUrl: pr.pullUrl,
      diffSummary: pr.diffSummary,
      previousRevision: workerRes.base,
    };
  };

  const dispatcher: AppTargetDispatcher = async ({ job, spec, targetName, target, phase, commitSha }) => {
    const worker = projectWorker(root);
    const signal = AbortSignal.timeout(45 * 60_000);
    const jobUuid = job.branch?.replace(/^wolf\/(?:project|aigid)-/, "") ?? randomUUID();
    const mergeCandidate = async () => {
      if (job.mergedSha) return job.mergedSha;
      if (!job.commitSha) throw new Error("Missing candidate revision for release.");
      if (worker?.portfolio[spec.repo]) {
        await publishPortfolio(worker, spec.repo, jobUuid, job.commitSha, signal, true);
        return job.commitSha;
      }
      if (!job.pullNumber) throw new Error("A reviewed pull request is required before publishing.");
      return mergeWorkerCandidate(root, spec.repo, {id:jobUuid, commit:job.commitSha, pull:job.pullNumber}, () => {});
    };

    if (target.kind === "pr_only") {
      return { status: "completed", detail: job.pullUrl ? `Pull request ready: ${job.pullUrl}` : "Candidate prepared." };
    }

    if (target.kind === "container_host") {
      const host = target.host ?? worker?.host;
      const user = target.user ?? worker?.user ?? "wolf-build";
      if (!host) throw new Error(`Container host is not configured for ${target.slug}.`);
      const env = phase === "preview" ? "dev" : target.env;
      const ref = job.pullNumber ? `pr:${job.pullNumber}` : (commitSha ?? job.commitSha ?? spec.defaultBranch);
      const { stdout } = await runContainerHostDeploy(root, host, user, target.slug, env, spec.repo, ref);
      let parsed: { url?: string; previousDigest?: string; detail?: string } = {};
      try {
        parsed = JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}");
      } catch {
        parsed = { detail: stdout.trim().slice(-400) };
      }
      const liveUrl = parsed.url ?? (env === "dev" ? `https://${target.slug}-dev.${target.domain}` : `https://${target.slug}.${target.domain}`);
      return {
        status: "completed",
        detail: parsed.detail ?? `Online at ${liveUrl}`,
        ...(env === "dev" ? { previewUrl: liveUrl } : { prodUrl: liveUrl }),
        ...(parsed.previousDigest ? { previousRevision: parsed.previousDigest } : {}),
      };
    }

    if (target.kind === "xcode_cloud") {
      // The project worker creates wolf/project-* branches. Merge them through
      // the worker's own checks, then let Xcode Cloud verify main's ancestry.
      const mergedSha = await mergeCandidate();
      const release = await dispatchAiGidCloud(
        root,
        spec.repo,
        { id: jobUuid, pull: null, commit: mergedSha },
        () => {},
      );
      return {
        status: "dispatched",
        mergedSha, deliverySha:release.releaseCommit,
        detail: `Xcode Cloud build dispatched for ${spec.repo} (${release.releaseCommit.slice(0, 7)})`,
        ...(target.testflightUrl ? { artifacts: [{ name:"TestFlight", url:target.testflightUrl }] } : {}),
      };
    }

    if (target.kind === "gh_actions") {
      const dispatch = await prepareGitHubWorkflow(root, spec.repo, target);
      const mergedSha = await mergeCandidate();
      const dispatched = await dispatch({
        ref: spec.defaultBranch,
        clientPayload: { jobId: job.id, sha: mergedSha },
        ...(target.workflow === "release-macos.yml" && spec.repo === "mikwiseman/openstrudel" ? { inputs:{sha:mergedSha} } : {}),
      });
      return {
        status: "dispatched",
        mergedSha,
        runId: dispatched.runId,
        detail: dispatched.detail,
        artifacts: [{ name:"GitHub Actions", url:dispatched.url }],
      };
    }

    if (target.kind === "package") {
      if (target.packageTarget === "macos" || target.packageTarget === "desktop") {
        const items = await cloudPackages(
          root,
          spec.repo,
          target.packageTarget,
          job.id,
          commitSha ?? job.commitSha ?? null,
          false,
          () => {},
          signal,
        );
        return {
          status: "completed",
          detail: `Built ${items.map((i) => i.name).join(", ")}`,
          artifacts: items.map((i) => ({ name: i.name, url: i.url, sha256: i.sha256, size: i.size })),
        };
      }
      if (!worker) throw new Error("Project worker is required for Android/Web package builds.");
      const revision = commitSha ?? job.commitSha;
      if (!revision) throw new Error("Missing candidate revision for the package.");
      // The worker caches one receipt per UUID, including when a job requests multiple packages.
      const packageId = requestId(job.proposalId, job.id, spec.repo, `package:${target.packageTarget}:${revision}`);
      const pkg = await packageProject(worker, spec.repo, packageId, target.packageTarget, revision, signal);
      return {
        status: "completed",
        detail: `Built ${pkg.name} (${Math.round(pkg.size / 1024)} KB)`,
        artifacts: [{ name: pkg.name, url: pkg.url, sha256: pkg.sha256, size: pkg.size }],
      };
    }

    if (target.kind === "branch") {
      if (!worker || !job.commitSha) throw new Error("Worker and commit are required for branch publication.");
      await publishPortfolio(worker, spec.repo, jobUuid, job.commitSha, signal, false);
      return {
        status: "dispatched",
        detail: `Published branch for ${spec.repo}`,
        ...(target.previewUrl ? { previewUrl: target.previewUrl } : {}),
      };
    }

    if (target.kind === "push" || target.kind === "vercel" || target.kind === "pages") {
      const mergedSha = await mergeCandidate();
      return {
        status: "dispatched", mergedSha,
        detail: `Merged ${mergedSha.slice(0, 7)} to ${spec.defaultBranch}. Waiting for ${targetName} deployment.`,
      };
    }

    if (target.kind === "openstrudel_update") {
      if (!options.shell) throw new Error("ServerShell is unavailable for openstrudel-update.");
      return { status: "completed", mergedSha:await mergeCandidate(), detail: "Candidate ready for openstrudel-update." };
    }

    return { status: "dispatched", detail: `Queued ${targetName}` };
  };

  const rollback: AppRollbackRunner = async ({ job, spec, reason }) => {
    const worker = projectWorker(root);
    const containerTarget = job.targets
      .map((name) => spec.targets[name])
      .find((t): t is Extract<typeof t, { kind: "container_host" }> => t?.kind === "container_host");

    if (containerTarget) {
      const host = containerTarget.host ?? worker?.host;
      const user = containerTarget.user ?? worker?.user ?? "wolf-build";
      if (!host) throw new Error("Container host not configured for rollback.");
      const { stdout } = await runContainerHostDeploy(root, host, user, containerTarget.slug, "rollback", spec.repo, job.previousRevision ?? "prev");
      const url = `https://${containerTarget.slug}.${containerTarget.domain}`;
      return { detail: stdout.trim().slice(-300) || `Rolled back ${containerTarget.slug} to previous verified image.`, prodUrl: url };
    }

    const shipped = job.mergedSha ?? job.commitSha;
    if (!shipped) {
      throw new Error("No shipped commit SHA recorded for rollback.");
    }
    const reverted = await revertGitHubCommit(root, spec.repo, {
      commitSha: shipped,
      jobId: job.id,
      reason,
      authorize: () => {},
    });
    return {
      detail: `Reverted ${shipped.slice(0, 7)} via ${reverted.revertSha.slice(0, 7)}`,
      revertSha: reverted.revertSha,
      pullUrl: reverted.pullUrl,
    };
  };

  const beforeShip = (job:AppJob, spec:AppSpec) => checkReleaseWorkflows(root,job,job.targets.flatMap(name=>{
    const target = spec.targets[name];
    return target?.kind==="gh_actions" ? [target] : [];
  }));
  return { executor, beforeShip, dispatcher, rollback };
}
