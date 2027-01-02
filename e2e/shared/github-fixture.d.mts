export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface GitHubRunContext {
  repo: string;
  remoteUrl: string;
  runId: string;
  isLive: boolean;
  workDir: string;
  homeDir: string;
  outputsDir: string;
  bareRemoteDir?: string;
  env: NodeJS.ProcessEnv;
  createdBranches: Set<string>;
  createdPrNumbers: Set<number>;
  prevEnv: Record<string, string | undefined>;
}

export declare const REPO_ROOT: string;
export declare const BIN: string;
export declare const DEFAULT_LIVE_REPO: string;
export declare const LIVE_OUTPUTS_DIR: string;
export declare const GITHUB_FIXTURES_DIR: string;

export declare function isLiveGitHubMode(): boolean;
export declare function resolveLiveRepo(): string;
export declare function runCmd(
  command: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<ExecResult>;
export declare function runCmdChecked(
  command: string,
  args: string[],
  opts?: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<ExecResult>;
export declare function runCli(args: string[], homeDir: string, cwd?: string): Promise<ExecResult>;
export declare function createGitHubRunContext(prefix?: string): Promise<GitHubRunContext>;
export declare function writeLiveArtifact(name: string, content: string): Promise<string>;
export declare function cleanupGitHubRunContext(ctx: GitHubRunContext): Promise<void>;
