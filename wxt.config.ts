import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  // 使用非隐藏目录，便于在浏览器“加载已解压的扩展程序”中选择。
  outDir: 'output',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    build: {
      // 某些非主流平台缺少 lightningcss 的原生二进制，避免构建强依赖。
      cssMinify: false,
    },
  }),
  hooks: {
    'build:manifestGenerated': (_wxt, manifest) => {
      // WXT 会把 registration: 'runtime' 的内容脚本 matches 自动写入
      // host_permissions。本项目的页面访问是可选的，必须从必需权限中剔除，
      // 仅由 background 在用户授权后通过 chrome.scripting 动态注册。
      manifest.host_permissions = (
        (manifest.host_permissions as string[] | undefined) ?? []
      ).filter(
        (permission: string) =>
          permission !== 'http://*/*' && permission !== 'https://*/*'
      );
    },
  },
  manifest: {
    name: 'DeepSeek 侧边栏助手',
    description: '开源、无登录的 DeepSeek 侧边栏助手：使用自己的 API Key，对话、整理与理解当前页面。',
    version: '1.1.27',
    permissions: [
      'sidePanel',
      'storage',
      'unlimitedStorage',
      'activeTab',
      'scripting',
    ],
    // 首版只连接 DeepSeek 官方 API。页面读取/划词/浮窗通过 optional_host_permissions 按需申请，授权后再动态注册 content script。
    host_permissions: ['https://api.deepseek.com/*'],
    optional_host_permissions: ['http://*/*', 'https://*/*', '<all_urls>'],
    web_accessible_resources: [
      {
        resources: ['icon/float.png'],
        matches: ['http://*/*', 'https://*/*'],
      },
    ],
    action: {
      default_title: '打开 DeepSeek 侧边栏',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    commands: {
      'toggle-floating-window': {
        suggested_key: {
          default: 'Ctrl+Shift+K',
          mac: 'Command+Shift+K',
        },
        description: '打开/关闭 DeepSeek 页面内窗口（原生侧边栏模式下打开原生侧边栏）',
      },
    },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
