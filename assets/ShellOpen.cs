using System;
using System.IO;
using System.Runtime.InteropServices;

public static class ShellOpen
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ShellExecuteInfo
    {
        public uint Size;
        public uint Mask;
        public IntPtr Window;
        public string Verb;
        public string File;
        public string Parameters;
        public string Directory;
        public int Show;
        public IntPtr Instance;
        public IntPtr IdList;
        public string ClassName;
        public IntPtr ClassKey;
        public uint HotKey;
        public IntPtr IconOrMonitor;
        public IntPtr Process;
    }

    [DllImport("shell32.dll", EntryPoint = "ShellExecuteExW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern bool ShellExecuteEx(ref ShellExecuteInfo info);

    /// <summary>Returns 0 on success, otherwise the Win32 error code (31 = no association).</summary>
    public static int Open(string path)
    {
        var info = new ShellExecuteInfo
        {
            Size = (uint)Marshal.SizeOf(typeof(ShellExecuteInfo)),
            Mask = 0x100, // SEE_MASK_NOASYNC
            File = path,
            Directory = Path.GetDirectoryName(path),
            Show = 1,
        };
        if (ShellExecuteEx(ref info)) return 0;
        int error = Marshal.GetLastWin32Error();
        return error != 0 ? error : 31;
    }
}
