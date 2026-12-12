export interface PlatformPage {
  workspace: 'home' | 'forum' | 'im';
  boardId: string | null;
  postId: string | null;
  groupId: string | null;
  forumView: 'topics' | 'categories';
}

function decodePathSegment(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function readPlatformPage(pathname: string, historyState?: unknown): PlatformPage {
  const [, section, rawId] = pathname.split('/');
  const id = decodePathSegment(rawId);
  const sourceBoard = section === 't' && historyState && typeof historyState === 'object' &&
    'sourceBoardId' in historyState && typeof historyState.sourceBoardId === 'string'
    ? historyState.sourceBoardId : null;
  return {
    workspace: pathname === '/' ? 'home' : section === 'chat' ? 'im' : 'forum',
    boardId: section === 'c' ? id : sourceBoard,
    postId: section === 't' && id ? id : null,
    groupId: section === 'chat' && id ? id : null,
    forumView: section === 'categories' ? 'categories' : 'topics',
  };
}
