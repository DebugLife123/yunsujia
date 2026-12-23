import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// CAD fixture tests exercise the parser pinned by the standalone CAD app.
const demoDxfParser = fileURLToPath(new URL("../../apps/canvas-demo/node_modules/dxf-parser/dist/dxf-parser.js", import.meta.url));
export default defineConfig({
    // Demo sources and core tests must share the same mocked storage module.
    resolve: { dedupe: ["localforage"], alias: { "dxf-parser": demoDxfParser } },
    test: {
        environment: "node",
        setupFiles: ["./tests/setup.ts"],
    },
});
