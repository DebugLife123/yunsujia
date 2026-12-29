# 代理端上线准备

当前分支已经完成本地编译、数据库迁移和浏览器冒烟验证，但生产部署尚未执行。本文记录生产上线前的检查项和推荐步骤，避免直接覆盖线上服务。

## 生产拓扑

```text
用户端      www.yunsujiahome.com       → web 容器 4275
管理端      admin.yunsujiahome.com     → admin web 容器 4276
代理端      reseller.yunsujiahome.com  → reseller web 容器 4277
```

三个前端共用现有 backend 和 PostgreSQL，通过 `/api` 代理访问。

## 发布前必须完成

1. 备份生产 PostgreSQL：

```bash
docker exec yunsujia-next-postgres-1 pg_dump -U decoration -Fc decoration > /opt/yunsujia-next/backup-$(date +%Y%m%d%H%M%S).dump
```

2. 备份生产配置和镜像标签：

```bash
cp -p /opt/yunsujia-next/.env /opt/yunsujia-next/.env.bak-reseller-rollout
```

3. 确认线上当前版本和迁移版本：

```bash
docker ps --filter 'name=yunsujia-next' --format '{{.Names}} | {{.Status}} | {{.Image}}'
```

4. 在副本数据库重复执行：

```text
V1–V184 基线
→ V185–V222 新增迁移
```

并执行现有用户、支付、AI、设计师、材料库和预算接口回归。

## 生产构建

后端：

```bash
docker compose --project-directory /opt/yunsujia-next -p yunsujia-next \
  --env-file /opt/yunsujia-next/.env \
  -f /opt/yunsujia-next/compose.cloud.yaml build backend
```

代理前端：

```bash
docker build -f /opt/yunsujia-next/app/Dockerfile.reseller \
  -t yunsujia-next-web-reseller:<git-sha> /opt/yunsujia-next/app
```

如果生产沿用统一 cloud Dockerfile，需要增加 `APP_SURFACE=reseller` 构建参数，确保输出目录为：

```text
/app/dist/reseller
```

代理容器内部端口保持：

```text
4173
```

宿主机只监听：

```text
127.0.0.1:4277
```

## 生产 compose 服务（示例）

```yaml
reseller-decoration:
  image: yunsujia-next-web-reseller:${RESELLER_IMAGE_TAG}
  ports:
    - "127.0.0.1:4277:4173"
  environment:
    BACKEND_URL: http://backend:8080
    CREDIT_GATEWAY_SECRET: ${CREDIT_GATEWAY_SECRET}
    VITE_USER_ORIGIN: https://www.yunsujiahome.com
  depends_on:
    backend:
      condition: service_healthy
  restart: unless-stopped
  healthcheck:
    test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:4173/').then((r) => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1))"]
    interval: 30s
    timeout: 5s
    retries: 3
    start_period: 10s
```

代理端不使用管理后台的 Basic Auth，因为它需要代理账号正常打开登录页和进行 API 调用；代理权限通过：

```text
RESELLER_ADMIN 角色
代理归属校验
独立前端构建
独立端口/域名
```

控制。

## Caddy 入口（示例）

```caddyfile
reseller.yunsujiahome.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:4277 {
        header_up Host {host}
        header_up X-Forwarded-Proto {scheme}
    }
}
```

需要确认：

- DNS 已指向生产服务器
- 证书自动签发成功
- `/api/*` 可以到达 backend
- 代理端不返回管理端或用户端路由
- 服务端 CORS 已包含 `https://reseller.yunsujiahome.com`

## 发布顺序

```text
1. 备份数据库和 .env
2. 部署 backend 新镜像
3. 执行 V185–V222 迁移
4. 检查 backend 健康状态
5. 构建并启动 reseller web 容器
6. 配置 Caddy 和 DNS
7. 用测试代理账号验证登录、改密、合同、线索、续费和结算
8. 灰度开放代理入口
9. 观察日志和支付/结算接口
```

## 回滚

- 停止或回退 reseller web 容器
- backend 回退到上一镜像
- 数据库迁移按备份恢复；V185–V222 不要直接手工降级
- Caddy 删除或关闭代理入口

必须在迁移前确认备份可恢复，禁止在未备份的情况下直接执行生产迁移。
