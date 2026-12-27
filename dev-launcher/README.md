# 空想书典 Dev 一键启动器（`dev-launcher`）

本目录提供无黑框、原生 Windows 一键启动 **空想书典 Dev 开发模式**（`Vite 127.0.0.1:5173` + `Electron --profile=dev --remote-debugging-port=9222`）的桌面启动器。

## 文件说明

- [Program.cs](Program.cs)：C# 启动器源码（仅依赖 Windows 内置 `.NET Framework 4.x`，无额外运行时依赖）。
- [setup.ps1](setup.ps1)：使用系统自带 `csc.exe` 编译 `ReverieDevLauncher.exe`（内嵌 `build/icon.ico`），并在桌面创建快捷方式 **「空想书典 Dev」** 与任务栏右键 Jump List。
- [install.bat](install.bat)：双击即可重新编译并重建桌面快捷方式。
- `ReverieDevLauncher.exe` / `dev-launcher.log`：本机编译产物与运行日志（已加入 `.gitignore`，不入库）。

## 功能特性

- **无黑框静默启动**：不弹出控制台窗口；启动期间展示不抢焦点的轻量纸色浮层提示，主窗口出现后自动消失。
- **防连点互斥锁**：快速连续双击不会重复拉起多个 Vite / Electron 实例。
- **智能实例与端口处理**：
  - 已有完整 Dev 窗口运行时，直接将其前置唤起；
  - 若 `5173` 端口被残留 Vite/Electron 占用，先优雅关闭落盘并清理残留后全新启动；
  - 若 `5173` 被无关第三方程序占用，弹窗提示占用的进程名与 PID，不误杀。
- **关闭窗口自动收尾**：后台通过 Windows Job Object 托管进程组，关闭 Electron 窗口（含数据迁移触发的 `app.relaunch()`）后自动退出 Vite 并释放 `5173` 端口。
- **任务栏 Jump List 与命令行参数**：
  - 右键固定在任务栏的图标（或命令行传参）可执行：
    - `--restart`：重启 Dev（优雅关闭并保存后重建）
    - `--stop`：停止并清理 Dev（释放 `5173` 端口）
    - `--log`：打开 `dev-launcher.log`
    - `--install-shortcut`：重建桌面快捷方式与任务栏 Jump List
    - `--dir <path>`：显式指定项目目录

## 生成 / 重建

```powershell
npm run dev:launcher
```

或直接双击本目录下的 `install.bat`。
