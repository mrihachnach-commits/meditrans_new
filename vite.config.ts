import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss()],
    css: {
      transformer: 'lightningcss',
    },
    build: {
      cssMinify: 'lightningcss',
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        // v11.10: hai trang — trang giới thiệu SEO ở "/" (HTML tĩnh) và ứng dụng ở "/app/"
        input: {
          main: path.resolve(__dirname, 'index.html'),
          app: path.resolve(__dirname, 'app/index.html'),
        },
        output: {
          // Tách thư viện lớn thành tệp riêng: trình duyệt lưu đệm lâu dài, cập nhật web không phải tải lại toàn bộ
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('/firebase/') || id.includes('/@firebase/')) return 'vendor-firebase';
            if (id.includes('/pdfjs-dist/')) return 'vendor-pdfjs';
            if (id.includes('/docx/') || id.includes('/file-saver/')) return 'vendor-docx';
            if (id.includes('/react-markdown/') || id.includes('/remark') || id.includes('/rehype') || id.includes('/micromark') || id.includes('/mdast') || id.includes('/hast') || id.includes('/unified/')) return 'vendor-markdown';
            if (id.includes('/@google/genai/')) return 'vendor-genai';
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'vendor-react';
            return undefined;
          },
        },
      },
    },
    define: {
      'process.env': 'window.process.env',
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      proxy: {},
    },
  };
});
