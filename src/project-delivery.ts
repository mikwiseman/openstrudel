import { verifyGitHubSignature } from "./aigid-cloud-status.js";

export type ProjectDelivery =
  | { kind:"pull"; pull:number; job:string; sha:string }
  | { kind:"result"; source:"pull"|"commit"; key:string; state:"completed"|"failed"; detail:string; url?:string };

const sha=/^[a-f0-9]{40}$/;
const request=/^wolf\/project-([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/;
const fromBot=(user:any,id:number,login:string)=>user?.id===id && user.login===login;

export function projectDeliveryEvent(repository:string,route:string,secret:string,event:string|undefined,body:Buffer,signature:string|undefined):ProjectDelivery|null {
  verifyGitHubSignature(secret,body,signature);
  if (!["pull_request","issue_comment","deployment_status","workflow_run"].includes(event??"")) return null;
  const value=JSON.parse(body.toString("utf8"));
  if (value.repository?.full_name!==repository) return null;
  if (route === "pages" && event === "deployment_status")
    return pagesResult(repository, value.repository.default_branch, value.deployment, value.deployment_status);
  if(route==="push" && event==="workflow_run"){
    const run=value.workflow_run;
    if(value.action!=="completed" || run?.status!=="completed" || run.event!=="push" ||
       run.path!==".github/workflows/deploy.yml" || !value.repository.default_branch || run.head_branch!==value.repository.default_branch ||
       run.head_repository?.full_name!==repository || !sha.test(run.head_sha) || !Number.isSafeInteger(run.id) || run.id<1 || !run.conclusion) return null;
    const success=run.conclusion==="success";
    return {kind:"result",source:"commit",key:run.head_sha,state:success?"completed":"failed",
      detail:"GitHub completed the deployment workflow with result "+run.conclusion+".\nhttps://github.com/"+repository+"/actions/runs/"+run.id+"\nRevision "+run.head_sha};
  }
  if (route==="branch" && event==="pull_request") {
    const pr=value.pull_request,job=request.exec(pr?.head?.ref??"")?.[1];
    if (!job || !sha.test(pr.head.sha) || pr.head.repo?.full_name!==repository || pr.base?.repo?.full_name!==repository ||
        pr.base.ref!=="main" || !Number.isSafeInteger(pr.number) || pr.number<1) return null;
    return {kind:"pull",pull:pr.number,job,sha:pr.head.sha};
  }
  if (route==="branch" && event==="issue_comment") {
    const {comment,issue}=value;
    if (value.action!=="created" || !issue?.pull_request || !Number.isSafeInteger(issue.number) || issue.number<1 ||
        !fromBot(value.sender,41898282,"github-actions[bot]") || !fromBot(comment?.user,41898282,"github-actions[bot]")) return null;
    const text=String(comment.body??""), match=text.match(/^\*\*Your change is online\.\*\* Open (https:\/\/[^\s)]+)/);
    let detail:string, state:"completed"|"failed";
    if (match) {
      let url:URL;try {url=new URL(match[1]!);} catch {return null;}
      if(url.origin!=="https://"+repository.split("/")[1]+".bbf.waiwai.is" || url.username || url.password) return null;
      state="completed";detail="The project’s deployment workflow confirmed it is online.\n"+url.href;
    } else {
      if (!text.includes("The deploy failed. Read the last comment on the pull request and fix it.")) return null;
      state="failed";detail="The project’s deployment workflow reported a failure.";
    }
    return {kind:"result",source:"pull",key:String(issue.number),state,detail:detail+"\nhttps://github.com/"+repository+"/pull/"+issue.number,
      ...(match ? {url:match[1]!} : {})};
  }
  if (route==="vercel" && event==="deployment_status") {
    const d=value.deployment,s=value.deployment_status;
    if (!fromBot(value.sender,35613825,"vercel[bot]") || !fromBot(s?.creator,35613825,"vercel[bot]") || !fromBot(d?.creator,35613825,"vercel[bot]") ||
        d.environment!=="Production" || s.environment!=="Production" || !sha.test(d.sha) || !["success","failure","error"].includes(s.state)) return null;
    let detail="Vercel reported a production deployment failure.\nhttps://github.com/"+repository+"/commit/"+d.sha;
    if (s.state==="success") {
      let url:URL;try {url=new URL(s.environment_url);} catch {return null;}
      if (url.protocol!=="https:" || !url.hostname.endsWith(".vercel.app") || url.username || url.password || url.port) return null;
      detail="Vercel deployed this revision to Production.\n"+url.href+"\nRevision "+d.sha;
    }
    return {kind:"result",source:"commit",key:d.sha,state:s.state==="success"?"completed":"failed",detail,
      ...(s.state==="success" ? {url:s.environment_url} : {})};
  }
  return null;
}


function pagesResult(repository: string, branch: string, deployment: any, status: any): ProjectDelivery | null {
  const app = deployment?.performed_via_github_app;
  const fromPages = (user: any) => fromBot(user, 52472962, "github-pages[bot]");
  if (!(app?.id === 34598 && app.slug === "github-pages") && !(fromPages(deployment?.creator) && fromPages(status?.creator))) return null;
  if (!branch || deployment?.ref !== branch || deployment.environment !== "github-pages" || status?.environment !== "github-pages"
    || !sha.test(deployment.sha) || !["success", "failure", "error"].includes(status.state)) return null;
  const [owner, project] = repository.toLowerCase().split("/");
  const site = "https://" + owner + ".github.io/" + (project === owner + ".github.io" ? "" : project + "/");
  const success = status.state === "success";
  if (success && status.environment_url?.toLowerCase() !== site) return null;
  return {kind: "result", source: "commit", key: deployment.sha, state: success ? "completed" : "failed", ...(success ? {url:site} : {}),
    detail: (success ? "GitHub Pages published the website.\n" + site : "GitHub Pages reported a deployment failure.") + "\nRevision " + deployment.sha};
}

/** Public Pages deployments can finish before a newly installed webhook starts receiving events. */
export async function readPagesDelivery(repository: string, revision: string, request = fetch): Promise<ProjectDelivery | null> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !sha.test(revision)) return null;
  const root = "https://api.github.com/repos/" + repository;
  const read = async (url: string) => {
    const response = await request(url, {headers: {accept: "application/vnd.github+json"}, signal: AbortSignal.timeout(12_000)});
    if (!response.ok) throw new Error("GitHub Pages returned HTTP " + response.status);
    return response.json();
  };
  const [repo, deployments] = await Promise.all([read(root), read(root + "/deployments?environment=github-pages&per_page=5&sha=" + revision)]);
  const deployment = deployments.find((d: any) => d.sha === revision && d.ref === repo.default_branch && d.environment === "github-pages");
  if (repo.full_name !== repository || !Number.isSafeInteger(deployment?.id) || deployment.id < 1) return null;
  const [status] = await read(root + "/deployments/" + deployment.id + "/statuses?per_page=1");
  return pagesResult(repository, repo.default_branch, deployment, status);
}
