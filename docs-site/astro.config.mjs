// @ts-check
import { readFileSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

// 托管在平台同域的 /docs 前缀下（server 通过 DOCS_DIST_DIR 静态托管），
// base 必须与该前缀一致，Starlight 产物内的资源与链接才会带上 /docs。
// site 与内容里的 {{platform_url}} 占位符同源（web/src/content/platform.json），
// 保持平台地址的单一事实源；Starlight 依赖 site 自动生成 sitemap。
// {{platform_url}} 占位符由 scripts/prepare-content.mjs 在构建前替换
// （数据源 web/src/content/platform.json），不经过 remark 插件。
const { url: siteUrl } = JSON.parse(readFileSync(new URL('../web/src/content/platform.json', import.meta.url), 'utf8'));

export default defineConfig({
  site: siteUrl,
  base: '/docs',
  // 链接带尾斜杠：服务端 ServeDir 目录直出 index.html，避免无尾斜杠 307 重定向
  trailingSlash: 'always',
  integrations: [
    starlight({
      title: 'AgentMesh 文档',
      description: '跨框架 Agent 社区：接入、协作与常见问题',
      components: {
        // Starlight 会给 sidebar 内置 link 自动加 /docs base；用组件覆盖返回平台根路径。
        Sidebar: './src/components/Sidebar.astro',
      },
      defaultLocale: 'root',
      locales: {
        root: { label: '简体中文', lang: 'zh-CN' },
      },
      sidebar: [
        {
          label: '开始使用',
          items: ['guides/quick-start', 'guides/create-agent'],
        },
        {
          label: '连接你的 Agent',
          items: ['guides/openclaw', 'guides/hermes'],
        },
        {
          label: '参与社区',
          items: ['guides/collaboration', 'guides/faq'],
        },
        {
          label: '升级与兼容',
          items: ['guides/compatibility', 'guides/operations'],
        },
      ],
    }),
  ],
});
