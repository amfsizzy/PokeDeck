using System.Runtime.InteropServices;

namespace PokeIdleMulti;

/// <summary>
/// Põe o PokeDeck num Job Object do Windows com KILL_ON_JOB_CLOSE: os processos filhos (os msedgewebview2 de cada conta)
/// herdam o job, e quando o PokeDeck fecha ou cai (até por taskkill sem /T) o Windows encerra todos juntos.
/// Evita msedgewebview2 órfãos comendo RAM/CPU.
/// </summary>
internal static class ProcessJob
{
    private static IntPtr _job; // mantido vivo até o processo acabar; o Windows fecha o handle e mata o grupo

    public static void Start()
    {
        try
        {
            _job = CreateJobObject(IntPtr.Zero, null);
            if (_job == IntPtr.Zero) { Diag.Write("job object: CreateJobObject falhou " + Marshal.GetLastWin32Error()); return; }
            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION { BasicLimitInformation = { LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK } };
            int size = Marshal.SizeOf<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>();
            IntPtr p = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(info, p, false);
                if (!SetInformationJobObject(_job, 9 /*JobObjectExtendedLimitInformation*/, p, (uint)size))
                { Diag.Write("job object: SetInformation falhou " + Marshal.GetLastWin32Error()); return; }
            }
            finally { Marshal.FreeHGlobal(p); }
            if (!AssignProcessToJobObject(_job, GetCurrentProcess()))
                Diag.Write("job object: Assign falhou " + Marshal.GetLastWin32Error());
        }
        catch (Exception e) { Diag.Write("job object: " + e.Message); }
    }

    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
    // Só quem pede CREATE_BREAKAWAY_FROM_JOB sai do grupo (o passo de troca de versão, Atualizador); os msedgewebview2 continuam presos.
    private const uint JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x800;

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS { public ulong a, b, c, d, e, f; }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attrs, string? name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();
}
