import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: ({ command }) => ({
    name: 'IntelliFill — FormPilot',
    description: 'Private, local-first intelligent form autofill.',
    minimum_chrome_version: '120',
    permissions: ['activeTab', 'scripting', 'storage', 'alarms', 'sidePanel', 'offscreen'],
    host_permissions: ['https://*/*', 'http://*/*'],
    content_scripts: [{ matches: ['https://*/*', 'http://*/*'], js: ['form-agent.js'], run_at: 'document_idle', all_frames: true }],
    content_security_policy: {
      extension_pages: `script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; connect-src 'self'${command === 'serve' ? ' http://localhost:* ws://localhost:*' : ''}; frame-src 'self';`,
    },
    commands: {
      scan: { suggested_key: { default: 'Alt+Shift+F' }, description: 'Scan current form' },
      review: { suggested_key: { default: 'Alt+Shift+A' }, description: 'Review autofill' },
      vault: { suggested_key: { default: 'Alt+Shift+V' }, description: 'Open vault' },
    },
  }),
  vite: () => ({ plugins: [tailwindcss()] }),
});
