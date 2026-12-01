# ComfyUI on the PC render box (free AI images)

- Install: `H:\ComfyUI` (git clone), venv `.venv` (Python 3.12 via uv), `torch-directml` (AMD RX 5700 XT has no CUDA/ROCm on Windows).
- Model: `models/checkpoints/sdxl_lightning_4step.safetensors` (ByteDance SDXL-Lightning, OpenRAIL++: commercial use allowed). SDXL-Turbo is non-commercial: not used.
- Start: scheduled task `MascotComfyUI` (on logon, interactive session = GPU access) runs `H:\ComfyUI\run.bat`
  (`main.py --directml --listen 0.0.0.0 --port 8188 --lowvram`, log `H:\ComfyUI\comfy.log`). Manual: `ssh pc "schtasks /run /tn MascotComfyUI"`.
- Firewall: inbound rule `ComfyUI8188` (TCP 8188).
- Engine: `.env` `COMFY_URL=http://ladzgo-pc:8188` turns on `src/stock/comfy.ts`, the LAST stock provider: a photo query no licensed source answers gets a generated picture (credit "AI image").
- The PC GPU is shared with Blender: do not generate while a PC render runs (8 GB VRAM).
