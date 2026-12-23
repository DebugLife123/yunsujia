// The embedded build shares only the signed-in account's workspace on this origin.
export const hosted = import.meta.env?.MODE === 'hosted';
function account() {
    if (!hosted) return undefined;
    const session = JSON.parse(sessionStorage.getItem('decoration-auth-session') || 'null');
    if (!session?.accessToken || !session.user?.id || session.user.accountType !== 'personal') throw new Error('请先登录个人账号后打开画布。');
    return session as { accessToken: string; user: { id: string } };
}
const userId = account()?.user.id;
export const databaseName = hosted ? `ysj-canvas:${userId}` : 'infinite-canvas-demo';
export const workspaceKey = `jianyizhuang-canvas-projects:${userId}`;
export function canvasHeaders(): Record<string,string> {
    if (!hosted) return {};
    const current = account();
    if (current?.user.id !== userId) throw new Error('账户已切换，请重新打开画布。');
    return { Authorization: `Bearer ${current!.accessToken}` };
}
export function canvasFetch(path: string, init?: RequestInit) {
    if (!hosted) return fetch(path, init);
    if (!path.startsWith('/api/')) throw new Error('无效的画布接口');
    const headers = new Headers(init?.headers); headers.set('Authorization', canvasHeaders().Authorization);
    return fetch('/api/canvas-workbench/' + path.slice(5), { ...init, headers, redirect: 'error' });
}
