import { defineConfig } from 'vite'

/** Agent MCP (mcp/): paczka dla Node. Zależności z node_modules zostają zewnętrzne. */
export default defineConfig({
  build: {
    ssr: true,
    copyPublicDir: false,
    outDir: 'mcp/dist',
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: {
      input: { server: 'mcp/server.ts', login: 'mcp/login.ts' },
      output: { format: 'es', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
    },
  },
})
