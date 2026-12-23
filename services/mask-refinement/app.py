from __future__ import annotations

import base64
import io
import os
import threading
from contextlib import asynccontextmanager
from typing import Literal

import cv2
import numpy as np
import torch
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pydantic import BaseModel, Field


class RefineMaskRequest(BaseModel):
    projectId: str = Field(min_length=1)
    image: str = Field(min_length=1)
    mask: str = Field(min_length=1)
    positiveMask: str = Field(min_length=1)
    negativeMask: str = Field(min_length=1)
    output: Literal["mask"] = "mask"


class Bounds(BaseModel):
    x: int
    y: int
    width: int
    height: int


class RefineMaskResponse(BaseModel):
    maskDataUrl: str
    bounds: Bounds


class MaskModel:
    def __init__(self) -> None:
        self.predictor = None
        self.lock = threading.Lock()
        self.device = os.getenv("MASK_DEVICE", "cpu")
        torch_threads = os.getenv("MASK_TORCH_THREADS")
        if torch_threads:
            torch.set_num_threads(int(torch_threads))

    def load(self) -> None:
        config = os.getenv("SAM2_CONFIG")
        checkpoint = os.getenv("SAM2_CHECKPOINT")
        if not config or not checkpoint:
            raise RuntimeError("未配置 SAM2_CONFIG 或 SAM2_CHECKPOINT")
        try:
            from sam2.build_sam import build_sam2
            from sam2.sam2_image_predictor import SAM2ImagePredictor
        except ImportError as error:
            raise RuntimeError("未安装 SAM 2，请先安装 services/mask-refinement/requirements.txt") from error
        model = build_sam2(config, checkpoint, device=self.device)
        self.predictor = SAM2ImagePredictor(model)

    def predict(self, image: np.ndarray, points: np.ndarray, labels: np.ndarray) -> np.ndarray:
        if self.predictor is None:
            self.load()
        with self.lock:
            self.predictor.set_image(image)
            masks, _, _ = self.predictor.predict(
                point_coords=points,
                point_labels=labels,
                multimask_output=False,
            )
            return masks[0].astype(bool)


model = MaskModel()


@asynccontextmanager
async def lifespan(_: FastAPI):
    try:
        model.load()
    except RuntimeError as error:
        print(f"mask refinement model is not ready: {error}")
    yield


app = FastAPI(title="Canvas Mask Refinement", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[item.strip() for item in os.getenv("MASK_CORS_ORIGINS", "http://localhost:3100").split(",") if item.strip()],
    allow_methods=["POST", "GET"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, object]:
    return {"ready": model.predictor is not None, "device": model.device}


@app.post("/api/ai/refine-mask", response_model=RefineMaskResponse)
def refine_mask(request: RefineMaskRequest) -> RefineMaskResponse:
    try:
        image = decode_image(request.image, "image").convert("RGB")
        rough_mask = decode_image(request.mask, "mask")
        positive = decode_image(request.positiveMask, "positiveMask")
        negative = decode_image(request.negativeMask, "negativeMask")
        if any(item.size != image.size for item in (rough_mask, positive, negative)):
            raise ValueError("原图、mask 和笔刷 mask 尺寸必须一致")
        image_array = np.array(image)
        rough_selected = selected_pixels(rough_mask)
        negative_pixels = alpha_pixels(negative)
        positive_pixels = alpha_pixels(positive) & ~negative_pixels
        if not rough_selected.any() or not positive_pixels.any():
            raise ValueError("请先涂抹一个有效区域")
        refined = refine_components(image_array, rough_selected, positive_pixels, negative_pixels)
        refined[positive_pixels] = True
        refined[negative_pixels] = False
        return RefineMaskResponse(maskDataUrl=encode_mask(refined), bounds=mask_bounds(refined))
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=500, detail=f"遮罩完善失败：{error}") from error


def decode_image(value: str, field: str) -> Image.Image:
    try:
        _, encoded = value.split(",", 1)
        return Image.open(io.BytesIO(base64.b64decode(encoded))).convert("RGBA")
    except Exception as error:
        raise ValueError(f"{field} 不是有效的图片 data URL") from error


def alpha_pixels(image: Image.Image) -> np.ndarray:
    return np.asarray(image.getchannel("A")) > 0


def selected_pixels(image: Image.Image) -> np.ndarray:
    # Canvas masks use transparent pixels for the area that should be edited.
    return np.asarray(image.getchannel("A")) < 128


def build_prompt_points(positive: np.ndarray, negative: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    positive_points = sample_points(positive, 24)
    negative_points = sample_points(negative, 24)
    points = np.concatenate([positive_points, negative_points], axis=0).astype(np.float32)
    labels = np.concatenate([np.ones(len(positive_points)), np.zeros(len(negative_points))]).astype(np.int32)
    return points, labels


def refine_components(image: np.ndarray, rough: np.ndarray, positive: np.ndarray, negative: np.ndarray) -> np.ndarray:
    """Segment each separately painted island so sparse targets do not share one SAM box."""
    component_count, labels, stats, _ = cv2.connectedComponentsWithStats(rough.astype(np.uint8), 8)
    refined = np.zeros_like(rough, dtype=bool)
    height, width = rough.shape
    for component_id in range(1, component_count):
        x, y, component_width, component_height, area = stats[component_id]
        if area <= 0:
            continue
        component = labels == component_id
        component_positive = positive & component
        if not component_positive.any():
            component_positive = component
        padding = max(12, min(96, int(round(max(component_width, component_height) * 0.5))))
        left = max(0, x - padding)
        top = max(0, y - padding)
        right = min(width - 1, x + component_width - 1 + padding)
        bottom = min(height - 1, y + component_height - 1 + padding)
        prompt_region = np.zeros_like(rough)
        prompt_region[top:bottom + 1, left:right + 1] = True
        component_negative = negative & prompt_region
        points, point_labels = build_prompt_points(component_positive, component_negative)
        if not len(points):
            continue
        # The stroke is a point prompt, not a hard crop. A tight box around a
        # small stroke can cut off the rest of the selected object's edges.
        candidate = model.predict(image, points, point_labels)
        candidate = keep_prompt_components(candidate, component_positive)
        candidate = clean_mask(candidate)
        candidate[component_positive] = True
        candidate[negative] = False
        refined |= candidate
    return refined


def keep_prompt_components(mask: np.ndarray, positive: np.ndarray) -> np.ndarray:
    """Drop disconnected SAM islands that do not contain a positive prompt."""
    count, labels = cv2.connectedComponents(mask.astype(np.uint8), 8)
    if count <= 1:
        return mask
    keep = np.zeros_like(mask, dtype=bool)
    for component_id in range(1, count):
        component = labels == component_id
        if np.any(component & positive):
            keep |= component
    return keep if keep.any() else mask


def sample_points(mask: np.ndarray, count: int) -> np.ndarray:
    ys, xs = np.where(mask)
    if not len(xs):
        return np.empty((0, 2), dtype=np.float32)
    indexes = np.linspace(0, len(xs) - 1, min(count, len(xs)), dtype=np.int32)
    return np.column_stack([xs[indexes], ys[indexes]]).astype(np.float32)


def clean_mask(mask: np.ndarray) -> np.ndarray:
    image = (mask.astype(np.uint8) * 255)
    kernel = np.ones((3, 3), np.uint8)
    image = cv2.morphologyEx(image, cv2.MORPH_CLOSE, kernel)
    image = cv2.morphologyEx(image, cv2.MORPH_OPEN, kernel)
    return image > 127


def encode_mask(selected: np.ndarray) -> str:
    rgba = np.full((*selected.shape, 4), 255, dtype=np.uint8)
    rgba[:, :, 3] = np.where(selected, 0, 255).astype(np.uint8)
    output = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(output, format="PNG")
    return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii")


def mask_bounds(mask: np.ndarray) -> Bounds:
    ys, xs = np.where(mask)
    if not len(xs):
        return Bounds(x=0, y=0, width=0, height=0)
    return Bounds(x=int(xs.min()), y=int(ys.min()), width=int(xs.max() - xs.min() + 1), height=int(ys.max() - ys.min() + 1))
