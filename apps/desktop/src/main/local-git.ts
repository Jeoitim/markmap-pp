import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { watch as watchFileSystem } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import type {
  DesktopLocalGitBranch,
  DesktopLocalGitCommit,
  DesktopLocalGitFile,
  DesktopLocalGitGraph,
  DesktopLocalGitRepository,
  DesktopLocalGitState,
} from '../shared/contracts.js';
import { getSecureValue, setSecureValue } from './secure-store.js';

const repositoryStoreKey = 'local-git-repositories';
const documentExtension = /\.(md|markdown|mmd|mermaid)$/i;
const maxRepositoryFiles = 10_000;
const maxMarkdownBytes = 20 * 1024 * 1024;

interface StoredRepository {
  id: string;
  root: string;
  lastOpenedAt: number;
}

interface StoredRepositoryState {
  activeId: string | null;
  repositories: StoredRepository[];
}

function runGit(root: string, args: string[], nonInteractive = false, preserveOutput = false) {
  return new Promise<string>((resolve, reject) => {
    execFile(
      'git',
      ['-C', root, ...args],
      {
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: nonInteractive
          ? {
              ...process.env,
              GIT_TERMINAL_PROMPT: '0',
              GCM_INTERACTIVE: 'Never',
            }
          : process.env,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message));
          return;
        }
        // Git porcelain output intentionally starts with a space for unstaged
        // changes. Trimming the whole string corrupts the first status entry.
        resolve(preserveOutput ? stdout : stdout.replace(/(?:\r?\n)+$/, ''));
      },
    );
  });
}

function safeRemoteLabel(value: string) {
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname}`.replace(/\.git$/, '');
  } catch {
    return value
      .replace(/^[^@\s]+@/, '')
      .replace(':', '/')
      .replace(/\.git$/, '');
  }
}

function repositoryId(root: string) {
  const normalized = process.platform === 'win32' ? root.toLowerCase() : root;
  return createHash('sha256').update(normalized).digest('hex').slice(0, 24);
}

async function readRepositoryState(): Promise<StoredRepositoryState> {
  const stored = await getSecureValue(repositoryStoreKey);
  if (!stored) return { activeId: null, repositories: [] };
  try {
    const value = JSON.parse(stored) as StoredRepositoryState;
    return {
      activeId: typeof value.activeId === 'string' ? value.activeId : null,
      repositories: Array.isArray(value.repositories)
        ? value.repositories
            .filter(
              (item) =>
                typeof item?.id === 'string' &&
                typeof item.root === 'string' &&
                typeof item.lastOpenedAt === 'number',
            )
            .slice(0, 20)
        : [],
    };
  } catch {
    return { activeId: null, repositories: [] };
  }
}

async function writeRepositoryState(state: StoredRepositoryState) {
  await setSecureValue(repositoryStoreKey, JSON.stringify(state));
}

function safeRelativeMarkdownPath(value: string) {
  const normalized = value.replaceAll('\\', '/').replace(/^\/+/, '');
  if (
    !normalized ||
    path.posix.isAbsolute(normalized) ||
    normalized.split('/').some((part) => part === '..') ||
    !documentExtension.test(normalized)
  )
    throw new Error('仅允许访问仓库内的 Markdown 文件');
  return normalized;
}

function safeRelativeWorkspacePath(value: string, kind: 'file' | 'folder') {
  const normalized = value.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (
    !normalized ||
    path.posix.isAbsolute(normalized) ||
    normalized.split('/').some((part) => !part || part === '.' || part === '..' || part === '.git') ||
    (kind === 'file' && !documentExtension.test(normalized))
  ) throw new Error(kind === 'file' ? '仅允许操作工作区内的 Markdown 文件' : '文件夹路径无效');
  return normalized;
}

function gitStatusCode(value: string): DesktopLocalGitFile['gitStatus'] {
  if (value === '??') return '?';
  if (/U|AA|DD/.test(value)) return 'U';
  if (/R|C/.test(value)) return 'R';
  if (value.includes('A')) return 'A';
  if (value.includes('D')) return 'D';
  return 'M';
}

async function readWorkspaceStatus(root: string) {
  const output = await runGit(root, [
    '--no-optional-locks', '-c', 'core.quotepath=false',
    'status', '--porcelain=v1', '-z', '--untracked-files=all',
  ]);
  const statuses = new Map<string, DesktopLocalGitFile['gitStatus']>();
  const records = output.split('\0').filter(Boolean);
  let changedCount = 0;
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!;
    changedCount += 1;
    const code = record.slice(0, 2);
    const relative = record.slice(3).replaceAll('\\', '/');
    if (documentExtension.test(relative)) statuses.set(relative, gitStatusCode(code));
    // In -z mode a rename/copy is followed by its original path as a second
    // NUL-delimited field. The first field is the current path shown in the tree.
    if (/R|C/.test(code)) index += 1;
  }
  return { changedCount, statuses };
}

async function listMarkdownGitStatus(root: string) {
  return (await readWorkspaceStatus(root)).statuses;
}

async function listChangedMarkdownPaths(root: string) {
  const output = await runGit(root, [
    '-c',
    'core.quotepath=false',
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    'HEAD',
    '--',
  ], false, true).catch(() => '');
  const trackedChanges = output.split('\0').filter((relative) => documentExtension.test(relative));
  return Array.from(new Set([
    ...trackedChanges,
    ...(await listMarkdownGitStatus(root)).keys(),
  ]));
}

async function discardMarkdownPaths(
  repository: DesktopLocalGitRepository,
  relativePaths: string[],
) {
  const paths = Array.from(new Set(relativePaths.map(safeRelativeMarkdownPath)));
  if (!paths.length) return;
  const headFiles = repository.head
    ? new Set((await runGit(repository.root, [
        'ls-tree',
        '-r',
        '-z',
        '--name-only',
        'HEAD',
      ], false, true)).split('\0').filter((relative) => documentExtension.test(relative)))
    : new Set<string>();
  const tracked = paths.filter((relative) => headFiles.has(relative));
  const created = paths.filter((relative) => !headFiles.has(relative));
  const batches = (values: string[]) => Array.from(
    { length: Math.ceil(values.length / 100) },
    (_, index) => values.slice(index * 100, index * 100 + 100),
  );
  for (const batch of batches(tracked)) {
    await runGit(repository.root, [
      'restore',
      '--source=HEAD',
      '--staged',
      '--worktree',
      '--',
      ...batch,
    ]);
  }
  for (const batch of batches(created)) {
    await runGit(repository.root, ['rm', '--cached', '--ignore-unmatch', '--', ...batch]).catch(() => '');
  }
  for (const relative of created) {
    const target = path.resolve(repository.root, ...relative.split('/'));
    const prefix = `${repository.root}${path.sep}`;
    if (!target.startsWith(prefix)) throw new Error('文件路径超出 Git 仓库范围');
    await fs.lstat(target).then(async (stat) => {
      if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('仅允许移除未提交的 Markdown 文件');
      await fs.rm(target);
    }).catch((error) => {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    });
  }
}

async function listWorkspaceEntries(root: string) {
  const files: DesktopLocalGitFile[] = [];
  const folders: string[] = [];
  const candidates: { absolute: string; relative: string }[] = [];
  const visit = async (directory: string, relativeDirectory: string) => {
    if (candidates.length >= maxRepositoryFiles) return;
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (candidates.length >= maxRepositoryFiles) break;
      if (entry.isSymbolicLink() || entry.name.toLowerCase() === '.git') continue;
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (folders.length < maxRepositoryFiles) folders.push(relative);
        await visit(absolute, relative);
      } else if (entry.isFile() && documentExtension.test(entry.name)) {
        candidates.push({ absolute, relative });
      }
    }
  };
  await visit(root, '');
  for (let index = 0; index < candidates.length; index += 32) {
    const batch = await Promise.all(candidates.slice(index, index + 32).map(async ({ absolute, relative }) => {
      const stat = await fs.stat(absolute).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!stat?.isFile()) return null;
      return { path: relative, size: stat.size, updatedAt: stat.mtimeMs, gitStatus: null };
    }));
    for (const file of batch) if (file) files.push(file);
  }
  files.sort((left, right) => left.path.localeCompare(right.path));
  return { files, folders };
}

function preferredRemote(output: string) {
  const names = output.split(/\r?\n/).filter(Boolean);
  return names.includes('origin') ? 'origin' : names[0] ?? null;
}

async function inspectRepository(
  root: string,
): Promise<DesktopLocalGitRepository> {
  const realRoot = await fs.realpath(root);
  const gitRoot = await runGit(realRoot, ['rev-parse', '--show-toplevel'])
    .then((value) => fs.realpath(value))
    .catch(() => null);
  if (!gitRoot) {
    return {
      id: repositoryId(realRoot),
      name: path.basename(realRoot),
      root: realRoot,
      isGitRepository: false,
      branch: '',
      head: '',
      changedCount: 0,
      markdownChangedCount: 0,
      remoteName: null,
      remoteLabel: null,
      upstream: null,
      aheadCount: 0,
      behindCount: 0,
      ...await listWorkspaceEntries(realRoot),
      lastOpenedAt: Date.now(),
    };
  }
  const [branchName, head, status, remoteOutput, upstream, entries] = await Promise.all([
    runGit(gitRoot, ['branch', '--show-current']),
    runGit(gitRoot, ['rev-parse', '--short', 'HEAD']).catch(() => ''),
    readWorkspaceStatus(gitRoot),
    runGit(gitRoot, ['remote']),
    runGit(gitRoot, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']).catch(() => ''),
    listWorkspaceEntries(gitRoot),
  ]);
  const branch = branchName || 'HEAD';
  const remoteName = preferredRemote(remoteOutput);
  const remoteBranch = remoteName && branch !== 'HEAD' ? `${remoteName}/${branch}` : '';
  const comparisonRef = upstream || remoteBranch;
  const [remoteUrl, divergence] = await Promise.all([
    remoteName ? runGit(gitRoot, ['remote', 'get-url', remoteName]).catch(() => '') : '',
    comparisonRef ? runGit(gitRoot, ['rev-list', '--left-right', '--count', `HEAD...${comparisonRef}`]).catch(() => '') : '',
  ]);
  for (const file of entries.files) {
    file.gitStatus = status.statuses.get(file.path) || null;
    status.statuses.delete(file.path);
  }
  const markdownChangedCount = entries.files.filter((file) => file.gitStatus).length + status.statuses.size;
  for (const [relative, gitStatus] of status.statuses) entries.files.push({ path: relative, size: 0, updatedAt: 0, gitStatus });
  if (status.statuses.size) entries.files.sort((left, right) => left.path.localeCompare(right.path));
  const [aheadText = '0', behindText = '0'] = divergence.split(/\s+/);
  return {
    id: repositoryId(gitRoot),
    name: path.basename(gitRoot),
    root: gitRoot,
    isGitRepository: true,
    branch,
    head,
    changedCount: status.changedCount,
    markdownChangedCount,
    remoteName,
    remoteLabel: remoteUrl ? safeRemoteLabel(remoteUrl) : null,
    upstream: upstream || null,
    aheadCount: Number.parseInt(aheadText, 10) || 0,
    behindCount: Number.parseInt(behindText, 10) || 0,
    ...entries,
    lastOpenedAt: Date.now(),
  };
}

export async function inspectLocalGitRepository(id: string) {
  return resolveStoredRepository(id).then((value) => value.repository);
}

export async function watchLocalGitRepository(
  id: string,
  onChange: (repositoryId: string) => void,
) {
  const { root } = await resolveStoredWorkspace(id);
  let timer: NodeJS.Timeout | null = null;
  const watcher = watchFileSystem(root, { recursive: true }, (_event, filename) => {
    const relative = filename?.replaceAll('\\', '/');
    if (relative?.startsWith('.git/') && !/^\.git\/(?:HEAD$|index$|packed-refs$|refs\/)/.test(relative)) return;
    if (relative?.endsWith('.lock')) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => onChange(id), 180);
  });
  return () => {
    if (timer) clearTimeout(timer);
    watcher.close();
  };
}

async function resolveStoredWorkspace(id: string) {
  const state = await readRepositoryState();
  const stored = state.repositories.find((item) => item.id === id);
  if (!stored) throw new Error('本地 Git 仓库记录不存在');
  return { state, stored, root: await fs.realpath(stored.root) };
}

async function resolveStoredRepository(id: string) {
  const { state, stored, root } = await resolveStoredWorkspace(id);
  return { state, stored, repository: await inspectRepository(root) };
}

async function resolveLocalGitRoot(id: string, error: string) {
  const { root } = await resolveStoredWorkspace(id);
  const gitRoot = await runGit(root, ['rev-parse', '--show-toplevel']).then((value) => fs.realpath(value)).catch(() => null);
  if (gitRoot !== root) throw new Error(error);
  return root;
}

async function resolveRepositoryFile(
  repositoryIdValue: string,
  relativePath: string,
  allowMissing = false,
) {
  const { repository } = await resolveStoredRepository(repositoryIdValue);
  const relative = safeRelativeMarkdownPath(relativePath);
  const target = path.resolve(repository.root, ...relative.split('/'));
  const prefix = `${repository.root}${path.sep}`;
  if (!target.startsWith(prefix)) throw new Error('文件路径超出 Git 仓库范围');
  if (allowMissing) {
    const parent = await fs.realpath(path.dirname(target));
    if (parent !== repository.root && !parent.startsWith(prefix))
      throw new Error('文件路径超出 Git 仓库范围');
  } else {
    const realTarget = await fs.realpath(target);
    if (!realTarget.startsWith(prefix))
      throw new Error('文件路径超出 Git 仓库范围');
  }
  return { repository, relative, target };
}

async function resolveWorkspacePath(root: string, relative: string, allowMissing: boolean) {
  const target = path.resolve(root, ...relative.split('/'));
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!target.startsWith(prefix)) throw new Error('目标路径超出本地工作区范围');
  const real = await fs.realpath(allowMissing ? path.dirname(target) : target);
  if (!(allowMissing && real === root) && !real.startsWith(prefix))
    throw new Error('目标路径超出本地工作区范围');
  return { relative, target };
}

async function resolveWorkspaceTarget(id: string, relativePath: string, kind: 'file' | 'folder', allowMissing = false) {
  const { root } = await resolveStoredWorkspace(id);
  return { root, ...await resolveWorkspacePath(root, safeRelativeWorkspacePath(relativePath, kind), allowMissing) };
}

async function assertManagedDirectory(directory: string) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw new Error('包含符号链接的文件夹不能在应用内移动或删除');
    if (entry.name === '.git') throw new Error('不能移动或删除 Git 元数据目录');
    const child = path.join(directory, entry.name);
    if (entry.isDirectory()) await assertManagedDirectory(child);
    else if (!entry.isFile() || !documentExtension.test(entry.name))
      throw new Error('文件夹包含未显示的非 Markdown 文件，请使用系统文件管理器操作');
  }
}

export async function getLocalGitState(): Promise<DesktopLocalGitState> {
  const state = await readRepositoryState();
  const repositories = (
    await Promise.all(
      state.repositories.map(async (stored) => {
        try {
          return {
            ...(await inspectRepository(stored.root)),
            lastOpenedAt: stored.lastOpenedAt,
          };
        } catch {
          return null;
        }
      }),
    )
  ).filter((item): item is DesktopLocalGitRepository => Boolean(item));
  const activeId = repositories.some((item) => item.id === state.activeId)
    ? state.activeId
    : repositories[0]?.id ?? null;
  return { activeId, repositories };
}

export async function openLocalGitRepository(window: BrowserWindow) {
  const result = await dialog.showOpenDialog(window, {
    properties: ['openDirectory'],
    title: '打开本地文件夹',
    buttonLabel: '打开文件夹',
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const repository = await inspectRepository(result.filePaths[0]);
  const state = await readRepositoryState();
  const stored = {
    id: repository.id,
    root: repository.root,
    lastOpenedAt: Date.now(),
  };
  await writeRepositoryState({
    activeId: repository.id,
    repositories: [
      stored,
      ...state.repositories.filter((item) => item.id !== repository.id),
    ].slice(0, 20),
  });
  return getLocalGitState();
}

export async function selectLocalGitRepository(id: string) {
  const state = await readRepositoryState();
  if (!state.repositories.some((item) => item.id === id))
    throw new Error('本地 Git 仓库记录不存在');
  await writeRepositoryState({ ...state, activeId: id });
  return getLocalGitState();
}

export async function forgetLocalGitRepository(id: string) {
  const state = await readRepositoryState();
  const repositories = state.repositories.filter((item) => item.id !== id);
  await writeRepositoryState({
    activeId: state.activeId === id ? repositories[0]?.id ?? null : state.activeId,
    repositories,
  });
  return getLocalGitState();
}

export async function readLocalGitMarkdown(id: string, relativePath: string) {
  const { root } = await resolveStoredWorkspace(id);
  const { relative, target } = await resolveWorkspacePath(root, safeRelativeMarkdownPath(relativePath), false);
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error('目标不是文件');
  if (stat.size > maxMarkdownBytes)
    throw new Error('Markdown 文件不能超过 20 MB');
  return { path: relative, content: await fs.readFile(target, 'utf8') };
}

export async function readLocalGitHistory(id: string, relativePaths: string[]) {
  const root = await resolveLocalGitRoot(id, '当前文件夹不是 Git 仓库，无法查看历史提交记录');
  const paths = relativePaths.slice(0, 20).map(safeRelativeMarkdownPath);
  return runGit(root, [
    '--literal-pathspecs', 'log',
    '--max-count=12',
    '--date=short',
    '--pretty=format:%h | %an | %ad | %s',
    ...(paths.length ? ['--', ...paths] : []),
  ]).catch(() => '');
}

export async function readLocalGitFileHistory(id: string, relativePath: string) {
  const root = await resolveLocalGitRoot(id, '当前文件夹不是 Git 仓库，无法查看文件历史');
  const relative = safeRelativeMarkdownPath(relativePath);
  const output = await runGit(root, [
    '--literal-pathspecs', 'log',
    '--max-count=50',
    '--date=iso-strict',
    '--pretty=format:%H%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s',
    '--',
    relative,
  ]).catch(() => '');
  return parseLocalCommits(output);
}

function parseLocalCommits(output: string): DesktopLocalGitCommit[] {
  return output.split(/\r?\n/).filter(Boolean).map((line): DesktopLocalGitCommit => {
    const [sha = '', parents = '', author = '', date = '', decorations = '', message = ''] = line.split('\x1f');
    return {
      sha,
      parents: parents.split(' ').filter(Boolean),
      author,
      date,
      message,
      refs: decorations.split(',').map((value) => value.trim().replace(/^HEAD -> /, '')).filter(Boolean),
    };
  });
}

export async function readLocalGitMarkdownVersion(
  id: string,
  relativePath: string,
  commitSha: string,
) {
  const root = await resolveLocalGitRoot(id, '当前文件夹不是 Git 仓库，无法读取历史版本');
  const relative = safeRelativeMarkdownPath(relativePath);
  if (!/^[0-9a-f]{7,40}$/i.test(commitSha)) throw new Error('提交标识无效');
  const content = await runGit(root, ['show', `${commitSha}:${relative}`], false, true)
    .catch(() => { throw new Error('该提交中找不到此文件，文件可能在更早版本使用了其他名称'); });
  return { path: relative, commitSha, content };
}

export async function writeLocalGitMarkdown(
  id: string,
  relativePath: string,
  content: string,
  guard?: { expected: string | null; branch?: string },
) {
  if (Buffer.byteLength(content, 'utf8') > maxMarkdownBytes)
    throw new Error('Markdown 文件不能超过 20 MB');
  const { root } = await resolveStoredWorkspace(id);
  const { relative, target } = await resolveWorkspacePath(root, safeRelativeMarkdownPath(relativePath), true);
  if (guard) {
    const branch = await runGit(root, ['branch', '--show-current']).then((value) => value || 'HEAD').catch(() => undefined);
    if (guard.branch !== branch) throw new Error('当前分支已切换，请重新生成提案');
  }
  try {
    const stat = await fs.lstat(target);
    if (stat.isSymbolicLink()) throw new Error('不允许写入符号链接');
    if (!stat.isFile()) throw new Error('目标不是文件');
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
      throw error;
  }
  if (guard?.expected === null) {
    await fs.writeFile(target, content, { encoding: 'utf8', flag: 'wx' });
  } else {
    if (guard && await fs.readFile(target, 'utf8') !== guard.expected)
      throw new Error('文件在生成提案后已修改，请重新生成 Diff');
    await fs.writeFile(target, content, 'utf8');
  }
  return { path: relative, repository: await inspectRepository(root) };
}

export async function createLocalWorkspaceTarget(
  id: string,
  relativePath: string,
  kind: 'file' | 'folder',
  content: string,
) {
  if (Buffer.byteLength(content, 'utf8') > maxMarkdownBytes)
    throw new Error('Markdown 文件不能超过 20 MB');
  const { root, relative, target } = await resolveWorkspaceTarget(id, relativePath, kind, true);
  if (relative.split('/').some((part) => part.toLowerCase() === '.git'))
    throw new Error('该名称不可用');
  const name = path.basename(target);
  if (process.platform === 'win32' && (/[<>:"|?*]|[. ]$/.test(name) || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name)))
    throw new Error('Windows 不支持此名称');
  try {
    if (kind === 'folder') await fs.mkdir(target);
    else await fs.writeFile(target, content, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
      throw new Error('目标位置已存在同名文件或文件夹');
    throw error;
  }
  return inspectRepository(root);
}

export async function moveLocalWorkspaceTarget(
  id: string,
  sourcePath: string,
  destinationPath: string,
  kind: 'file' | 'folder',
) {
  const { root } = await resolveStoredWorkspace(id);
  const source = await resolveWorkspacePath(root, safeRelativeWorkspacePath(sourcePath, kind), false);
  const destination = await resolveWorkspacePath(root, safeRelativeWorkspacePath(destinationPath, kind), true);
  const sourceStat = await fs.lstat(source.target);
  if (sourceStat.isSymbolicLink() || (kind === 'folder' ? !sourceStat.isDirectory() : !sourceStat.isFile()))
    throw new Error('源文件或文件夹已变化');
  if (kind === 'folder') {
    if (destination.relative.startsWith(`${source.relative}/`))
      throw new Error('不能把文件夹移动到自身内部');
    await assertManagedDirectory(source.target);
  }
  await fs.lstat(destination.target).then(
    async () => {
      const caseOnly = process.platform === 'win32' && source.target.toLowerCase() === destination.target.toLowerCase();
      if (!caseOnly || await fs.realpath(source.target) !== await fs.realpath(destination.target))
        throw new Error('目标位置已存在同名文件或文件夹');
    },
    (error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; },
  );
  await fs.rename(source.target, destination.target);
}

export async function removeLocalWorkspaceTarget(
  id: string,
  relativePath: string,
  kind: 'file' | 'folder',
) {
  const resolved = await resolveWorkspaceTarget(id, relativePath, kind);
  const stat = await fs.lstat(resolved.target);
  if (stat.isSymbolicLink()) throw new Error('不允许删除符号链接');
  if (kind === 'file' && !stat.isFile()) throw new Error('目标不是 Markdown 文件');
  if (kind === 'folder') {
    if (!stat.isDirectory()) throw new Error('目标不是文件夹');
    await assertManagedDirectory(resolved.target);
  }
  await fs.rm(resolved.target, { recursive: kind === 'folder', force: false });
  return inspectRepository(resolved.root);
}

export async function discardLocalGitChanges(id: string) {
  const { repository } = await resolveStoredRepository(id);
  if (!repository.isGitRepository) throw new Error('当前文件夹不是 Git 仓库，无法放弃版本修改');
  if (!repository.head) throw new Error('仓库还没有提交记录，不能恢复到上一版本');
  await discardMarkdownPaths(repository, await listChangedMarkdownPaths(repository.root));
  return inspectRepository(repository.root);
}

export async function discardLocalGitFile(id: string, relativePath: string) {
  const resolved = await resolveRepositoryFile(id, relativePath, true);
  const { repository, relative } = resolved;
  if (!repository.isGitRepository)
    throw new Error('当前文件夹不是 Git 仓库，无法放弃版本修改');
  await discardMarkdownPaths(repository, [relative]);
  return inspectRepository(repository.root);
}

async function readLocalBranches(root: string): Promise<DesktopLocalGitBranch[]> {
  const output = await runGit(root, [
    'for-each-ref',
    '--format=%(refname)%09%(objectname:short)%09%(upstream:short)%09%(HEAD)%09%(symref)',
    'refs/heads', 'refs/remotes',
  ]);
  return output.split(/\r?\n/).filter(Boolean).flatMap((line) => {
    const [ref = '', sha = '', upstream = '', marker = '', symbolic = ''] = line.split('\t');
    if (!ref || symbolic) return [];
    const remote = ref.startsWith('refs/remotes/');
    return [{
      name: ref.slice(remote ? 'refs/remotes/'.length : 'refs/heads/'.length),
      sha, remote, current: marker.trim() === '*', upstream: upstream || null,
    }];
  });
}

export async function readLocalGitGraph(id: string): Promise<DesktopLocalGitGraph> {
  const root = await resolveLocalGitRoot(id, '当前文件夹不是 Git 仓库，无法查看提交图');
  const [branches, output] = await Promise.all([
    readLocalBranches(root),
    runGit(root, [
      'log', '--all', '--max-count=100', '--date=iso-strict',
      '--pretty=format:%H%x1f%P%x1f%an%x1f%aI%x1f%D%x1f%s',
    ]).catch(() => ''),
  ]);
  return { branches, commits: parseLocalCommits(output) };
}

export async function switchLocalGitBranch(id: string, requestedBranch: string, remote?: boolean) {
  const root = await resolveLocalGitRoot(id, '当前文件夹不是 Git 仓库，无法切换分支');
  const [status, branches] = await Promise.all([readWorkspaceStatus(root), readLocalBranches(root)]);
  if (status.changedCount) throw new Error('切换分支前请先提交或放弃当前工作区修改');
  const selected = branches.find((branch) => branch.name === requestedBranch && (remote === undefined || branch.remote === remote));
  if (!selected) throw new Error('所选分支不存在或已失效');
  if (selected.remote) {
    const localName = selected.name.slice(selected.name.indexOf('/') + 1);
    const local = branches.find((branch) => !branch.remote && branch.name === localName);
    if (local) await runGit(root, ['switch', '--', local.name]);
    else await runGit(root, ['switch', '--track', '-c', localName, '--', `refs/remotes/${selected.name}`]);
  } else await runGit(root, ['switch', '--', selected.name]);
  return inspectRepository(root);
}

export async function refreshLocalGitRepository(id: string) {
  const { root } = await resolveStoredWorkspace(id);
  const gitRoot = await runGit(root, ['rev-parse', '--show-toplevel']).then((value) => fs.realpath(value)).catch(() => null);
  if (!gitRoot) return inspectRepository(root);
  const remoteName = preferredRemote(await runGit(gitRoot, ['remote']));
  if (!remoteName) return inspectRepository(root);
  try {
    await runGit(gitRoot, ['fetch', '--prune', remoteName], true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/authentication|permission denied|could not read username|terminal prompts disabled/i.test(message))
      throw new Error('Git 凭据不可用，请先在系统 Git 凭据管理器或 SSH Agent 中完成登录');
    throw new Error(`检查远端更新失败：${message}`);
  }
  return inspectRepository(root);
}

export async function syncLocalGitRepository(id: string) {
  const repository = await refreshLocalGitRepository(id);
  if (!repository.isGitRepository)
    throw new Error('当前文件夹不是 Git 仓库，无法同步版本记录');
  if (!repository.remoteName)
    throw new Error('当前本地仓库没有配置远程地址，无法同步');
  if (repository.branch === 'HEAD')
    throw new Error('当前处于 detached HEAD，无法同步远程分支');
  if (!repository.behindCount) return repository;
  try {
    await runGit(repository.root, [
      'pull',
      '--rebase',
      '--autostash',
      repository.remoteName,
      repository.branch,
    ], true);
  } catch (error) {
    await runGit(repository.root, ['rebase', '--abort']).catch(() => '');
    const message = error instanceof Error ? error.message : String(error);
    if (/conflict|could not apply|patch failed/i.test(message))
      throw new Error('同步产生冲突，已停止自动同步；请使用专业 Git 工具检查并解决冲突');
    throw new Error(`同步远端更新失败：${message}`);
  }
  return inspectRepository(repository.root);
}

export async function commitLocalGitMarkdown(
  id: string, message: string, scope?: { branch: string; files: { path: string; content: string }[] },
) {
  const trimmed = message.trim();
  if (trimmed.length > 160) throw new Error('提交说明不能超过 160 字');
  const repository = scope ? (await resolveStoredRepository(id)).repository : await refreshLocalGitRepository(id);
  if (!repository.isGitRepository)
    throw new Error('当前文件夹不是 Git 仓库，无法创建提交');
  if (!scope && repository.behindCount)
    throw new Error(`远端领先 ${repository.behindCount} 个提交，请先同步远端更新再提交`);
  const changed = await listChangedMarkdownPaths(repository.root);
  const paths = scope ? scope.files.map((file) => safeRelativeMarkdownPath(file.path)) : changed;
  if (scope) {
    if (repository.branch !== scope.branch || repository.branch === 'HEAD') throw new Error('当前分支已切换或处于 detached HEAD');
    if (new Set(paths).size !== paths.length || paths.some((relative) => !changed.includes(relative)))
      throw new Error('待提交清单已变化，请重新审核');
    for (const file of scope.files) {
      const { target } = await resolveRepositoryFile(id, file.path);
      const stat = await fs.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink() || await fs.readFile(target, 'utf8') !== file.content)
        throw new Error(`待提交内容已变化：${file.path}`);
    }
  }
  if (!paths.length) throw new Error('仓库中没有可提交的 Markdown 变更');
  if (paths.length > 300)
    throw new Error('Markdown 变更超过 300 个，请先使用专业 Git 工具分批提交');
  const commitMessage = (trimmed || (paths.length === 1
    ? `docs: update ${paths[0]}`
    : `docs: update ${paths.length} markdown files`)).slice(0, 160);
  if (scope) {
    // Explicit pathspecs keep unrelated staged changes out of this commit.
    await runGit(repository.root, ['--literal-pathspecs', 'add', '--intent-to-add', '--', ...paths]);
    await runGit(repository.root, ['--literal-pathspecs', 'commit', '--only', '-m', commitMessage, '--', ...paths]);
  } else {
    await runGit(repository.root, ['add', '-A', '--', ...paths]);
    await runGit(repository.root, ['commit', '-m', commitMessage, '--', ...paths]);
  }
  return inspectRepository(repository.root);
}

export async function pushLocalGitRepository(id: string) {
  const { repository } = await resolveStoredRepository(id);
  if (!repository.isGitRepository)
    throw new Error('当前文件夹不是 Git 仓库，无法推送');
  if (!repository.remoteName)
    throw new Error('当前本地仓库没有配置远程地址，无法推送');
  if (repository.branch === 'HEAD')
    throw new Error('当前处于 detached HEAD，无法直接推送');
  try {
    await runGit(
      repository.root,
      repository.upstream
        ? ['push', repository.remoteName, repository.branch]
        : ['push', '--set-upstream', repository.remoteName, repository.branch],
      true,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/non-fast-forward|rejected|fetch first/i.test(message))
      throw new Error('远程分支包含本地没有的提交，请先拉取并解决冲突后再推送');
    if (/authentication|permission denied|could not read username|terminal prompts disabled/i.test(message))
      throw new Error('Git 凭据不可用，请先在系统 Git 凭据管理器或 SSH Agent 中完成登录');
    throw new Error(`推送失败：${message}`);
  }
  return inspectRepository(repository.root);
}
