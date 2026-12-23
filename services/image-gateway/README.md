# Canvas 本地生图网关

这个服务只在本机保存和读取生图 API Key，浏览器不会接触 `IMAGE_API_KEY`。默认适配 OpenAI 兼容的图片接口：

- `POST /api/ai/generate` -> `/images/generations`
- `POST /api/ai/edit-room-image` -> `/images/edits`
- `GET /health` -> 检查本地配置是否完整
- `GET /api/ai/image-results/{token}` -> 重新下载本次已生成的图片

## `.env` 位置

服务端密钥文件放在：

```text
E:\Interior Decoration Design Project\canvas-module\services\image-gateway\.env
```

复制 `.env.example` 为 `.env` 后填写 `IMAGE_API_BASE_URL`、`IMAGE_API_KEY` 和 `IMAGE_MODEL`。该文件已被仓库的 `.gitignore` 忽略，不要提交，也不要把密钥写入 `apps/canvas-demo/.env.local` 的 `VITE_*` 变量。

## 启动

```powershell
cd "E:\Interior Decoration Design Project\canvas-module"
& ".\services\mask-refinement\.venv\Scripts\python.exe" -m pip install -r services/image-gateway/requirements.txt
& ".\services\mask-refinement\.venv\Scripts\python.exe" -m uvicorn app:app --app-dir services/image-gateway --host 127.0.0.1 --port 8300
```

配置正确时，`GET http://127.0.0.1:8300/health` 返回 `ready: true`。Canvas 宿主应把图片生成地址配置为 `http://localhost:8300`；API Key 不会返回给浏览器。

如果你的服务不是 OpenAI 兼容的 `/images/generations` 和 `/images/edits` 协议，只需要调整这个网关，不需要改 Canvas 编辑器。

把 `.env` 的 `IMAGE_API_BASE_URL`（可公开）、模型名、普通生成/图片编辑接口格式以及服务是否接受透明 PNG mask 提供给开发者即可；不要通过聊天发送 `IMAGE_API_KEY`。

## 主图、参考图和蒙版

`/api/ai/edit-room-image` 接收 `image`（主图 data URL）、`instruction`、可选 `mask`（透明区域代表涂抹区域的 PNG data URL）和可选 `references`（补充参考图数组，每项为 `{ name, dataUrl }`）。`/api/ai/generate` 的主图字段为 `photo`，也可接收 `references`；无主图的纯文字生图仍走 `/images/generations`。

补充参考图不会按位置推断为蒙版。多图请求通过 `/images/edits` 的重复 `image[]` 字段发送，顺序为主图、可选的涂抹定位图、补充参考图；单张主图沿用 `image` 字段。提示词按实际序号解释各图用途。服务将显式 `mask` 与主图合成为蓝色定位图，保留现有“按涂抹指认完整物体”的编辑行为，不将涂抹边界设为像素裁切边界。

全屋房间生成的定位图属于普通补充参考：由前端将已确认房间标在户型图上，与家具参考按顺序发送，不传入 `mask` 字段。网关按参考名称与用户提示词说明其用途，不额外生成遮罩或调用分割模型。

上游服务需要支持 `/images/edits` 多图输入；拒绝请求时直接返回错误，不会静默丢弃参考图或重试单图。家具与生成结果的相似度仍取决于模型，完成接口接线不代表效果已验收。修改网关代码后需重启服务才会生效。

上游返回成图地址而网关未能下载时，响应会附上 `retryPath`。客户端可向同一网关重新下载，保持本次候选的提示词与设置。重试地址最长有效 10 分钟，并在网关进程重启后失效。

回归用例位于 `test_references.py`，使用内存图片和模拟 HTTP 传输，不调用真实模型。本阶段按项目约定未运行；后续可用安装了服务依赖的 Python 执行 `python -m unittest discover -s services/image-gateway -p "test_*.py"`。
