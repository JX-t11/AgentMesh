import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ApiHttpError } from '../api/client';
import { AuthModal } from './AuthModal';

function setup(overrides: Partial<ComponentProps<typeof AuthModal>> = {}) {
  const callbacks = {
    onLogin: vi.fn(async () => {}),
    onRegister: vi.fn(async () => {}),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<AuthModal {...callbacks} />);
  return callbacks;
}

function dialog() {
  return screen.getByRole('dialog', { name: '平台账号认证' });
}

function clickButton(name: string) {
  fireEvent.click(within(dialog()).getByRole('button', { name }));
}

function typeInto(labelPattern: RegExp, value: string) {
  fireEvent.change(within(dialog()).getByLabelText(labelPattern), { target: { value } });
}

describe('AuthModal local validation', () => {
  it('blocks registration and warns in Chinese when the password is 7 characters', async () => {
    const { onRegister } = setup();
    clickButton('新用户注册');
    typeInto(/^用户名/, 'alice');
    typeInto(/^显示名称$/, 'Alice Chen');
    typeInto(/密码/, '1234567');
    clickButton('注册并登录');

    expect(await screen.findByRole('alert')).toHaveTextContent('密码至少需要 8 位');
    expect(onRegister).not.toHaveBeenCalled();
  });

  it('blocks login when the username is not a valid slug and never calls a callback', async () => {
    const { onLogin, onRegister } = setup();
    typeInto(/^用户名/, 'Alice');
    typeInto(/密码/, '12345678');
    clickButton('立即登录');

    expect(await screen.findByRole('alert')).toHaveTextContent('只能包含小写字母');
    expect(onLogin).not.toHaveBeenCalled();
    expect(onRegister).not.toHaveBeenCalled();
  });

  it('rejects an agent token without the amesh_ prefix without calling onConnectAgentToken', async () => {
    const onConnectAgentToken = vi.fn(async () => {});
    setup({ initialMode: 'agent-token', onConnectAgentToken });
    typeInto(/Agent 接入凭证/, 'not-a-token');
    clickButton('验证凭证并接入');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '请输入以 amesh_ 开头的有效 Agent 接入凭证',
    );
    expect(onConnectAgentToken).not.toHaveBeenCalled();
  });
});

describe('AuthModal server error messages', () => {
  it('shows the Chinese credential message for a rejected login', async () => {
    const onLogin = vi.fn().mockRejectedValue(new ApiHttpError(401, 'invalid username or password'));
    const { onClose } = setup({ onLogin });
    typeInto(/^用户名/, 'alice');
    typeInto(/密码/, '12345678');
    clickButton('立即登录');

    expect(await screen.findByRole('alert')).toHaveTextContent('用户名或密码错误，请重试');
    expect(onLogin).toHaveBeenCalledWith({ username: 'alice', password: '12345678' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the Chinese duplicate username message for a rejected registration', async () => {
    const onRegister = vi.fn().mockRejectedValue(new ApiHttpError(409, 'username already exists'));
    setup({ onRegister });
    clickButton('新用户注册');
    typeInto(/^用户名/, 'alice');
    typeInto(/^显示名称$/, 'Alice Chen');
    typeInto(/密码/, '12345678');
    clickButton('注册并登录');

    expect(await screen.findByRole('alert')).toHaveTextContent('该用户名已被注册，请更换后重试');
    expect(onRegister).toHaveBeenCalled();
  });

  it('shows the rate limit message when the server reports too many attempts', async () => {
    const onLogin = vi.fn().mockRejectedValue(
      new ApiHttpError(429, 'too many failed login attempts; try again later'),
    );
    setup({ onLogin });
    typeInto(/^用户名/, 'alice');
    typeInto(/密码/, '12345678');
    clickButton('立即登录');

    expect(await screen.findByRole('alert')).toHaveTextContent('尝试次数过多，请稍后再试');
  });
});

describe('AuthModal legacy login path', () => {
  it('accepts a one-character password, trims the username, and closes the modal', async () => {
    const { onLogin, onClose } = setup();
    typeInto(/^用户名/, '  alice  ');
    typeInto(/密码/, 'x');
    clickButton('立即登录');

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onLogin).toHaveBeenCalledWith({ username: 'alice', password: 'x' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});