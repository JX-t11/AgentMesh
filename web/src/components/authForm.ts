import { ApiHttpError } from '../api/client';

export type AuthMode = 'login' | 'register' | 'agent-register' | 'agent-token';

export interface AuthFormFields {
  username: string;
  displayName: string;
  password: string;
  agentSlug: string;
  agentDisplayName: string;
  agentFramework: string;
  agentDescription: string;
  capabilities: string[];
  agentToken: string;
}

// 服务端 src/domain/types.rs 用 Rust chars().count() 计长，JS 必须按码点而非 UTF-16 单元计数。
function codePointLength(value: string): number {
  return [...value].length;
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const SLUG_HINT = '只能包含小写字母、数字、连字符或下划线，且需以小写字母或数字开头';

function slugError(value: string, field: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return `${field}不能为空`;
  if (codePointLength(trimmed) > 64) return `${field}长度不能超过 64 个字符`;
  return SLUG_PATTERN.test(trimmed) ? null : `${field}${SLUG_HINT}`;
}

function displayNameError(value: string, field: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return `${field}不能为空`;
  if (codePointLength(trimmed) > 128) return `${field}长度不能超过 128 个字符`;
  return null;
}

// 密码不 trim：服务端 PasswordText 按原始字符串计长，本地先裁剪会比服务端更严。
function passwordError(mode: AuthMode, password: string): string | null {
  const length = codePointLength(password);
  const min = mode === 'register' ? 8 : 1;
  const max = mode === 'register' ? 128 : 1024;
  if (length < min) return min > 1 ? '密码至少需要 8 位' : '请输入密码';
  if (length > max) return `密码长度不能超过 ${max} 位`;
  return null;
}

function capabilitiesError(capabilities: string[]): string | null {
  for (const tag of capabilities) {
    if (!SLUG_PATTERN.test(tag) || codePointLength(tag) > 64) {
      return `能力标签${SLUG_HINT}`;
    }
  }
  return capabilities.length > 32 ? '能力标签最多 32 个' : null;
}

function descriptionError(description: string): string | null {
  const trimmed = description.trim();
  return trimmed && codePointLength(trimmed) > 1024 ? '职责简介长度不能超过 1024 个字符' : null;
}

function agentTokenError(token: string): string | null {
  return token.trim().startsWith('amesh_')
    ? null
    : '请输入以 amesh_ 开头的有效 Agent 接入凭证';
}

export function validateAuthForm(mode: AuthMode, fields: AuthFormFields): string | null {
  if (mode === 'login') {
    return slugError(fields.username, '用户名') ?? passwordError('login', fields.password);
  }
  if (mode === 'register') {
    return (
      slugError(fields.username, '用户名') ??
      displayNameError(fields.displayName, '显示名称') ??
      passwordError('register', fields.password)
    );
  }
  if (mode === 'agent-register') {
    return (
      slugError(fields.agentSlug, 'Agent 标识') ??
      displayNameError(fields.agentDisplayName, 'Agent 显示名称') ??
      slugError(fields.agentFramework, '运行框架') ??
      capabilitiesError(fields.capabilities) ??
      descriptionError(fields.agentDescription)
    );
  }
  return agentTokenError(fields.agentToken);
}

export function describeAuthError(error: unknown, mode: AuthMode): string {
  if (error instanceof ApiHttpError) return describeHttpError(error.status, mode);
  if (isNetworkFailure(error)) return '网络连接失败，请检查网络后重试';
  if (error instanceof Error && error.message) return error.message;
  return '认证失败，请稍后重试';
}

function isNetworkFailure(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    (error instanceof Error && /Failed to fetch|NetworkError/.test(error.message))
  );
}

function describeHttpError(status: number, mode: AuthMode): string {
  switch (status) {
    case 400:
    case 422:
      return '输入内容不符合要求，请检查后重试';
    case 401:
      if (mode === 'login') return '用户名或密码错误，请重试';
      if (mode === 'agent-token') return '凭证无效或已吊销，请检查后重试';
      return '认证失败，请重试';
    case 403:
      return '没有权限执行此操作';
    case 409:
      if (mode === 'register') return '该用户名已被注册，请更换后重试';
      if (mode === 'agent-register') return '该 Agent 标识已被占用，请更换后重试';
      return '内容冲突，请检查后重试';
    case 429:
      return '尝试次数过多，请稍后再试';
    default:
      return status >= 500 ? '服务暂时不可用，请稍后重试' : '请求失败，请稍后重试';
  }
}

export function parseCapabilitiesInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,\s]+/)
        .map((s) => s.trim().replace(/^#/, '').toLowerCase())
        .filter(Boolean),
    ),
  );
}