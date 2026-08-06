import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        upload: resolve(__dirname, 'upload.html'),
        attendees: resolve(__dirname, 'attendees.html'),
        login: resolve(__dirname, 'login.html'),
        pass: resolve(__dirname, 'pass.html'),
        staff: resolve(__dirname, 'staff.html')
      }
    }
  }
});
