import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
	worker: {
		name: "excali-draw",
		compatibilityDate: "2026-12-01",
		entrypoint: "worker/index.ts",
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/ws/*", "/api/*"],
		},
		env: {
			DB: bindings.d1({ name: "excali-draw-db" }),
		},
		exports: {
			Room: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
