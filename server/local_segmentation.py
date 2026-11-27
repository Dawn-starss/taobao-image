#!/usr/bin/env python3
"""Optional local segmentation adapter.

This script never downloads models. It only uses packages and model weights that
are already installed on this machine. JSON is read from stdin and written to
stdout; diagnostics go to stderr.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path


def fail(message: str) -> None:
    raise RuntimeError(message)


def require_file(path: str, label: str) -> Path:
    candidate = Path(path).expanduser()
    if not candidate.is_file():
        fail(f"{label}不存在：{candidate}。请先把模型放到本机，应用不会联网下载。")
    return candidate


def segment_rembg(image, method: str):
    try:
        import rembg  # type: ignore
    except Exception as exc:  # pragma: no cover - depends on optional local package
        fail("未安装 rembg。高级本地分割需要本机 Python 环境预先安装 rembg。")
    model_name = "birefnet-general" if method == "birefnet" else "u2net"
    model_home = Path(os.environ.get("U2NET_HOME", str(Path.home() / ".u2net"))).expanduser()
    expected = model_home / f"{model_name}.onnx"
    require_file(str(expected), f"{model_name} 权重")
    session = rembg.new_session(model_name, providers=["CPUExecutionProvider"])
    cutout = rembg.remove(image, session=session, post_process_mask=True)
    return cutout.convert("RGBA").getchannel("A")


def segment_sam(image, payload: dict):
    try:
        import numpy as np  # type: ignore
        from segment_anything import SamPredictor, sam_model_registry  # type: ignore
    except Exception:
        fail("未安装 segment-anything。SAM 高级分割需要本机 Python 环境预先安装 segment-anything。")
    checkpoint = require_file(
        payload.get("checkpoint") or os.environ.get("SAM_CHECKPOINT", ""),
        "SAM checkpoint",
    )
    model_type = payload.get("modelType") or os.environ.get("SAM_MODEL_TYPE", "vit_b")
    try:
        sam = sam_model_registry[model_type](checkpoint=str(checkpoint))
    except Exception as exc:
        fail(f"SAM 模型初始化失败：{exc}")
    sam.to(device="cpu")
    predictor = SamPredictor(sam)
    predictor.set_image(np.asarray(image.convert("RGB")))
    points = payload.get("points") or []
    box = payload.get("box")
    point_coords = None
    point_labels = None
    if points:
        point_coords = np.asarray([[p["x"], p["y"]] for p in points], dtype=np.float32)
        point_labels = np.asarray([1 if p.get("label", 1) else 0 for p in points], dtype=np.int32)
    if point_coords is None and box is None:
        fail("SAM 分割至少需要一个点选或框选区域。")
    masks, scores, _ = predictor.predict(
        point_coords=point_coords,
        point_labels=point_labels,
        box=np.asarray(box, dtype=np.float32) if box else None,
        multimask_output=True,
    )
    return (masks[int(np.argmax(scores))] * 255).astype("uint8")


def main() -> None:
    try:
        from PIL import Image, ImageOps  # type: ignore
    except Exception:
        fail("未安装 Pillow。高级本地分割需要本机 Python 环境预先安装 Pillow（PIL）。")

    payload = json.loads(sys.stdin.read())
    source = require_file(payload["sourcePath"], "来源图片")
    output = Path(payload["outputPath"])
    method = payload.get("method")
    with Image.open(source) as opened:
        image = ImageOps.exif_transpose(opened).convert("RGBA")
    if method in {"rembg", "birefnet"}:
        mask = segment_rembg(image, method)
    elif method == "sam":
        mask = segment_sam(image, payload)
    else:
        fail(f"不支持的本地分割方法：{method}")
    mask.save(output, format="PNG")
    print(json.dumps({"width": mask.width, "height": mask.height}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
