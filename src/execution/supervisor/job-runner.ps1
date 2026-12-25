# Runs one program inside a Windows Job Object (AH-201). ASCII only.
#
# This process puts ITSELF in the job before starting the program, so every
# descendant is born inside it, orphans included. The job kills everything
# when its last handle closes: when this process ends, is killed, or when the
# Harness that started it disappears.
param([Parameter(Mandatory = $true)][string]$Spec)
$ErrorActionPreference = 'Stop'
$source = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class HarnessJob {
  [StructLayout(LayoutKind.Sequential)] struct Basic {
    public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
    public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass;
  }
  [StructLayout(LayoutKind.Sequential)] struct Io { public ulong A; public ulong B; public ulong C; public ulong D; public ulong E; public ulong F; }
  [StructLayout(LayoutKind.Sequential)] struct Extended {
    public Basic BasicLimit; public Io IoInfo; public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit;
    public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
  }
  [StructLayout(LayoutKind.Sequential)] struct Accounting {
    public long TotalUserTime; public long TotalKernelTime; public long PeriodUserTime; public long PeriodKernelTime;
    public uint PageFaults; public uint TotalProcesses; public uint ActiveProcesses; public uint TerminatedProcesses;
  }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Extended info, uint size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting info, uint size, IntPtr returned);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();

  static IntPtr job;
  static void Check(bool ok, string step) { if (!ok) throw new Exception(step + " failed: " + Marshal.GetLastWin32Error()); }
  static void Save(string path, string text) {
    File.WriteAllText(path + ".tmp", text, new UTF8Encoding(false));
    File.Move(path + ".tmp", path);
  }
  static Thread Copy(Stream from, string path) {
    var to = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.ReadWrite);
    var thread = new Thread(() => {
      var buffer = new byte[65536];
      try { int n; while ((n = from.Read(buffer, 0, buffer.Length)) > 0) { to.Write(buffer, 0, n); to.Flush(); } } catch (Exception) { }
    });
    thread.IsBackground = true;
    thread.Start();
    return thread;
  }
  static int Others() {
    Accounting info;
    Check(QueryInformationJobObject(job, 1, out info, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero), "QueryInformationJobObject");
    return (int)info.ActiveProcesses - 1;
  }

  public static void Run(int owner, string file, string arguments, string directory, string work) {
    job = CreateJobObject(IntPtr.Zero, null);
    Check(job != IntPtr.Zero, "CreateJobObject");
    var limits = new Extended();
    limits.BasicLimit.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    Check(SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(Extended))), "SetInformationJobObject");
    Check(AssignProcessToJobObject(job, GetCurrentProcess()), "AssignProcessToJobObject");

    var harness = Process.GetProcessById(owner);
    var watch = new Thread(() => { harness.WaitForExit(); TerminateJobObject(job, 125); });
    watch.IsBackground = true;
    watch.Start();

    var start = new ProcessStartInfo(file, arguments);
    start.WorkingDirectory = directory;
    start.UseShellExecute = false;
    start.CreateNoWindow = true;
    start.RedirectStandardInput = true;
    start.RedirectStandardOutput = true;
    start.RedirectStandardError = true;
    using (var program = Process.Start(start)) {
      Save(Path.Combine(work, "started.json"), "{\"pid\":" + program.Id + "}");
      var output = Copy(program.StandardOutput.BaseStream, Path.Combine(work, "stdout"));
      var errors = Copy(program.StandardError.BaseStream, Path.Combine(work, "stderr"));
      try {
        using (var input = File.OpenRead(Path.Combine(work, "stdin"))) input.CopyTo(program.StandardInput.BaseStream);
        program.StandardInput.BaseStream.Close(); // Closing the writer could append a byte order mark.
      } catch (IOException) { }
      program.WaitForExit();
      // Give descendants a moment to finish; whatever remains dies with the job.
      for (var i = 0; i < 10 && Others() > 0; i++) Thread.Sleep(100);
      var leftovers = Others();
      output.Join(leftovers > 0 ? 500 : 10000);
      errors.Join(leftovers > 0 ? 500 : 10000);
      Save(Path.Combine(work, "finished.json"), "{\"exitCode\":" + program.ExitCode + ",\"leftovers\":" + leftovers + "}");
    }
    TerminateJobObject(job, 0);
  }
}
'@
$settings = [IO.File]::ReadAllText($Spec, [Text.Encoding]::UTF8) | ConvertFrom-Json
Add-Type -TypeDefinition $source -Language CSharp
[HarnessJob]::Run([int]$settings.owner, [string]$settings.file, [string]$settings.arguments, [string]$settings.directory, [string]$settings.work)
