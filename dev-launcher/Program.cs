using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Management;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace ReverieDevLauncher
{
    internal static class Program
    {
        private const string AppUserModelId = "com.novelstudio.devlauncher";
        private const string ShortcutName = "空想书典 Dev.lnk";
        private const string TransitionMutexName = @"Local\ReverieFictionDevLauncher_Transition_v1";
        private const string ViteHost = "127.0.0.1";
        private const int VitePort = 5173;
        private const int CdpPort = 9222;

        private static string _repoRoot;
        private static string _launcherDir;
        private static string _logPath;
        private static StreamWriter _logWriter;
        private static readonly object _logLock = new object();

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            try
            {
                NativeMethods.SetCurrentProcessExplicitAppUserModelID(AppUserModelId);
            }
            catch
            {
                // Ignore on older shells
            }

            string explicitDir = null;
            string action = "launch";
            bool quiet = false;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i] ?? string.Empty;
                if (a.Equals("--stop", StringComparison.OrdinalIgnoreCase))
                {
                    action = "stop";
                }
                else if (a.Equals("--restart", StringComparison.OrdinalIgnoreCase))
                {
                    action = "restart";
                }
                else if (a.Equals("--log", StringComparison.OrdinalIgnoreCase))
                {
                    action = "log";
                }
                else if (a.Equals("--install-shortcut", StringComparison.OrdinalIgnoreCase))
                {
                    action = "install";
                }
                else if (a.Equals("--quiet", StringComparison.OrdinalIgnoreCase))
                {
                    quiet = true;
                }
                else if (a.Equals("--dir", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    explicitDir = args[++i];
                }
            }

            _repoRoot = ResolveRepoRoot(explicitDir);
            if (string.IsNullOrEmpty(_repoRoot))
            {
                ShowError(
                    "未找到空想书典项目目录",
                    "请确认 ReverieDevLauncher.exe 位于项目根目录下的 dev-launcher 文件夹中，或使用 --dir 指定仓库路径。",
                    false);
                return 1;
            }

            _launcherDir = Path.Combine(_repoRoot, "dev-launcher");
            if (!Directory.Exists(_launcherDir))
            {
                Directory.CreateDirectory(_launcherDir);
            }
            _logPath = Path.Combine(_launcherDir, "dev-launcher.log");

            if (action == "log")
            {
                OpenLogFile();
                return 0;
            }

            if (action == "install")
            {
                try
                {
                    string exePath = Application.ExecutablePath;
                    string iconPath = Path.Combine(_repoRoot, "build", "icon.ico");
                    ShellIntegration.CreateDesktopShortcut(exePath, _repoRoot, iconPath, ShortcutName, AppUserModelId);
                    ShellIntegration.PublishJumpList(exePath, _repoRoot, iconPath, AppUserModelId);
                    return 0;
                }
                catch (Exception ex)
                {
                    ShowError("安装桌面快捷方式失败", ex.Message, false);
                    return 1;
                }
            }

            // Refresh JumpList quietly on normal invocations (best-effort)
            try
            {
                string iconPath = Path.Combine(_repoRoot, "build", "icon.ico");
                ShellIntegration.PublishJumpList(Application.ExecutablePath, _repoRoot, iconPath, AppUserModelId);
            }
            catch
            {
                // Best effort only
            }

            if (action == "stop")
            {
                return HandleStop(quiet);
            }

            if (action == "restart")
            {
                return HandleStartOrRestart(true);
            }

            return HandleStartOrRestart(false);
        }

        private static int HandleStop(bool quiet)
        {
            Mutex transition = null;
            bool acquired = false;
            try
            {
                transition = new Mutex(false, TransitionMutexName);
                acquired = transition.WaitOne(TimeSpan.FromSeconds(10));
                if (!acquired)
                {
                    return 0;
                }

                InitLog(false);
                Log("收到 --stop 指令，开始停止 Dev 服务…");

                List<DevProcessInfo> existing = FindDevProcesses();
                if (existing.Count == 0 && !IsPortListening(VitePort))
                {
                    Log("当前没有运行中的 Dev 实例或 5173 监听。");
                    if (!quiet)
                    {
                        ShowTransientPill("当前没有运行中的 Dev 实例", 1400);
                    }
                    return 0;
                }

                string blockReason;
                if (!StopDevProcesses(out blockReason))
                {
                    ShowError("停止 Dev 服务失败", blockReason, true);
                    return 1;
                }

                Log("Dev 服务已停止，5173 端口已释放。");
                if (!quiet)
                {
                    ShowTransientPill("已停止空想书典 Dev（5173 已释放）", 1500);
                }
                return 0;
            }
            catch (Exception ex)
            {
                Log("停止过程中异常：" + ex);
                ShowError("停止 Dev 服务异常", ex.Message, true);
                return 1;
            }
            finally
            {
                CloseLog();
                if (transition != null)
                {
                    if (acquired)
                    {
                        try { transition.ReleaseMutex(); } catch { }
                    }
                    transition.Dispose();
                }
            }
        }

        private static int HandleStartOrRestart(bool forceRestart)
        {
            Mutex transition = null;
            bool acquired = false;
            SplashHost splash = null;
            JobObject job = null;
            Process viteProc = null;
            Process electronProc = null;

            try
            {
                transition = new Mutex(false, TransitionMutexName);
                // If another launcher is actively starting/stopping right now, ignore rapid double-click
                try
                {
                    acquired = transition.WaitOne(forceRestart ? TimeSpan.FromSeconds(10) : TimeSpan.Zero);
                }
                catch (AbandonedMutexException)
                {
                    acquired = true;
                }

                if (!acquired)
                {
                    return 0;
                }

                // 1) Normal launch: check if healthy Electron dev window is already running
                if (!forceRestart)
                {
                    IntPtr existingHwnd = FindHealthyDevWindow();
                    if (existingHwnd != IntPtr.Zero && IsPortListening(VitePort))
                    {
                        BringWindowToFront(existingHwnd);
                        return 0;
                    }
                }

                // 2) Check prerequisites before touching anything
                string viteScript = Path.Combine(_repoRoot, "node_modules", "vite", "bin", "vite.js");
                string electronExe = Path.Combine(_repoRoot, "node_modules", "electron", "dist", "electron.exe");
                if (!File.Exists(viteScript) || !File.Exists(electronExe))
                {
                    ShowError(
                        "缺少运行依赖",
                        "未在 node_modules 中找到 vite 或 electron，请先在项目目录执行 npm install。",
                        false);
                    return 1;
                }

                string nodeExe = ResolveNodeExecutable();
                if (string.IsNullOrEmpty(nodeExe))
                {
                    ShowError(
                        "未找到 Node.js",
                        "无法在系统 PATH 中定位 node.exe，请确认已安装 Node.js 并配置环境变量。",
                        false);
                    return 1;
                }

                InitLog(true);
                Log(string.Format("=== 启动会话开始 (forceRestart={0}) ===", forceRestart));
                Log("项目目录: " + _repoRoot);
                Log("Node 路径: " + nodeExe);

                // Show non-activating splash pill immediately so user gets instant visual feedback
                splash = SplashHost.Show(
                    _repoRoot,
                    forceRestart ? "正在重启空想书典 Dev…" : "正在启动空想书典 Dev…");

                // 3) Clean up any existing dev processes or port 5173 residue
                if (forceRestart || IsPortListening(VitePort) || FindDevProcesses().Count > 0)
                {
                    splash.UpdateText(forceRestart ? "正在保存并关闭旧实例…" : "正在清理残留端口 5173…");
                    string stopErr;
                    if (!StopDevProcesses(out stopErr))
                    {
                        splash.Close();
                        splash = null;
                        ShowError("无法启动空想书典 Dev", stopErr, true);
                        return 1;
                    }
                }

                // 4) Create Job Object so child processes never leak if launcher terminates abnormally
                job = new JobObject();

                // 5) Start Vite dev server silently
                splash.UpdateText("正在启动 Vite 服务 (5173)…");
                ProcessStartInfo vitePsi = new ProcessStartInfo();
                vitePsi.FileName = nodeExe;
                vitePsi.Arguments = string.Format("\"{0}\" --host {1} --port {2} --strictPort", viteScript, ViteHost, VitePort);
                vitePsi.WorkingDirectory = _repoRoot;
                vitePsi.UseShellExecute = false;
                vitePsi.CreateNoWindow = true;
                vitePsi.RedirectStandardOutput = true;
                vitePsi.RedirectStandardError = true;
                vitePsi.StandardOutputEncoding = Encoding.UTF8;
                vitePsi.StandardErrorEncoding = Encoding.UTF8;
                vitePsi.EnvironmentVariables["NO_COLOR"] = "1";

                viteProc = new Process();
                viteProc.StartInfo = vitePsi;
                viteProc.EnableRaisingEvents = true;
                viteProc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data)) Log("[vite] " + e.Data);
                };
                viteProc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data)) Log("[vite:err] " + e.Data);
                };

                viteProc.Start();
                job.AssignProcess(viteProc);
                viteProc.BeginOutputReadLine();
                viteProc.BeginErrorReadLine();

                // Wait for 127.0.0.1:5173 ready
                DateTime viteDeadline = DateTime.UtcNow.AddSeconds(30);
                while (DateTime.UtcNow < viteDeadline)
                {
                    if (viteProc.HasExited)
                    {
                        string tail = ReadLogTail(16);
                        splash.Close();
                        splash = null;
                        ShowError(
                            "Vite 开发服务启动失败",
                            string.Format("Vite 进程提前退出（退出码 {0}）。\n\n最近日志：\n{1}", viteProc.ExitCode, tail),
                            true);
                        return 1;
                    }
                    if (IsTcpPortOpen(ViteHost, VitePort))
                    {
                        break;
                    }
                    Thread.Sleep(100);
                }

                if (!IsTcpPortOpen(ViteHost, VitePort))
                {
                    KillProcessTreeSafe(viteProc);
                    splash.Close();
                    splash = null;
                    ShowError("Vite 启动超时", "等待 http://127.0.0.1:5173 就绪超过 30 秒，请查看运行日志。", true);
                    return 1;
                }

                Log("Vite 已就绪于 http://127.0.0.1:5173");

                // 6) Start Electron dev instance silently
                splash.UpdateText("正在打开空想书典窗口…");
                ProcessStartInfo electronPsi = new ProcessStartInfo();
                electronPsi.FileName = electronExe;
                electronPsi.Arguments = string.Format(". --profile=dev --remote-debugging-port={0}", CdpPort);
                electronPsi.WorkingDirectory = _repoRoot;
                electronPsi.UseShellExecute = false;
                electronPsi.CreateNoWindow = true;
                electronPsi.RedirectStandardOutput = true;
                electronPsi.RedirectStandardError = true;
                electronPsi.StandardOutputEncoding = Encoding.UTF8;
                electronPsi.StandardErrorEncoding = Encoding.UTF8;
                electronPsi.EnvironmentVariables["NOVEL_STUDIO_DEV"] = "1";

                electronProc = new Process();
                electronProc.StartInfo = electronPsi;
                electronProc.EnableRaisingEvents = true;
                electronProc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data)) Log("[electron] " + e.Data);
                };
                electronProc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data)) Log("[electron:err] " + e.Data);
                };

                DateTime electronStartAt = DateTime.UtcNow;
                electronProc.Start();
                job.AssignProcess(electronProc);
                electronProc.BeginOutputReadLine();
                electronProc.BeginErrorReadLine();

                // Wait for main Electron window to appear before dismissing splash
                bool windowShown = false;
                DateTime winDeadline = DateTime.UtcNow.AddSeconds(25);
                while (DateTime.UtcNow < winDeadline)
                {
                    if (electronProc.HasExited)
                    {
                        break;
                    }
                    IntPtr hwnd = FindWindowForPid(electronProc.Id);
                    if (hwnd != IntPtr.Zero)
                    {
                        windowShown = true;
                        break;
                    }
                    Thread.Sleep(120);
                }

                splash.Close();
                splash = null;

                // Startup phase is over -> release transition mutex so subsequent clicks can focus the running window
                transition.ReleaseMutex();
                acquired = false;

                // 7) Stay resident quietly until Electron (and any app.relaunch() successor) exits
                int lastExitCode = WaitForElectronSessionEnd(electronProc, job);
                TimeSpan lifetime = DateTime.UtcNow - electronStartAt;

                Log(string.Format("Electron 会话已结束（退出码 {0}，运行时长 {1:F1}s），正在关闭 Vite…", lastExitCode, lifetime.TotalSeconds));
                KillProcessTreeSafe(viteProc);

                if ((!windowShown && lastExitCode != 0) || (lastExitCode != 0 && lifetime.TotalSeconds < 8))
                {
                    string tail = ReadLogTail(16);
                    ShowError(
                        "空想书典 Dev 异常退出",
                        string.Format("Electron 进程意外退出（退出码 {0}）。\n\n最近日志：\n{1}", lastExitCode, tail),
                        true);
                    return lastExitCode;
                }

                return 0;
            }
            catch (Exception ex)
            {
                Log("启动器运行异常：" + ex);
                if (splash != null)
                {
                    try { splash.Close(); } catch { }
                    splash = null;
                }
                KillProcessTreeSafe(electronProc);
                KillProcessTreeSafe(viteProc);
                ShowError("启动空想书典 Dev 时出错", ex.Message, true);
                return 1;
            }
            finally
            {
                if (splash != null)
                {
                    try { splash.Close(); } catch { }
                }
                if (viteProc != null)
                {
                    KillProcessTreeSafe(viteProc);
                    viteProc.Dispose();
                }
                if (electronProc != null)
                {
                    electronProc.Dispose();
                }
                if (job != null)
                {
                    job.Dispose();
                }
                CloseLog();
                if (transition != null)
                {
                    if (acquired)
                    {
                        try { transition.ReleaseMutex(); } catch { }
                    }
                    transition.Dispose();
                }
            }
        }

        private static int WaitForElectronSessionEnd(Process initialElectron, JobObject job)
        {
            Process current = initialElectron;
            int lastCode = 0;

            while (current != null)
            {
                int prevPid = current.Id;
                current.WaitForExit();
                try { lastCode = current.ExitCode; } catch { lastCode = 0; }
                if (current != initialElectron)
                {
                    current.Dispose();
                }
                current = null;

                // Electron's data migration calls app.relaunch(); app.exit(0), so only follow a child spawned by prevPid
                Thread.Sleep(900);
                List<DevProcessInfo> remaining = FindDevProcesses();
                for (int i = 0; i < remaining.Count; i++)
                {
                    if (remaining[i].Kind == DevProcessKind.ElectronRoot && remaining[i].ParentPid == prevPid)
                    {
                        try
                        {
                            Process next = Process.GetProcessById(remaining[i].Pid);
                            if (!next.HasExited)
                            {
                                Log(string.Format("检测到 Electron 热重启新进程 PID={0}，继续托管。", next.Id));
                                try { job.AssignProcess(next); } catch { }
                                current = next;
                                break;
                            }
                            next.Dispose();
                        }
                        catch
                        {
                            // Process already gone
                        }
                    }
                }
            }

            return lastCode;
        }

        private static string ResolveRepoRoot(string explicitDir)
        {
            if (!string.IsNullOrEmpty(explicitDir))
            {
                string full = Path.GetFullPath(explicitDir);
                if (IsRepoRoot(full)) return full;
            }

            DirectoryInfo dir = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
            for (int depth = 0; depth < 6 && dir != null; depth++)
            {
                if (IsRepoRoot(dir.FullName)) return dir.FullName;
                dir = dir.Parent;
            }
            return null;
        }

        private static bool IsRepoRoot(string dir)
        {
            return File.Exists(Path.Combine(dir, "package.json"))
                && File.Exists(Path.Combine(dir, "electron", "main.js"));
        }

        private static string ResolveNodeExecutable()
        {
            string candidate = FindExeOnPath("node.exe", Environment.GetEnvironmentVariable("PATH"));
            if (!string.IsNullOrEmpty(candidate)) return candidate;

            string machinePath = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.Machine);
            candidate = FindExeOnPath("node.exe", machinePath);
            if (!string.IsNullOrEmpty(candidate)) return candidate;

            string userPath = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.User);
            candidate = FindExeOnPath("node.exe", userPath);
            if (!string.IsNullOrEmpty(candidate)) return candidate;

            string[] fallbacks = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe")
            };
            for (int i = 0; i < fallbacks.Length; i++)
            {
                if (File.Exists(fallbacks[i])) return fallbacks[i];
            }
            return null;
        }

        private static string FindExeOnPath(string exeName, string pathEnv)
        {
            if (string.IsNullOrEmpty(pathEnv)) return null;
            string[] parts = pathEnv.Split(';');
            for (int i = 0; i < parts.Length; i++)
            {
                string dir = parts[i].Trim().Trim('"');
                if (string.IsNullOrEmpty(dir)) continue;
                try
                {
                    string full = Path.Combine(dir, exeName);
                    if (File.Exists(full)) return full;
                }
                catch
                {
                    // Ignore malformed PATH segments
                }
            }
            return null;
        }

        private static bool IsTcpPortOpen(string host, int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult ar = client.BeginConnect(host, port, null, null);
                    bool ok = ar.AsyncWaitHandle.WaitOne(TimeSpan.FromMilliseconds(200));
                    if (!ok) return false;
                    client.EndConnect(ar);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool IsPortListening(int port)
        {
            return GetListeningPidsOnPort(port).Count > 0;
        }

        private static List<int> GetListeningPidsOnPort(int port)
        {
            List<int> pids = new List<int>();
            int buffSize = 0;
            uint err = NativeMethods.GetExtendedTcpTable(IntPtr.Zero, ref buffSize, true, NativeMethods.AF_INET, NativeMethods.TCP_TABLE_OWNER_PID_ALL, 0);
            if (buffSize <= 0) return pids;

            IntPtr tablePtr = Marshal.AllocHGlobal(buffSize);
            try
            {
                err = NativeMethods.GetExtendedTcpTable(tablePtr, ref buffSize, true, NativeMethods.AF_INET, NativeMethods.TCP_TABLE_OWNER_PID_ALL, 0);
                if (err != 0) return pids;

                int count = Marshal.ReadInt32(tablePtr);
                IntPtr rowPtr = new IntPtr(tablePtr.ToInt64() + 4);
                int rowSize = Marshal.SizeOf(typeof(NativeMethods.MIB_TCPROW_OWNER_PID));
                for (int i = 0; i < count; i++)
                {
                    NativeMethods.MIB_TCPROW_OWNER_PID row = (NativeMethods.MIB_TCPROW_OWNER_PID)Marshal.PtrToStructure(rowPtr, typeof(NativeMethods.MIB_TCPROW_OWNER_PID));
                    int localPort = (int)(((row.dwLocalPort & 0xFF) << 8) | ((row.dwLocalPort >> 8) & 0xFF));
                    if (row.dwState == 2 && localPort == port)
                    {
                        if (!pids.Contains((int)row.dwOwningPid))
                        {
                            pids.Add((int)row.dwOwningPid);
                        }
                    }
                    rowPtr = new IntPtr(rowPtr.ToInt64() + rowSize);
                }
            }
            finally
            {
                Marshal.FreeHGlobal(tablePtr);
            }
            return pids;
        }

        private enum DevProcessKind
        {
            ElectronRoot,
            ElectronChild,
            ViteOrWrapper
        }

        private class DevProcessInfo
        {
            public int Pid;
            public int ParentPid;
            public string Name;
            public string CommandLine;
            public DevProcessKind Kind;
        }

        private static List<DevProcessInfo> FindDevProcesses()
        {
            List<DevProcessInfo> result = new List<DevProcessInfo>();
            string normalizedRepo = _repoRoot.ToLowerInvariant();
            List<int> port5173Pids = GetListeningPidsOnPort(VitePort);

            try
            {
                using (ManagementObjectSearcher searcher = new ManagementObjectSearcher(
                    "SELECT ProcessId, ParentProcessId, Name, CommandLine, ExecutablePath FROM Win32_Process WHERE Name = 'electron.exe' OR Name = 'node.exe'"))
                using (ManagementObjectCollection objects = searcher.Get())
                {
                    foreach (ManagementObject obj in objects)
                    {
                        int pid = Convert.ToInt32(obj["ProcessId"]);
                        int parentPid = obj["ParentProcessId"] != null ? Convert.ToInt32(obj["ParentProcessId"]) : 0;
                        string name = (obj["Name"] as string ?? string.Empty).ToLowerInvariant();
                        string cmd = obj["CommandLine"] as string ?? string.Empty;
                        string exe = obj["ExecutablePath"] as string ?? string.Empty;
                        string cmdLower = cmd.ToLowerInvariant();
                        string exeLower = exe.ToLowerInvariant();

                        if (name == "electron.exe")
                        {
                            bool matchesRepo = exeLower.StartsWith(normalizedRepo) || cmdLower.Contains(normalizedRepo);
                            bool isDevProfile = cmdLower.Contains("--profile=dev") || cmdLower.Contains("--remote-debugging-port=9222");
                            if (matchesRepo || isDevProfile)
                            {
                                DevProcessKind kind = cmdLower.Contains("--type=")
                                    ? DevProcessKind.ElectronChild
                                    : DevProcessKind.ElectronRoot;
                                result.Add(new DevProcessInfo { Pid = pid, ParentPid = parentPid, Name = name, CommandLine = cmd, Kind = kind });
                            }
                        }
                        else if (name == "node.exe")
                        {
                            bool owns5173 = port5173Pids.Contains(pid);
                            bool isRepoVite = cmdLower.Contains("vite") && (cmdLower.Contains(normalizedRepo) || cmdLower.Contains("5173"));
                            bool isDevWrapper = cmdLower.Contains(normalizedRepo) &&
                                (cmdLower.Contains("concurrently") || cmdLower.Contains("wait-on") || cmdLower.Contains("electron\\cli.js") || cmdLower.Contains("electron/cli.js"));

                            if (owns5173 || isRepoVite || isDevWrapper)
                            {
                                result.Add(new DevProcessInfo { Pid = pid, ParentPid = parentPid, Name = name, CommandLine = cmd, Kind = DevProcessKind.ViteOrWrapper });
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Log("枚举进程时警告：" + ex.Message);
            }

            return result;
        }

        private static IntPtr FindHealthyDevWindow()
        {
            List<DevProcessInfo> procs = FindDevProcesses();
            for (int i = 0; i < procs.Count; i++)
            {
                if (procs[i].Kind == DevProcessKind.ElectronRoot)
                {
                    IntPtr hwnd = FindWindowForPid(procs[i].Pid);
                    if (hwnd != IntPtr.Zero) return hwnd;
                }
            }
            return IntPtr.Zero;
        }

        private static IntPtr FindWindowForPid(int targetPid)
        {
            IntPtr found = IntPtr.Zero;
            IntPtr fallback = IntPtr.Zero;

            NativeMethods.EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
            {
                uint pid;
                NativeMethods.GetWindowThreadProcessId(hwnd, out pid);
                if ((int)pid != targetPid) return true;
                if (!NativeMethods.IsWindowVisible(hwnd)) return true;
                if (NativeMethods.GetWindow(hwnd, NativeMethods.GW_OWNER) != IntPtr.Zero) return true;

                int len = NativeMethods.GetWindowTextLength(hwnd);
                if (len <= 0) return true;

                StringBuilder sb = new StringBuilder(len + 1);
                NativeMethods.GetWindowText(hwnd, sb, sb.Capacity);
                string title = sb.ToString();
                if (title.IndexOf("DevTools", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    if (fallback == IntPtr.Zero) fallback = hwnd;
                    return true;
                }

                found = hwnd;
                return false;
            }, IntPtr.Zero);

            return found != IntPtr.Zero ? found : fallback;
        }

        private static void BringWindowToFront(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;

            if (NativeMethods.IsIconic(hwnd))
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
            }
            else
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_SHOW);
            }

            IntPtr fg = NativeMethods.GetForegroundWindow();
            uint unused;
            uint fgThread = fg != IntPtr.Zero ? NativeMethods.GetWindowThreadProcessId(fg, out unused) : 0;
            uint curThread = NativeMethods.GetCurrentThreadId();

            if (fgThread != 0 && fgThread != curThread)
            {
                NativeMethods.AttachThreadInput(curThread, fgThread, true);
                NativeMethods.SetForegroundWindow(hwnd);
                NativeMethods.BringWindowToTop(hwnd);
                NativeMethods.AttachThreadInput(curThread, fgThread, false);
            }
            else
            {
                NativeMethods.SetForegroundWindow(hwnd);
                NativeMethods.BringWindowToTop(hwnd);
            }
        }

        private static bool StopDevProcesses(out string errorMessage)
        {
            errorMessage = null;

            // Check if port 5173 is held by an unrelated non-Node/non-Electron process
            List<int> portPids = GetListeningPidsOnPort(VitePort);
            for (int i = 0; i < portPids.Count; i++)
            {
                try
                {
                    Process p = Process.GetProcessById(portPids[i]);
                    string pname = p.ProcessName.ToLowerInvariant();
                    p.Dispose();
                    if (pname != "node" && pname != "electron")
                    {
                        errorMessage = string.Format(
                            "端口 {0} 当前被其他程序占用（{1}，PID={2}）。请先关闭该程序后再试。",
                            VitePort,
                            pname,
                            portPids[i]);
                        return false;
                    }
                }
                catch
                {
                    // Process already exited
                }
            }

            // 1) Graceful close for Electron root windows so renderer flushes dirty data (__flushNow)
            List<DevProcessInfo> devProcs = FindDevProcesses();
            List<int> electronRoots = new List<int>();
            for (int i = 0; i < devProcs.Count; i++)
            {
                if (devProcs[i].Kind == DevProcessKind.ElectronRoot)
                {
                    electronRoots.Add(devProcs[i].Pid);
                    try
                    {
                        Process p = Process.GetProcessById(devProcs[i].Pid);
                        p.CloseMainWindow();
                        p.Dispose();
                    }
                    catch
                    {
                        // Ignore
                    }
                }
            }

            if (electronRoots.Count > 0)
            {
                Log("已向 Dev Electron 主窗口发送优雅关闭请求，等待数据落盘…");
                DateTime graceDeadline = DateTime.UtcNow.AddMilliseconds(3500);
                while (DateTime.UtcNow < graceDeadline)
                {
                    bool anyAlive = false;
                    for (int i = 0; i < electronRoots.Count; i++)
                    {
                        if (IsProcessAlive(electronRoots[i]))
                        {
                            anyAlive = true;
                            break;
                        }
                    }
                    if (!anyAlive) break;
                    Thread.Sleep(150);
                }
            }

            // 2) Force-kill remaining matching Vite / wrapper / Electron processes (excluding self)
            int selfPid = Process.GetCurrentProcess().Id;
            devProcs = FindDevProcesses();
            for (int i = 0; i < devProcs.Count; i++)
            {
                if (devProcs[i].Pid == selfPid) continue;
                KillPidTreeSafe(devProcs[i].Pid);
            }

            // 3) Verify port 5173 is released
            DateTime portDeadline = DateTime.UtcNow.AddMilliseconds(2000);
            while (DateTime.UtcNow < portDeadline)
            {
                if (!IsPortListening(VitePort)) break;
                Thread.Sleep(100);
            }

            if (IsPortListening(VitePort))
            {
                errorMessage = string.Format("清理后端口 {0} 仍被占用，请查看运行日志或手动检查进程。", VitePort);
                return false;
            }

            return true;
        }

        private static bool IsProcessAlive(int pid)
        {
            try
            {
                Process p = Process.GetProcessById(pid);
                bool alive = !p.HasExited;
                p.Dispose();
                return alive;
            }
            catch
            {
                return false;
            }
        }

        private static void KillProcessTreeSafe(Process p)
        {
            if (p == null) return;
            try
            {
                if (!p.HasExited)
                {
                    KillPidTreeSafe(p.Id);
                }
            }
            catch
            {
                // Ignore
            }
        }

        private static void KillPidTreeSafe(int pid)
        {
            try
            {
                Process p = Process.GetProcessById(pid);
                if (!p.HasExited)
                {
                    p.Kill();
                    p.WaitForExit(1500);
                }
                p.Dispose();
            }
            catch
            {
                // Ignore already exited
            }
        }

        private static void InitLog(bool truncate)
        {
            lock (_logLock)
            {
                CloseLogInternal();
                FileMode mode = truncate ? FileMode.Create : FileMode.Append;
                FileStream fs = new FileStream(_logPath, mode, FileAccess.Write, FileShare.ReadWrite);
                _logWriter = new StreamWriter(fs, new UTF8Encoding(false));
                _logWriter.AutoFlush = true;
            }
        }

        private static void Log(string message)
        {
            lock (_logLock)
            {
                if (_logWriter == null) return;
                try
                {
                    _logWriter.WriteLine(string.Format("[{0:HH:mm:ss.fff}] {1}", DateTime.Now, message));
                }
                catch
                {
                    // Ignore logging failures
                }
            }
        }

        private static void CloseLog()
        {
            lock (_logLock)
            {
                CloseLogInternal();
            }
        }

        private static void CloseLogInternal()
        {
            if (_logWriter != null)
            {
                try { _logWriter.Dispose(); } catch { }
                _logWriter = null;
            }
        }

        private static string ReadLogTail(int maxLines)
        {
            try
            {
                if (string.IsNullOrEmpty(_logPath) || !File.Exists(_logPath)) return "（暂无日志）";
                string[] lines;
                using (FileStream fs = new FileStream(_logPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (StreamReader sr = new StreamReader(fs, Encoding.UTF8))
                {
                    string all = sr.ReadToEnd();
                    lines = all.Split(new[] { "\r\n", "\n" }, StringSplitOptions.RemoveEmptyEntries);
                }
                int start = Math.Max(0, lines.Length - maxLines);
                StringBuilder sb = new StringBuilder();
                for (int i = start; i < lines.Length; i++)
                {
                    sb.AppendLine(lines[i]);
                }
                string text = sb.ToString().Trim();
                return string.IsNullOrEmpty(text) ? "（暂无日志）" : text;
            }
            catch
            {
                return "（日志读取失败）";
            }
        }

        private static void OpenLogFile()
        {
            try
            {
                if (!File.Exists(_logPath))
                {
                    File.WriteAllText(_logPath, "暂无 Dev 运行日志，请先启动一次空想书典 Dev。\r\n", new UTF8Encoding(false));
                }
                Process.Start(new ProcessStartInfo(_logPath) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                ShowError("无法打开日志文件", ex.Message, false);
            }
        }

        private static void ShowError(string title, string detail, bool offerLog)
        {
            if (offerLog && !string.IsNullOrEmpty(_logPath) && File.Exists(_logPath))
            {
                string prompt = string.Format("{0}\n\n日志文件：{1}\n是否立即打开运行日志？", detail, _logPath);
                DialogResult res = MessageBox.Show(prompt, title, MessageBoxButtons.YesNo, MessageBoxIcon.Error);
                if (res == DialogResult.Yes)
                {
                    OpenLogFile();
                }
            }
            else
            {
                MessageBox.Show(detail, title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static void ShowTransientPill(string text, int durationMs)
        {
            SplashHost pill = SplashHost.Show(_repoRoot, text);
            Thread.Sleep(durationMs);
            pill.Close();
        }
    }

    internal sealed class SplashHost
    {
        private readonly SplashForm _form;
        private readonly Thread _uiThread;

        private SplashHost(SplashForm form, Thread uiThread)
        {
            _form = form;
            _uiThread = uiThread;
        }

        public static SplashHost Show(string repoRoot, string initialText)
        {
            SplashForm form = null;
            ManualResetEventSlim ready = new ManualResetEventSlim(false);
            Thread t = new Thread(delegate()
            {
                form = new SplashForm(repoRoot, initialText);
                form.Shown += delegate { ready.Set(); };
                Application.Run(form);
            });
            t.SetApartmentState(ApartmentState.STA);
            t.IsBackground = true;
            t.Start();
            ready.Wait(1500);
            ready.Dispose();
            return new SplashHost(form, t);
        }

        public void UpdateText(string text)
        {
            if (_form == null || _form.IsDisposed || !_form.IsHandleCreated) return;
            try
            {
                _form.BeginInvoke(new Action(delegate { _form.SetStatus(text); }));
            }
            catch
            {
                // Ignore
            }
        }

        public void Close()
        {
            if (_form != null && !_form.IsDisposed && _form.IsHandleCreated)
            {
                try
                {
                    _form.BeginInvoke(new Action(delegate { _form.Close(); }));
                }
                catch
                {
                    // Ignore
                }
            }
            if (_uiThread != null && _uiThread.IsAlive)
            {
                _uiThread.Join(1000);
            }
        }
    }

    internal sealed class SplashForm : Form
    {
        private string _statusText;
        private readonly Icon _icon;
        private readonly System.Windows.Forms.Timer _animTimer;
        private int _tick;

        public SplashForm(string repoRoot, string initialText)
        {
            _statusText = initialText ?? "正在启动空想书典 Dev…";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            DoubleBuffered = true;
            Width = 300;
            Height = 48;
            BackColor = Color.FromArgb(246, 242, 231);

            string iconPath = Path.Combine(repoRoot, "build", "icon.ico");
            if (File.Exists(iconPath))
            {
                try { _icon = new Icon(iconPath, 24, 24); } catch { }
            }
            if (_icon == null)
            {
                try { _icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            }

            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Left = wa.Left + (wa.Width - Width) / 2;
            Top = wa.Top + (wa.Height - Height) / 2;

            ApplyRoundedRegion(14);

            _animTimer = new System.Windows.Forms.Timer();
            _animTimer.Interval = 90;
            _animTimer.Tick += delegate
            {
                _tick = (_tick + 1) % 36;
                Invalidate();
            };
            _animTimer.Start();
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
                cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
                return cp;
            }
        }

        public void SetStatus(string text)
        {
            _statusText = text ?? string.Empty;
            Invalidate();
        }

        private void ApplyRoundedRegion(int radius)
        {
            using (GraphicsPath path = CreateRoundPath(new Rectangle(0, 0, Width, Height), radius))
            {
                Region = new Region(path);
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            Rectangle bounds = new Rectangle(0, 0, Width - 1, Height - 1);
            using (GraphicsPath bgPath = CreateRoundPath(bounds, 14))
            using (SolidBrush bgBrush = new SolidBrush(Color.FromArgb(246, 242, 231)))
            using (Pen borderPen = new Pen(Color.FromArgb(214, 202, 184), 1.2f))
            {
                g.FillPath(bgBrush, bgPath);
                g.DrawPath(borderPen, bgPath);
            }

            if (_icon != null)
            {
                g.DrawIcon(_icon, new Rectangle(14, (Height - 22) / 2, 22, 22));
            }

            using (Font font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular))
            using (SolidBrush textBrush = new SolidBrush(Color.FromArgb(44, 38, 33)))
            {
                Rectangle textRect = new Rectangle(44, 0, Width - 58, Height - 4);
                StringFormat sf = new StringFormat();
                sf.LineAlignment = StringAlignment.Center;
                sf.Trimming = StringTrimming.EllipsisCharacter;
                g.DrawString(_statusText, font, textBrush, textRect, sf);
                sf.Dispose();
            }

            // Subtle warm ink progress shimmer along bottom edge
            int barWidth = 72;
            int trackWidth = Width - 28;
            float progress = _tick / 35.0f;
            int barX = 14 + (int)((trackWidth - barWidth) * progress);
            using (SolidBrush trackBrush = new SolidBrush(Color.FromArgb(230, 221, 206)))
            using (SolidBrush barBrush = new SolidBrush(Color.FromArgb(148, 108, 72)))
            {
                g.FillRectangle(trackBrush, 14, Height - 5, trackWidth, 2);
                g.FillRectangle(barBrush, barX, Height - 5, barWidth, 2);
            }
        }

        private static GraphicsPath CreateRoundPath(Rectangle rect, int radius)
        {
            int d = radius * 2;
            GraphicsPath path = new GraphicsPath();
            path.AddArc(rect.X, rect.Y, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_animTimer != null)
                {
                    _animTimer.Stop();
                    _animTimer.Dispose();
                }
                if (_icon != null)
                {
                    _icon.Dispose();
                }
            }
            base.Dispose(disposing);
        }
    }

    internal sealed class JobObject : IDisposable
    {
        private IntPtr _handle;

        public JobObject()
        {
            _handle = NativeMethods.CreateJobObject(IntPtr.Zero, null);
            if (_handle == IntPtr.Zero) return;

            NativeMethods.JOBOBJECT_BASIC_LIMIT_INFORMATION info = new NativeMethods.JOBOBJECT_BASIC_LIMIT_INFORMATION();
            info.LimitFlags = NativeMethods.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION extended = new NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            extended.BasicLimitInformation = info;

            int length = Marshal.SizeOf(typeof(NativeMethods.JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(length);
            try
            {
                Marshal.StructureToPtr(extended, ptr, false);
                NativeMethods.SetInformationJobObject(_handle, NativeMethods.JobObjectExtendedLimitInformation, ptr, (uint)length);
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
        }

        public void AssignProcess(Process process)
        {
            if (_handle == IntPtr.Zero || process == null) return;
            try
            {
                NativeMethods.AssignProcessToJobObject(_handle, process.Handle);
            }
            catch
            {
                // Ignore if process already exited or belongs to a nested job restriction
            }
        }

        public void Dispose()
        {
            if (_handle != IntPtr.Zero)
            {
                NativeMethods.CloseHandle(_handle);
                _handle = IntPtr.Zero;
            }
        }
    }

    internal static class ShellIntegration
    {
        private static readonly Guid CLSID_ShellLink = new Guid("00021401-0000-0000-C000-000000000046");
        private static readonly Guid CLSID_DestinationList = new Guid("77f10cf0-3db5-4966-b520-b7c54fd35ed6");
        private static readonly Guid CLSID_EnumerableObjectCollection = new Guid("2d3468c1-36a7-43b6-ac24-d3f02fd9607a");
        private static readonly Guid IID_IObjectArray = new Guid("92CA9DCD-5622-4bba-A805-5E9F541BD8C9");
        private static readonly PropertyKey PKEY_Title = new PropertyKey(new Guid("F29F85E0-4FF9-1068-AB91-08002B27B3D9"), 2);
        private static readonly PropertyKey PKEY_AppUserModel_ID = new PropertyKey(new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), 5);

        public static void CreateDesktopShortcut(string exePath, string workDir, string iconPath, string shortcutName, string appId)
        {
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string lnkPath = Path.Combine(desktop, shortcutName);

            IShellLinkW link = (IShellLinkW)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_ShellLink));
            try
            {
                link.SetPath(exePath);
                link.SetWorkingDirectory(workDir);
                link.SetDescription("一键静默启动空想书典 Dev 开发模式");
                if (File.Exists(iconPath))
                {
                    link.SetIconLocation(iconPath, 0);
                }
                else
                {
                    link.SetIconLocation(exePath, 0);
                }

                IPropertyStore propStore = (IPropertyStore)link;
                SetStringProperty(propStore, PKEY_AppUserModel_ID, appId);
                propStore.Commit();

                IPersistFile persist = (IPersistFile)link;
                persist.Save(lnkPath, true);
            }
            finally
            {
                Marshal.FinalReleaseComObject(link);
            }
        }

        public static void PublishJumpList(string exePath, string workDir, string iconPath, string appId)
        {
            ICustomDestinationList destList = (ICustomDestinationList)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_DestinationList));
            IObjectCollection tasks = (IObjectCollection)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_EnumerableObjectCollection));
            try
            {
                destList.SetAppID(appId);
                uint minSlots;
                object removedObj;
                Guid iidArray = IID_IObjectArray;
                destList.BeginList(out minSlots, ref iidArray, out removedObj);
                if (removedObj != null) Marshal.FinalReleaseComObject(removedObj);

                string icon = File.Exists(iconPath) ? iconPath : exePath;
                tasks.AddObject(CreateTaskLink(exePath, workDir, icon, "--restart", "重启 Dev", "保存数据并重新启动空想书典 Dev"));
                tasks.AddObject(CreateTaskLink(exePath, workDir, icon, "--stop", "停止并清理 Dev", "优雅关闭 Dev 窗口并释放 5173 端口"));
                tasks.AddObject(CreateTaskLink(exePath, workDir, icon, "--log", "查看运行日志", "打开 dev-launcher.log 排查启动输出"));

                destList.AddUserTasks((IObjectArray)tasks);
                destList.CommitList();
            }
            finally
            {
                Marshal.FinalReleaseComObject(tasks);
                Marshal.FinalReleaseComObject(destList);
            }
        }

        private static IShellLinkW CreateTaskLink(string exePath, string workDir, string iconPath, string args, string title, string description)
        {
            IShellLinkW link = (IShellLinkW)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_ShellLink));
            link.SetPath(exePath);
            link.SetArguments(args);
            link.SetWorkingDirectory(workDir);
            link.SetDescription(description);
            link.SetIconLocation(iconPath, 0);

            IPropertyStore propStore = (IPropertyStore)link;
            SetStringProperty(propStore, PKEY_Title, title);
            propStore.Commit();
            return link;
        }

        private static void SetStringProperty(IPropertyStore store, PropertyKey key, string value)
        {
            PropVariant pv = new PropVariant();
            pv.vt = 31; // VT_LPWSTR
            pv.ptr = Marshal.StringToCoTaskMemUni(value);
            try
            {
                store.SetValue(ref key, ref pv);
            }
            finally
            {
                NativeMethods.PropVariantClear(ref pv);
            }
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        private struct PropertyKey
        {
            public Guid fmtid;
            public uint pid;

            public PropertyKey(Guid fmtid, uint pid)
            {
                this.fmtid = fmtid;
                this.pid = pid;
            }
        }

        [StructLayout(LayoutKind.Explicit, Size = 24)]
        internal struct PropVariant
        {
            [FieldOffset(0)] public ushort vt;
            [FieldOffset(2)] public ushort wReserved1;
            [FieldOffset(4)] public ushort wReserved2;
            [FieldOffset(6)] public ushort wReserved3;
            [FieldOffset(8)] public IntPtr ptr;
        }

        [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, uint fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
            void Resolve(IntPtr hwnd, uint fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport, Guid("0000010b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPersistFile
        {
            void GetClassID(out Guid pClassID);
            [PreserveSig]
            int IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPropertyStore
        {
            void GetCount(out uint cProps);
            void GetAt(uint iProp, out PropertyKey pkey);
            void GetValue(ref PropertyKey key, out PropVariant pv);
            void SetValue(ref PropertyKey key, ref PropVariant pv);
            void Commit();
        }

        [ComImport, Guid("92CA9DCD-5622-4bba-A805-5E9F541BD8C9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IObjectArray
        {
            void GetCount(out uint pcObjects);
            void GetAt(uint uiIndex, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
        }

        [ComImport, Guid("5632B1A4-E38A-400A-928A-D4CD63230295"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IObjectCollection
        {
            void GetCount(out uint pcObjects);
            void GetAt(uint uiIndex, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
            void AddObject([MarshalAs(UnmanagedType.IUnknown)] object punk);
            void AddFromArray(IObjectArray poaSource);
            void RemoveObjectAt(uint uiIndex);
            void Clear();
        }

        [ComImport, Guid("6332debf-87b5-4670-90c0-5e57b408a49e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface ICustomDestinationList
        {
            void SetAppID([MarshalAs(UnmanagedType.LPWStr)] string pszAppID);
            void BeginList(out uint pcMinSlots, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
            void AppendCategory([MarshalAs(UnmanagedType.LPWStr)] string pszCategory, IObjectArray poa);
            void AppendKnownCategory(int category);
            void AddUserTasks(IObjectArray poa);
            void CommitList();
            void GetRemovedDestinations(ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out object ppv);
            void DeleteList([MarshalAs(UnmanagedType.LPWStr)] string pszAppID);
            void AbortList();
        }
    }

    internal static class NativeMethods
    {
        public const int AF_INET = 2;
        public const int TCP_TABLE_OWNER_PID_ALL = 5;
        public const int SW_SHOW = 5;
        public const int SW_RESTORE = 9;
        public const uint GW_OWNER = 4;
        public const int JobObjectExtendedLimitInformation = 9;
        public const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

        public delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct MIB_TCPROW_OWNER_PID
        {
            public uint dwState;
            public uint dwLocalAddr;
            public uint dwLocalPort;
            public uint dwRemoteAddr;
            public uint dwRemotePort;
            public uint dwOwningPid;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("shell32.dll", SetLastError = true)]
        public static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string AppID);

        [DllImport("ole32.dll")]
        public static extern int PropVariantClear(ref ShellIntegration.PropVariant pvar);

        [DllImport("iphlpapi.dll", SetLastError = true)]
        public static extern uint GetExtendedTcpTable(IntPtr pTcpTable, ref int pdwSize, bool bOrder, int ulAf, int TableClass, uint Reserved);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInfoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool CloseHandle(IntPtr hObject);
    }
}
