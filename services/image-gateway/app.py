from __future__ import annotations

import base64
import logging
import mimetypes
import os
from time import monotonic
from uuid import uuid4
from io import BytesIO
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import Image
from pydantic import BaseModel, Field


load_dotenv(Path(__file__).with_name(".env"))
logger = logging.getLogger("uvicorn.error")
pending_image_results: dict[str, tuple[str, str, float]] = {}


class ImageRequest(BaseModel):
    request_id: str = Field(default_factory=lambda: uuid4().hex, alias="requestId", pattern=r"^[A-Za-z0-9_-]{1,64}$")


class ImageReference(BaseModel):
    name: str
    data_url: str = Field(alias="dataUrl", min_length=1)


class GenerateRequest(ImageRequest):
    prompt: str = Field(min_length=1)
    model: str | None = None
    size: str | None = None
    quality: str | None = None
    background: str | None = None
    complexity: Literal["low", "medium", "high"] | None = None
    reference_descriptions_included: bool = Field(default=False, alias="referenceDescriptionsIncluded")
    photo: str | None = None
    references: list[ImageReference] = Field(default_factory=list)


class EditRequest(ImageRequest):
    image: str = Field(min_length=1)
    mask: str | None = None
    keep_outside_mask: bool = Field(default=False, alias="keepOutsideMask")
    instruction: str = Field(min_length=1)
    intent: str = "edit"
    model: str | None = None
    size: str | None = None
    quality: str | None = None
    background: str | None = None
    complexity: Literal["low", "medium", "high"] | None = None
    reference_descriptions_included: bool = Field(default=False, alias="referenceDescriptionsIncluded")
    references: list[ImageReference] = Field(default_factory=list)


def setting(name: str, fallback: str = "") -> str:
    return os.getenv(name, fallback).strip()


def configured() -> bool:
    return bool(setting("IMAGE_API_BASE_URL") and setting("IMAGE_API_KEY") and setting("IMAGE_MODEL"))


def provider_model(model: str | None) -> str:
    value = model or setting("IMAGE_MODEL")
    return value.rsplit("::", 1)[-1]


def provider_url(path: str) -> str:
    base = setting("IMAGE_API_BASE_URL").rstrip("/")
    return f"{base}/{path.lstrip('/')}"


def auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {setting('IMAGE_API_KEY')}"}


def decode_data_url(value: str, field: str) -> tuple[str, bytes, str]:
    try:
        header, encoded = value.split(",", 1)
        mime = header[5:].split(";", 1)[0] or "image/png"
        return f"source.{mimetypes.guess_extension(mime) or '.bin'}", base64.b64decode(encoded), mime
    except Exception as error:
        raise HTTPException(status_code=400, detail=f"{field} 不是有效的图片 data URL") from error


async def read_provider_image(payload: dict[str, Any], request_id: str) -> str:
    items = payload.get("data")
    if not isinstance(items, list) or not items:
        raise HTTPException(status_code=502, detail="生图服务未返回图片数据")
    item = items[0] if isinstance(items[0], dict) else {}
    if item.get("b64_json"):
        return f"data:image/png;base64,{item['b64_json']}"
    image_url = item.get("url")
    if isinstance(image_url, str) and image_url.startswith("data:image/"):
        return image_url
    if not isinstance(image_url, str) or not image_url.startswith(("https://", "http://")):
        raise HTTPException(status_code=502, detail="生图服务未返回图片 URL")
    downloaded = await download_result_image(image_url, request_id, attempts=2)
    if downloaded:
        content, mime = downloaded
        return f"data:{mime};base64,{base64.b64encode(content).decode('ascii')}"
    return image_url


async def download_result_image(image_url: str, request_id: str, *, attempts: int) -> tuple[bytes, str] | None:
    async with httpx.AsyncClient(follow_redirects=True, timeout=httpx.Timeout(60, connect=10)) as client:
        for attempt in range(1, attempts + 1):
            started = monotonic()
            try:
                image_response = await client.get(image_url)
                image_response.raise_for_status()
                if not image_response.content:
                    logger.warning("image_request=%s result_download attempt=%d outcome=empty", request_id, attempt)
                    continue
                mime = image_response.headers.get("content-type", "application/octet-stream").split(";", 1)[0].strip().lower()
                if mime == "application/octet-stream":
                    try:
                        with Image.open(BytesIO(image_response.content)) as image:
                            mime = Image.MIME.get(image.format or "", "")
                    except (OSError, Image.DecompressionBombError):
                        mime = ""
                if not mime.startswith("image/") or mime == "image/svg+xml":
                    logger.warning("image_request=%s result_download attempt=%d outcome=not_image", request_id, attempt)
                    return None
                logger.info("image_request=%s result_download attempt=%d bytes=%d elapsed=%.1fs",
                            request_id, attempt, len(image_response.content), monotonic() - started)
                return image_response.content, mime
            except httpx.HTTPError as error:
                status = error.response.status_code if isinstance(error, httpx.HTTPStatusError) else None
                logger.warning("image_request=%s result_download attempt=%d error=%s status=%s elapsed=%.1fs",
                               request_id, attempt, type(error).__name__, status, monotonic() - started)
                if status is not None and status not in (408, 429) and status < 500:
                    break
    return None


def image_result_reply(result: str, request_id: str) -> dict[str, str]:
    if not result.startswith(("https://", "http://")):
        return {"dataUrl": result}
    now = monotonic()
    for token, (_, _, expires_at) in list(pending_image_results.items()):
        if expires_at <= now:
            del pending_image_results[token]
    if len(pending_image_results) >= 128:
        del pending_image_results[next(iter(pending_image_results))]
    token = uuid4().hex
    pending_image_results[token] = (result, request_id, now + 600)
    return {"dataUrl": result, "retryPath": f"/api/ai/image-results/{token}"}


async def read_image_response(response: httpx.Response, request_id: str, started: float) -> str:
    logger.info("image_request=%s upstream_http=%d elapsed=%.1fs", request_id, response.status_code, monotonic() - started)
    response.raise_for_status()
    try:
        payload = response.json()
    except ValueError as error:
        raise HTTPException(status_code=502, detail="上游图片服务响应不是有效 JSON") from error
    if not isinstance(payload, dict):
        raise HTTPException(status_code=502, detail="上游图片服务响应格式异常")
    result = await read_provider_image(payload, request_id)
    logger.info("image_request=%s delivery=%s elapsed=%.1fs", request_id,
                "image_bytes" if result.startswith("data:") else "browser_download", monotonic() - started)
    return result


async def call_json(payload: dict[str, Any], request_id: str) -> str:
    started = monotonic()
    logger.info("image_request=%s submitting image generation", request_id)
    try:
        async with httpx.AsyncClient(timeout=None) as client:
            response = await client.post(provider_url("images/generations"), headers={**auth_headers(), "Content-Type": "application/json"}, json=payload)
            return await read_image_response(response, request_id, started)
    except httpx.HTTPStatusError as error:
        detail = error.response.text[:1000]
        raise HTTPException(status_code=502, detail=f"生图服务返回 HTTP {error.response.status_code}: {detail}") from error
    except httpx.HTTPError as error:
        logger.warning("image_request=%s upstream_transport=%s elapsed=%.1fs", request_id, type(error).__name__, monotonic() - started)
        raise HTTPException(status_code=502, detail=f"无法连接生图服务：{error}") from error


async def call_edit(image: str, mask: str | None, request: EditRequest | GenerateRequest) -> str:
    image_name, image_bytes, image_mime = decode_data_url(image, "image")
    images = [(image_name, image_bytes, image_mime)]
    describe_references = bool(mask) or not request.reference_descriptions_included
    descriptions = ["第1张图为原图或户型图，作为空间结构、布局和视角的参考。"]
    prompt = request.instruction if isinstance(request, EditRequest) else request.prompt
    if mask:
        _, mask_bytes, _ = decode_data_url(mask, "mask")
        marked_name, marked_bytes = create_marked_reference(image_bytes, mask_bytes)
        images.append((marked_name, marked_bytes, "image/png"))
        if isinstance(request, EditRequest) and request.keep_outside_mask:
            descriptions.append("第2张图是在原图上用蓝色半透明笔迹标出的编辑范围。请在该范围内完成修改，保留其余画面的物件、边线、比例和光照。输出沿用第1张图的取景，去除蓝色提示标记。")
        else:
            descriptions.append("第2张图是在原图上用蓝色半透明笔迹标出目标位置的定位图。蓝色笔迹仅用于指认目标物体，不是严格的像素编辑边界。请根据笔迹识别它所指向的完整物体，并修改该物体的全部区域，包括没有被笔迹覆盖的边缘；保持其他物体、背景、构图、视角和光照不变。")
    for index, reference in enumerate(request.references):
        reference_name, reference_bytes, reference_mime = decode_data_url(reference.data_url, f"references[{index}]")
        images.append((f"reference-{index + 1}-{reference_name}", reference_bytes, reference_mime))
        if describe_references:
            descriptions.append(f"第{len(images)}张图为补充参考图「{reference.name}」，按用户要求理解其房间定位、家具外形、材质或设计特征；它不是透明蒙版。")
    if describe_references and (mask or request.references):
        prompt = "\n".join([*descriptions, f"用户要求：{prompt}"])
    field = "image[]" if len(images) > 1 else "image"
    files = [(field, item) for item in images]
    data = {"model": provider_model(request.model), "prompt": prompt}
    for key in ("size", "quality", "background", "complexity"):
        value = getattr(request, key, None)
        if value:
            data[key] = value
    started = monotonic()
    logger.info("image_request=%s submitting image edit images=%d bytes=%d", request.request_id, len(images),
                sum(len(content) for _, content, _ in images))
    try:
        async with httpx.AsyncClient(timeout=None) as client:
            response = await client.post(provider_url("images/edits"), headers=auth_headers(), data=data, files=files)
            # The canvas composites protected edits from the full provider result.
            return await read_image_response(response, request.request_id, started)
    except httpx.HTTPStatusError as error:
        detail = error.response.text[:1000]
        raise HTTPException(status_code=502, detail=f"图片编辑服务返回 HTTP {error.response.status_code}: {detail}") from error
    except httpx.HTTPError as error:
        logger.warning("image_request=%s upstream_transport=%s elapsed=%.1fs", request.request_id, type(error).__name__, monotonic() - started)
        raise HTTPException(status_code=502, detail=f"无法连接图片编辑服务：{error}") from error


def create_marked_reference(image_bytes: bytes, mask_bytes: bytes) -> tuple[str, bytes]:
    try:
        original = Image.open(BytesIO(image_bytes)).convert("RGBA")
        selection = Image.open(BytesIO(mask_bytes)).convert("RGBA")
    except Exception as error:
        raise HTTPException(status_code=400, detail="原图或遮罩无法解码") from error
    if selection.size != original.size:
        raise HTTPException(status_code=400, detail="遮罩尺寸与原图不一致")
    selected = selection.getchannel("A").point(lambda value: 255 - value)
    overlay = Image.new("RGBA", original.size, (37, 99, 235, 0))
    overlay.putalpha(selected.point(lambda value: round(value * 0.4)))
    marked = Image.alpha_composite(original, overlay)
    output = BytesIO()
    marked.save(output, format="PNG")
    return "marked-area.png", output.getvalue()


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield


app = FastAPI(title="Canvas Local Image Gateway", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[item.strip() for item in setting("IMAGE_CORS_ORIGINS", "http://localhost:3100,http://localhost:4174").split(",") if item.strip()],
    allow_methods=["POST", "GET"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, object]:
    return {"ready": configured(), "provider": setting("IMAGE_API_BASE_URL"), "model": setting("IMAGE_MODEL"),
            "capabilities": ["image-complexity"]}


@app.get("/api/ai/image-results/{token}")
async def retry_image_result(token: str) -> Response:
    pending = pending_image_results.get(token)
    if not pending or pending[2] <= monotonic():
        pending_image_results.pop(token, None)
        raise HTTPException(status_code=410, detail="这次成图的重试地址已过期。")
    image_url, request_id, _ = pending
    downloaded = await download_result_image(image_url, request_id, attempts=1)
    if not downloaded:
        raise HTTPException(status_code=502, detail="上游成图地址仍无法下载，请稍后再试或直接打开成图地址。")
    content, mime = downloaded
    return Response(content, media_type=mime, headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@app.post("/api/ai/generate")
async def generate(request: GenerateRequest) -> dict[str, str]:
    if not configured():
        raise HTTPException(status_code=503, detail="未配置 IMAGE_API_BASE_URL、IMAGE_API_KEY 或 IMAGE_MODEL")
    if request.photo:
        return image_result_reply(await call_edit(request.photo, None, request), request.request_id)
    if request.references:
        raise HTTPException(status_code=400, detail="使用补充参考图时必须同时提供主参考图 photo")
    payload: dict[str, Any] = {"model": provider_model(request.model), "prompt": request.prompt, "n": 1}
    for key in ("size", "quality", "background", "complexity"):
        value = getattr(request, key)
        if value:
            payload[key] = value
    return image_result_reply(await call_json(payload, request.request_id), request.request_id)


@app.post("/api/ai/edit-room-image")
async def edit(request: EditRequest) -> dict[str, str]:
    if not configured():
        raise HTTPException(status_code=503, detail="未配置 IMAGE_API_BASE_URL、IMAGE_API_KEY 或 IMAGE_MODEL")
    return image_result_reply(await call_edit(request.image, request.mask, request), request.request_id)
