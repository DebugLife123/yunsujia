import { Component, StrictMode, useEffect, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App, ConfigProvider } from "antd";
import zhCN from "antd/es/locale/zh_CN";
import CanvasMockWorkbench from "./workbench";
import { getAntThemeConfig } from "@infinite-canvas/core/theme";
import { useThemeStore } from "@infinite-canvas/core/theme-store";
import { configureAssetStorePersistence } from "@infinite-canvas/core/asset-store-persistence";
import { configureCanvasStorePersistence } from "@infinite-canvas/core/canvas-store-persistence";
import { configurePluginStorePersistence } from "@infinite-canvas/core/plugin-store-persistence";
import { configureProviderMediaPersistence } from "@infinite-canvas/core/provider-media-persistence";
import "@infinite-canvas/core/i18n";
import "antd/dist/reset.css";
import "./styles.css";
import { mockAssetStorePersistence } from "./asset-store-persistence";
import { mockCanvasStorePersistence, mockPluginStorePersistence } from "./store-persistence";

const queryClient = new QueryClient();
configureAssetStorePersistence(mockAssetStorePersistence);
configureCanvasStorePersistence(mockCanvasStorePersistence);
configurePluginStorePersistence(mockPluginStorePersistence);
configureProviderMediaPersistence({
    async readImage(image) { if (image.dataUrl) return image.dataUrl; throw new Error(`Mock 图片不存在：${image.name}`); },
    async readMedia(reference) { if (reference.url?.startsWith("data:")) return (await fetch(reference.url)).blob(); return null; },
    async resolveMedia(_storageKey, fallback) { return fallback || null; },
    async uploadMedia(input, prefix = "media") { const blob = typeof input === "string" ? await (await fetch(input)).blob() : input; return { url: URL.createObjectURL(blob), storageKey: `${prefix}:mock`, bytes: blob.size, mimeType: blob.type || "application/octet-stream" }; },
});

class CanvasDemoErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
    state: { error?: Error } = {};

    static getDerivedStateFromError(error: Error) {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        console.error("Canvas demo render failed", error, info.componentStack);
    }

    render() {
        if (!this.state.error) return this.props.children;
        return <main style={{ minHeight: "100dvh", padding: 32, fontFamily: "sans-serif", color: "#292524", background: "#f4f2ed" }}><h1 style={{ fontSize: 20, margin: 0 }}>画布加载失败</h1><p style={{ marginTop: 12 }}>请刷新页面；如果仍然失败，请把下面的错误信息发给开发人员。</p><pre style={{ marginTop: 16, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{this.state.error.stack || this.state.error.message}</pre></main>;
    }
}

function DemoApp() {
    const theme = useThemeStore((state) => state.theme);
    useEffect(() => {
        document.documentElement.classList.toggle("dark", theme === "dark");
        document.documentElement.style.colorScheme = theme;
    }, [theme]);

    return (
        <ConfigProvider locale={zhCN} theme={getAntThemeConfig(theme === "dark")}>
            <App>
                <QueryClientProvider client={queryClient}>
                    <CanvasMockWorkbench />
                </QueryClientProvider>
            </App>
        </ConfigProvider>
    );
}

createRoot(document.getElementById("root")!).render(<StrictMode><CanvasDemoErrorBoundary><DemoApp /></CanvasDemoErrorBoundary></StrictMode>);
