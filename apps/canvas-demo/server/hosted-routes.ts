import { createRoomDetectionGateway } from './room-detection-gateway';
import { createDesignAssistantGateway } from './design-assistant-gateway';
import { createDocumentAiGateway } from './document-ai-gateway';
import type { AiGatewayConfig } from './ai-gateway';

// Register the standalone handlers into a private table, never directly onto the public server.
// The production host authenticates, limits and bills requests before dispatching here.
export function canvasAnalysisRoutes(config: AiGatewayConfig) {
    const routes = new Map();
    const server = { middlewares: { use(path: string, handler: Function) { routes.set(path.slice('/api'.length), handler); } } };
    for (const plugin of [createRoomDetectionGateway(config, { ...config, timeoutMs: 300000 }), createDocumentAiGateway(config), createDesignAssistantGateway(config)]) {
        const install = plugin.configureServer;
        if (typeof install === 'function') Reflect.apply(install, plugin, [server]);
    }
    return routes;
}
