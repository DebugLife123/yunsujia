# Canvas Mask Refinement Service

这个服务只做交互式遮罩修正，不生成图片，也不修改原图：

```text
原图 + 粗略 mask + 正向涂抹 + 擦除涂抹
        -> SAM 2.1 点提示
        -> OpenCV 边缘清理
        -> 同尺寸透明选区 mask
```

## 部署

当前按本机 Python 3.11、CPU 模式运行；无需部署云服务器。实际处理速度取决于本机 CPU。

```bash
cd services/mask-refinement
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

CPU-only PyTorch 可先从 CPU wheel 源安装，避免拉取 CUDA 运行时：

```bash
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
```

从 SAM 2.1 官方发布内容下载 `sam2.1_hiera_small.pt` 和对应的 `sam2.1_hiera_s.yaml`，不要把权重提交到仓库。启动前设置：

```bash
export SAM2_CONFIG=/opt/models/sam2.1_hiera_s.yaml
export SAM2_CHECKPOINT=/opt/models/sam2.1_hiera_small.pt
export MASK_DEVICE=cpu
export MASK_TORCH_THREADS=4  # 可按同机其它服务负载调整
export MASK_CORS_ORIGINS=http://localhost:3100,http://localhost:4174
uvicorn app:app --host 127.0.0.1 --port 8200
```

Windows PowerShell 本机验证可使用同样的模型目录：

```powershell
$env:SAM2_CONFIG=(Resolve-Path 'models\sam2.1_hiera_s.yaml').Path
$env:SAM2_CHECKPOINT=(Resolve-Path 'models\sam2.1_hiera_small.pt').Path
$env:MASK_DEVICE='cpu'
$env:MASK_TORCH_THREADS='4'
& '.venv\Scripts\python.exe' -m uvicorn app:app --host 127.0.0.1 --port 8200
```

权重可从 [Hugging Face 官方模型仓库](https://huggingface.co/facebook/sam2.1-hiera-small) 下载；权重和模型目录已被 Git 忽略，不要提交到仓库。

检查 `GET /health` 返回 `ready: true` 后，Canvas 使用 `http://localhost:8200` 作为 `VITE_MASK_REFINEMENT_URL`。服务只监听本机地址，不要改成公网监听。未配置权重或依赖时服务返回 503，避免静默返回假 mask。粗略涂抹只作为正向点提示，擦除涂抹作为负向点提示；服务不会把笔迹外扩框当作输出裁剪边界，以免小物件的边缘被截断。

## 接口

`POST /api/ai/refine-mask` 接收 JSON：

```json
{
  "projectId": "project-id",
  "image": "data:image/png;base64,...",
  "mask": "data:image/png;base64,...",
  "positiveMask": "data:image/png;base64,...",
  "negativeMask": "data:image/png;base64,...",
  "output": "mask"
}
```

返回同尺寸 PNG mask：透明像素为需要处理的区域，不透明白色像素为保留区域；同时返回选区边界框。服务不提供抠图 alpha，也不调用生图接口。
