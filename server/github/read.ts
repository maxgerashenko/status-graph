/** Reads the open issues, pull requests and milestones of a project. */
import type { ProjectConfig } from '../../shared/types.ts';
import type { GitHubSnapshot } from '../interfaces.ts';
import { createGitHubApi, type ApiIssue, type ApiPull, type GitHubOptions } from './api.ts';
import { toPullRequest } from './pulls.ts';
import { linkTasks, toTask } from './tasks.ts';

export { parseOpenQuestions } from './openQuestions.ts';
export { parseBlockedBy } from './tasks.ts';

interface ApiMilestone {
  title: string;
  html_url: string;
  open_issues: number;
  closed_issues: number;
}

export async function readGitHub(project: ProjectConfig, options: GitHubOptions): Promise<GitHubSnapshot> {
  const api = createGitHubApi(options);
  const repositoryPath = `repos/${project.repository}`;
  try {
    const [user, issues, pulls, milestones] = await Promise.all([
      api.get<{ login: string }>('user'),
      api.getAll<ApiIssue>(`${repositoryPath}/issues?state=open`),
      api.getAll<ApiPull>(`${repositoryPath}/pulls?state=open`),
      api.getAll<ApiMilestone>(`${repositoryPath}/milestones?state=open`),
    ]);
    return {
      tasks: linkTasks(issues.filter((issue) => !issue.pull_request).map((issue) => toTask(issue, project))),
      pullRequests: pulls.map((pull) => toPullRequest(pull, project.repository)),
      milestones: milestones.map((milestone) => ({
        title: milestone.title,
        url: milestone.html_url,
        openCount: milestone.open_issues,
        closedCount: milestone.closed_issues,
      })),
      login: user.login,
      readAt: new Date().toISOString(),
    };
  } catch (error) {
    throw new Error(`GitHub could not be read. ${(error as Error).message}`);
  }
}
