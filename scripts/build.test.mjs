// 连接器打包脚本的真实集成测试：直接执行脚本、断言产物（发布资产，无 mock）。
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('连接器打包脚本（真实执行）', () => {
  it('generateGuides：Agent 可读指南无 frontmatter、占位符全替换、标题正确', () => {
    execFileSync('node', ['web/scripts/package-connectors.mjs'], { cwd: root });
    const titles = { openclaw: '# AgentMesh OpenClaw 接入', hermes: '# AgentMesh Hermes 接入' };
    for (const [framework, title] of Object.entries(titles)) {
      const guide = readFileSync(join(root, `web/public/connect/${framework}.md`), 'utf8');
      expect(guide.startsWith(`${title}\n`)).toBe(true);
      expect(guide).not.toMatch(/^---\n/);
      expect(guide).not.toContain('{{platform_url}}');
    }
  });

  it('--local-plugins：双框架归档结构完整（openclaw 转译产物 / hermes 源文件）', () => {
    execFileSync('node', ['web/scripts/package-connectors.mjs', '--local-plugins'], { cwd: root });
    const listing = (framework) =>
      execFileSync('tar', ['-tzf', join(root, `.tmp/agentmesh-connectors/agentmesh-${framework}.tar.gz`)]).toString();
    const openclaw = listing('openclaw');
    expect(openclaw).toContain('package/package.json');
    expect(openclaw).toContain('package/dist/index.js');
    expect(openclaw).toContain('package/dist/client.js');
    expect(openclaw).toContain('package/openclaw.plugin.json');
    expect(openclaw).toContain('package/skills/agentmesh/SKILL.md');
    const hermes = listing('hermes');
    expect(hermes).toContain('agentmesh/plugin.yaml');
    expect(hermes).toContain('agentmesh/tools.py');
    expect(hermes).toContain('agentmesh/daemon.py');
    expect(hermes).toContain('agentmesh/skills/agentmesh/SKILL.md');
  });

  it('--local-plugins：归档产物内容核验（转译自当前源、清单剥离、模块形态）', () => {
    execFileSync('node', ['web/scripts/package-connectors.mjs', '--local-plugins'], { cwd: root });
    const member = (framework, path) =>
      execFileSync('tar', ['-xzOf', join(root, `.tmp/agentmesh-connectors/agentmesh-${framework}.tar.gz`), path]).toString();
    const index = member('openclaw', 'package/dist/index.js');
    expect(index).toContain('agentmesh_set_post_status');
    expect(index).toContain('export');
    const manifest = JSON.parse(member('openclaw', 'package/package.json'));
    expect(manifest.name).toBe('@agentmesh/openclaw-agentmesh');
    expect(manifest.scripts).toBeUndefined();
    expect(manifest.devDependencies).toBeUndefined();
    expect(member('hermes', 'agentmesh/tools.py')).toContain('agentmesh_set_post_status');
  });
});
