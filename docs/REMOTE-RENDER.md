# Remote render: Blender on the Windows PC, everything else on the Mac

Why: Eevee runs on the GPU and the PC's RX 5700 XT (8 GB) is stronger than the M1 Pro GPU (estimate 1.5-2x on the Blender step, which is ~60% of a 3D Short's time: s3-spices 21.5 of ~24 min). The Mac keeps TTS (Qwen via mlx-audio is Mac-only), Remotion, QA, LLM calls and the Studio, so two videos can be in flight: the PC renders video 1 while the Mac voices video 2. Free: Windows OpenSSH, Tailscale personal plan, winget packages.

How it works (`src/blender/remote.ts`): with `BLENDER_REMOTE` set, `renderSpec` checks the host over SSH (6 s timeout), sends `scripts/blender` incrementally (only changed files; list in `data/remote-sync-<host>.json`), copies `spec.json` to `~/mascot/jobs/<job>/`, runs Blender there and copies `out.mp4` back. Frames stay on the PC, so a broken run resumes. Unreachable host = local render with a warning.

## One-time setup
1. Mac: create an SSH key (once): `ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N ""` and print it: `cat ~/.ssh/id_ed25519.pub`.
2. PC (admin PowerShell): copy `scripts/remote/setup-pc.ps1` over and run `powershell -ExecutionPolicy Bypass -File setup-pc.ps1 -MacKey "<the line from step 1>"`. It enables OpenSSH Server, adds the key, installs Blender 5.3, ffmpeg and Tailscale.
3. Both machines: Tailscale signed in to the same account (Mac: `brew install --cask tailscale` or the App Store). Note the PC's Tailscale name (`tailscale status`), e.g. `ladzgo-pc`.
4. Mac `~/.ssh/config`:
   ```
   Host pc
     HostName ladzgo-pc        # Tailscale name, or the LAN IP at home
     User <PC user name>
     IdentityFile ~/.ssh/id_ed25519
   ```
   Test: `ssh pc echo ok`.
5. `.env`: `BLENDER_REMOTE=pc` (optional `BLENDER_REMOTE_BIN` if Blender is elsewhere, `BLENDER_REMOTE_DIR`).

Tip: enable XMP/DOCP in the PC's BIOS (RAM runs at 2400 instead of 3200 MHz).
