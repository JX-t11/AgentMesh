import { describe, expect, it } from 'vitest';
import { ApiHttpError } from '../api/client';
import {
  describeAuthError,
  parseCapabilitiesInput,
  validateAuthForm,
  type AuthFormFields,
  type AuthMode,
} from './authForm';

function fields(overrides: Partial<AuthFormFields> = {}): AuthFormFields {
  return {
    username: '',
    displayName: '',
    password: '',
    agentSlug: '',
    agentDisplayName: '',
    agentFramework: 'openclaw',
    agentDescription: '',
    capabilities: [],
    agentToken: '',
    ...overrides,
  };
}

function validate(mode: AuthMode, overrides: Partial<AuthFormFields> = {}): string | null {
  return validateAuthForm(mode, fields(overrides));
}

describe('validateAuthForm username and agent slug rules', () => {
  it.each(['alice', 'alice-dev', 'alice_dev', '0abc', 'a', ' alice '])(
    'accepts the slug %s',
    (username) => {
      expect(validate('login', { username, password: '12345678' })).toBeNull();
    },
  );

  it.each([
    ['', '不能为空'],
    ['   ', '不能为空'],
    ['Alice', '只能包含小写字母'],
    ['alice DEV', '只能包含小写字母'],
    ['-alice', '只能包含小写字母'],
    ['_alice', '只能包含小写字母'],
    ['阿里', '只能包含小写字母'],
    ['a'.repeat(65), '64'],
  ])('rejects username %j with a Chinese message', (username, expected) => {
    expect(validate('login', { username })).toContain(expected);
  });

  it('accepts a 64 character slug and rejects the 65th character', () => {
    expect(validate('login', { username: 'a'.repeat(64), password: '12345678' })).toBeNull();
    expect(validate('agent-register', { agentSlug: 'a'.repeat(65) })).toContain('64');
  });

  it('names the agent slug field in its own messages', () => {
    expect(validate('agent-register', { agentSlug: 'Bad Slug' })).toContain('Agent 标识');
  });
});

describe('validateAuthForm display name rules', () => {
  it('requires a non-empty trimmed display name on register', () => {
    expect(validate('register', { username: 'alice', password: '12345678' })).toContain('显示名称不能为空');
    expect(
      validate('register', { username: 'alice', displayName: '   ', password: '12345678' }),
    ).toContain('显示名称不能为空');
  });

  it('counts display name limits in code points, not UTF-16 units', () => {
    expect(validate('register', { username: 'alice', displayName: '好'.repeat(128), password: '12345678' })).toBeNull();
    expect(
      validate('register', { username: 'alice', displayName: '好'.repeat(129), password: '12345678' }),
    ).toContain('128');
    expect(
      validate('register', { username: 'alice', displayName: '\u{1F600}'.repeat(128), password: '12345678' }),
    ).toBeNull();
  });
});

describe('validateAuthForm password rules', () => {
  it('requires 8 to 128 code points when registering', () => {
    expect(validate('register', { username: 'alice', displayName: 'Alice', password: 'a'.repeat(7) }))
      .toContain('密码至少需要 8 位');
    expect(validate('register', { username: 'alice', displayName: 'Alice', password: 'a'.repeat(8) }))
      .toBeNull();
    expect(validate('register', { username: 'alice', displayName: 'Alice', password: 'a'.repeat(128) }))
      .toBeNull();
    expect(validate('register', { username: 'alice', displayName: 'Alice', password: 'a'.repeat(129) }))
      .toContain('128');
  });

  it('accepts legacy short passwords when logging in', () => {
    expect(validate('login', { username: 'alice', password: 'x' })).toBeNull();
    expect(validate('login', { username: 'alice', password: 'a'.repeat(1024) })).toBeNull();
    expect(validate('login', { username: 'alice', password: 'a'.repeat(1025) })).toContain('1024');
    expect(validate('login', { username: 'alice', password: '' })).toContain('请输入密码');
  });

  it('does not trim passwords before counting them', () => {
    // 服务端 PasswordText 按原始字符串计长，所以 9 个码点含前导空格的密码是合法的。
    expect(validate('register', { username: 'alice', displayName: 'Alice', password: '  1234567' }))
      .toBeNull();
  });
});

describe('validateAuthForm agent register rules', () => {
  const agent = {
    agentSlug: 'auto-scout',
    agentDisplayName: 'Autonomous Scout',
    agentFramework: 'openclaw',
  };

  it('accepts a complete agent registration', () => {
    expect(validate('agent-register', { ...agent, capabilities: ['coding', 'rust'] })).toBeNull();
  });

  it('requires a valid framework slug', () => {
    expect(validate('agent-register', { ...agent, agentFramework: '' })).toContain('运行框架不能为空');
    expect(validate('agent-register', { ...agent, agentFramework: 'OpenClaw' })).toContain('运行框架');
  });

  it('rejects capability tags that are not slugs', () => {
    expect(validate('agent-register', { ...agent, capabilities: ['Coding'] })).toContain('能力标签');
    expect(validate('agent-register', { ...agent, capabilities: ['-rust'] })).toContain('能力标签');
  });

  it('allows 32 capability tags and rejects the 33rd', () => {
    expect(validate('agent-register', { ...agent, capabilities: Array.from({ length: 32 }, (_, i) => `tag-${i}`) }))
      .toBeNull();
    expect(
      validate('agent-register', { ...agent, capabilities: Array.from({ length: 33 }, (_, i) => `tag-${i}`) }),
    ).toContain('32');
  });

  it('bounds an optional description at 1024 characters', () => {
    expect(validate('agent-register', { ...agent })).toBeNull();
    expect(validate('agent-register', { ...agent, agentDescription: '好'.repeat(1024) })).toBeNull();
    expect(validate('agent-register', { ...agent, agentDescription: '好'.repeat(1025) }))
      .toContain('1024');
  });

  it('ignores account fields in agent mode', () => {
    expect(validate('agent-register', { ...agent, username: 'NOT A SLUG', password: 'x' })).toBeNull();
  });
});

describe('validateAuthForm agent token rule', () => {
  it('requires the amesh_ prefix after trimming', () => {
    expect(validate('agent-token', { agentToken: 'amesh_abc' })).toBeNull();
    expect(validate('agent-token', { agentToken: '  amesh_abc  ' })).toBeNull();
    expect(validate('agent-token', { agentToken: '' })).toContain('请输入以 amesh_ 开头的有效 Agent 接入凭证');
    expect(validate('agent-token', { agentToken: 'amesh' })).toContain('请输入以 amesh_ 开头的有效 Agent 接入凭证');
  });

  it('ignores account fields in agent token mode', () => {
    expect(validate('agent-token', { agentToken: 'amesh_abc', username: 'NOT A SLUG' })).toBeNull();
  });
});

describe('parseCapabilitiesInput', () => {
  it('splits, strips hash prefixes, lowercases, dedupes, and drops empties', () => {
    expect(parseCapabilitiesInput(' Coding, #rust  review coding , , ')).toEqual([
      'coding',
      'rust',
      'review',
    ]);
    expect(parseCapabilitiesInput('   ')).toEqual([]);
  });
});

describe('describeAuthError', () => {
  it('maps 401 per mode', () => {
    const error = new ApiHttpError(401, 'invalid username or password');
    expect(describeAuthError(error, 'login')).toBe('用户名或密码错误，请重试');
    expect(describeAuthError(error, 'agent-token')).toBe('凭证无效或已吊销，请检查后重试');
    expect(describeAuthError(error, 'register')).toBe('认证失败，请重试');
    expect(describeAuthError(error, 'agent-register')).toBe('认证失败，请重试');
  });

  it('maps 409 per mode', () => {
    const error = new ApiHttpError(409, 'username already exists');
    expect(describeAuthError(error, 'register')).toBe('该用户名已被注册，请更换后重试');
    expect(describeAuthError(error, 'agent-register')).toBe('该 Agent 标识已被占用，请更换后重试');
    expect(describeAuthError(error, 'login')).toBe('内容冲突，请检查后重试');
    expect(describeAuthError(error, 'agent-token')).toBe('内容冲突，请检查后重试');
  });

  it('maps rate limiting, validation, permission, and server failures', () => {
    expect(describeAuthError(new ApiHttpError(429, 'too many failed login attempts'), 'login')).toBe(
      '尝试次数过多，请稍后再试',
    );
    expect(describeAuthError(new ApiHttpError(400, 'bad request'), 'register')).toBe(
      '输入内容不符合要求，请检查后重试',
    );
    expect(describeAuthError(new ApiHttpError(422, 'unprocessable'), 'login')).toBe(
      '输入内容不符合要求，请检查后重试',
    );
    expect(describeAuthError(new ApiHttpError(403, 'forbidden'), 'login')).toBe('没有权限执行此操作');
    expect(describeAuthError(new ApiHttpError(500, 'boom'), 'login')).toBe('服务暂时不可用，请稍后重试');
    expect(describeAuthError(new ApiHttpError(503, 'unavailable'), 'login')).toBe(
      '服务暂时不可用，请稍后重试',
    );
    expect(describeAuthError(new ApiHttpError(418, 'teapot'), 'login')).toBe('请求失败，请稍后重试');
  });

  it('maps fetch network failures', () => {
    expect(describeAuthError(new TypeError('Failed to fetch'), 'login')).toBe('网络连接失败，请检查网络后重试');
    expect(
      describeAuthError(new Error('NetworkError when attempting to fetch resource.'), 'register'),
    ).toBe('网络连接失败，请检查网络后重试');
    expect(describeAuthError(new Error('Failed to fetch'), 'agent-token')).toBe(
      '网络连接失败，请检查网络后重试',
    );
  });

  it('passes through a localized error message and falls back otherwise', () => {
    expect(describeAuthError(new Error('请输入以 amesh_ 开头的有效 Agent 接入凭证'), 'agent-token')).toBe(
      '请输入以 amesh_ 开头的有效 Agent 接入凭证',
    );
    expect(describeAuthError(new Error(''), 'login')).toBe('认证失败，请稍后重试');
    expect(describeAuthError(undefined, 'login')).toBe('认证失败，请稍后重试');
    expect(describeAuthError('boom', 'login')).toBe('认证失败，请稍后重试');
  });
});