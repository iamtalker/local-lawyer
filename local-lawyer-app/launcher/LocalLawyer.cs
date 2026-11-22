using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Net;
using System.Text.RegularExpressions;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("로컬 변호사")]
[assembly: AssemblyProduct("Local Lawyer")]
[assembly: AssemblyDescription("로컬 변호사 관리 페이지 실행기")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Program
{
    const int PanelPort = 4174;
    const string PanelUrl = "http://localhost:4174/";

    [STAThread]
    static int Main()
    {
        string top = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string app = Path.Combine(top, "local-lawyer-app");
        string panel = Path.Combine(app, "control-server.js");
        if (!File.Exists(panel))
        {
            MessageBox.Show("관리 서버 파일을 찾지 못했습니다.\nlocal-lawyer-app 폴더와 실행 파일을 같은 바깥 폴더에 두어야 합니다.\n\n" + app,
                            "로컬 변호사", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }

        try
        {
            string versionFile = Path.Combine(app, "VERSION");
            string expectedVersion = File.Exists(versionFile) ? File.ReadAllText(versionFile).Trim() : "";
            if (CanConnect() && ReadVersion() != expectedVersion)
            {
                StopOld();
                Thread.Sleep(800);
            }
            if (!CanConnect())
            {
                ProcessStartInfo psi = new ProcessStartInfo("node.exe", "\"" + panel + "\" --no-browser --browser-managed");
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WorkingDirectory = app;
                Process.Start(psi);

                DateTime until = DateTime.UtcNow.AddSeconds(15);
                while (DateTime.UtcNow < until && !CanConnect()) Thread.Sleep(200);
                if (!CanConnect())
                {
                    MessageBox.Show("관리 페이지를 시작하지 못했습니다.\nNode.js 18 이상이 설치되어 있는지, 4174 포트를 사용 중인 프로그램이 없는지 확인해 주세요.",
                                    "로컬 변호사", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 1;
                }
            }

            Process.Start(new ProcessStartInfo(PanelUrl) { UseShellExecute = true });
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show("관리 페이지를 시작하지 못했습니다.\n\n" + e.Message,
                            "로컬 변호사", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static bool CanConnect()
    {
        try
        {
            using (TcpClient client = new TcpClient())
            {
                IAsyncResult result = client.BeginConnect("127.0.0.1", PanelPort, null, null);
                using (result.AsyncWaitHandle)
                {
                    if (!result.AsyncWaitHandle.WaitOne(250)) return false;
                    client.EndConnect(result);
                }
                return true;
            }
        }
        catch { return false; }
    }

    static string ReadVersion()
    {
        try { using (WebClient client = new WebClient()) { client.Headers.Add("Origin", "http://localhost"); string body = client.DownloadString("http://127.0.0.1:4174/control/status"); Match match = Regex.Match(body, "\\\"version\\\"\\s*:\\s*\\\"([^\\\"]+)\\\""); return match.Success ? match.Groups[1].Value : ""; } }
        catch { return ""; }
    }

    static void StopOld()
    {
        try { using (WebClient client = new WebClient()) { client.Headers.Add("Origin", "http://localhost"); client.UploadString("http://127.0.0.1:4174/control/shutdown", "POST", ""); } } catch { }
        StopPort(4174); StopPort(4173);
    }

    static void StopPort(int port)
    {
        try { ProcessStartInfo info = new ProcessStartInfo("powershell.exe", "-NoProfile -Command \"Get-NetTCPConnection -LocalPort " + port + " -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }\"") { UseShellExecute = false, CreateNoWindow = true }; using (Process process = Process.Start(info)) process.WaitForExit(3000); } catch { }
    }
}
